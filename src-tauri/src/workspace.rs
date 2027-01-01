#[cfg(test)]
#[path = "personal_tests.rs"]
mod personal_tests;
#[cfg(test)]
mod f16_tests;
pub(crate) mod codex;
pub(crate) mod control;
pub(crate) mod body;
pub(crate) mod deletion;
pub(crate) mod navigation;
pub(crate) mod notes;
pub(crate) mod reader;

use crate::{
    catalog::{Catalog, Document, Kind},
    markdown, personal,
    report::Report,
    storage, AppHandle, WebviewWindow,
};
use notify::{EventKind, RecursiveMode, Watcher};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex,
    },
};
use tauri::{Manager, WebviewUrl};
use uuid::Uuid;

struct Folder {
    codex: codex::Connection,
    id: String,
    root: PathBuf,
    binding: Option<crate::sessions::FolderRef>,
    catalog: Catalog,
    revision: u64,
    dirty: Arc<AtomicBool>,
    watcher: Option<notify::RecommendedWatcher>,
    unavailable: bool,
    personal: Option<personal::Store>,
    previous: Option<(String, personal::Store)>,
    // F04 has no registered profile. Only the per-folder canvas collection
    // may use its machine-local store, never the window's live tab state.
    local_canvases: Option<personal::Store>,
}

fn watch(root: &Path, dirty: &Arc<AtomicBool>) -> Option<notify::RecommendedWatcher> {
    let flag = Arc::clone(dirty);
    let mut watcher = notify::recommended_watcher(move |ev: notify::Result<notify::Event>| {
        let changed = match ev {
            Err(_) => true,
            Ok(e) => {
                !matches!(e.kind, EventKind::Access(_))
                    && (e.paths.is_empty()
                        || e.paths.iter().any(|p| {
                            if storage::personal_path(p) {
                                return false;
                            }
                            let ext = p
                                .extension()
                                .unwrap_or_default()
                                .to_string_lossy()
                                .to_ascii_lowercase();
                            matches!(
                                ext.as_str(),
                                "md" | "json" | "jpg" | "jpeg" | "png" | "gif" | "webp" | ""
                            ) || matches!(
                                e.kind,
                                EventKind::Remove(_)
                                    | EventKind::Modify(notify::event::ModifyKind::Name(_))
                            )
                        }))
            }
        };
        if changed {
            flag.store(true, Ordering::Release);
        }
    })
    .ok()?;
    watcher.watch(root, RecursiveMode::Recursive).ok()?;
    Some(watcher)
}

#[derive(Default)]
pub struct Workspace {
    current: Mutex<Option<Folder>>,
    readers: Mutex<HashMap<String, Reader>>,
    edits: Mutex<HashMap<String, std::collections::VecDeque<body::Edit>>>,
    drafts: Mutex<std::collections::HashSet<String>>,
    resolutions: Mutex<HashMap<String, reader::Pending>>,
    pub(crate) app_zoom: std::sync::atomic::AtomicU16,
    pub(crate) flush_before_close: AtomicBool,
}

#[derive(Debug, PartialEq, Eq)]
pub(crate) enum CloseStep {
    Hide,
    Edit(String, bool),
    Flush,
    Proceed,
}

impl Workspace {
    pub(crate) fn startup_zoom(&self) -> Option<u16> {
        let current = self.current.lock().ok()?;
        let store = current.as_ref()?.personal.as_ref()?;
        store.view()["appZoom"].as_u64().map(|n| n as u16)
    }

    pub(crate) fn close_step(&self, target: &str, tray: bool) -> CloseStep {
        // A normal main close hides the whole session, including live editors.
        // Explicit Quit arrives after the main page has flushed and disarmed.
        let flush = target == "main" && self.flush_before_close.load(Ordering::Acquire);
        if flush && tray {
            return CloseStep::Hide;
        }
        if let Some((label, resume_main)) = self.guard_close(target) {
            return CloseStep::Edit(label, resume_main);
        }
        if flush { CloseStep::Flush } else { CloseStep::Proceed }
    }
}

#[derive(Clone)]
struct Reader {
    project: String,
    id: String,
    kind: Kind,
    origin: Vec<String>,
    explicit_close: bool,
    fragment: Option<String>,
    images: Arc<Mutex<markdown::ReaderImages>>,
    // Only sources actually shown in this window may be saved after navigation.
    opened: HashMap<String, (Kind, Vec<String>)>,
    deletion: Option<deletion::Confirmation>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct View {
    project: String,
    revision: u64,
    folder_parent: Option<String>,
    #[serde(flatten)]
    catalog: Catalog,
    watching: bool,
    personal: Value,
    pin_sources: std::collections::BTreeMap<String,Vec<markdown::TextRun>>,
    document_versions: std::collections::BTreeMap<String, String>,
    keybindings: Value,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Article {
    id: String,
    kind: Kind,
    body: String,
    body_start: usize,
    source_blocks: Vec<(usize, usize)>,
    #[serde(skip_serializing_if = "Option::is_none")]
    error: Option<String>,
    content_version: String,
    runs: Vec<markdown::TextRun>,
    title: String,
    file: String,
    html: String,
}

#[derive(Serialize)]
pub struct Detail {
    body: String,
    #[serde(rename = "rootVersion")]
    root_version: String,
    #[serde(skip)]
    images: Arc<Mutex<markdown::ReaderImages>>,
    #[serde(rename = "bodyStart")]
    body_start: usize,
    #[serde(skip_serializing_if = "Option::is_none")]
    fragment: Option<String>,
    documents: Vec<reader::Target>,
    #[serde(rename = "readerWidths")]
    reader_widths: Value,
    #[serde(rename = "documentTheme")]
    document_theme: Value,
    #[serde(rename = "contentVersion")]
    content_version: String,
    runs: Vec<markdown::TextRun>,
    #[serde(rename = "sourceBlocks")]
    source_blocks: Vec<(usize, usize)>,
    revision: u64,
    project: String,
    doc: Document,
    html: String,
    extras: Vec<Article>,
    nodes: Vec<Document>,
    related: Vec<Document>,
    report: Report,
    keybindings: Value,
    appearance: Value,
    #[serde(rename = "appZoom")]
    app_zoom: Value,
}

const LOCK_ERROR: &str = "폴더 정보를 읽을 수 없습니다.";

// A local hint for the native chooser. It is never an instruction to open,
// register or scan a folder and never goes in the portable workspace.
#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct LastFolder {
    path: PathBuf,
    identity: String,
}

impl LastFolder {
    const FILE: &'static str = "last-folder.json";

    fn directory(config: &Path, create: bool) -> std::io::Result<PathBuf> {
        use std::{fs, io::Error, path::Component};
        let invalid = || Error::other("설정 경로를 확인할 수 없습니다.");
        let parent = config
            .parent()
            .filter(|p| p.is_absolute())
            .ok_or_else(invalid)?;
        let base = parent.canonicalize()?;
        // Tauri supplies an ordinary Windows path. The launcher already
        // validated a canonical root, which must not be redirected later.
        if matches!(parent.components().next(), Some(Component::Prefix(p)) if p.kind().is_verbatim())
            && base != parent
        {
            return Err(invalid());
        }
        let dir = base.join(config.file_name().ok_or_else(invalid)?);
        if create && !dir.try_exists()? {
            fs::create_dir(&dir)?;
        }
        if storage::is_link(&fs::symlink_metadata(&dir)?) || dir.canonicalize()? != dir {
            return Err(invalid());
        }
        Ok(dir)
    }

    fn load(config: &Path, scope: Option<&std::ffi::OsStr>) -> Option<PathBuf> {
        let config = Self::directory(config, false).ok()?;
        let bytes = storage::read(&config, Path::new(Self::FILE), 256 * 1024).ok()?;
        let saved: Self = serde_json::from_slice(&bytes).ok()?;
        if !saved.path.is_absolute() || storage::personal_path(&saved.path) {
            return None;
        }
        if let Some(scope) = scope {
            let fixtures = Path::new(scope);
            if !fixtures.is_absolute()
                || saved.path.parent() != Some(&fixtures.canonicalize().ok()?)
            {
                return None;
            }
        }
        (personal::identity(&saved.path).ok()? == saved.identity).then_some(saved.path)
    }

    fn save(config: &Path, root: &Path) -> std::io::Result<()> {
        let config = Self::directory(config, true)?;
        let file = config.join(Self::FILE);
        if file.try_exists()? {
            storage::checked_path(&config, Path::new(Self::FILE))?;
        }
        let saved = Self {
            path: root.to_owned(),
            identity: personal::identity(root)?,
        };
        let mut pending = tempfile::NamedTempFile::new_in(config)?;
        serde_json::to_writer(&mut pending, &saved)?;
        pending.as_file().sync_all()?;
        pending.persist(file)?;
        Ok(())
    }
}

impl Folder {
    fn remember_previous(&mut self, previous: Option<&mut Folder>) {
        if let Some(old) = previous.filter(|old| !old.unavailable && old.root != self.root) {
            if let Some(source) = old.personal.take() {
                let name = old.root.file_name().unwrap_or_default().to_string_lossy().into_owned();
                self.previous = Some((name, source));
            }
        }
    }
    fn personal(&self) -> Value {
        if let Some(store) = &self.local_canvases {
            let view = store.view();
            let mut data = self.personal.as_ref().map(personal::Store::view)
                .unwrap_or_else(|| json!({"available":false}));
            data["canvasesLocal"] = json!(true);
            for field in ["canvases", "canvasesReadOnly", "canvasRevision"] {
                data[field] = view[field].clone();
            }
            data["notice"] = json!(format!("캔버스와 설정은 이 PC에 저장합니다. {} {}",
                data["notice"].as_str().unwrap_or(""), view["notice"].as_str().unwrap_or("")).trim());
            return data;
        }
        self.personal
            .as_ref()
            .map(personal::Store::view)
            .unwrap_or_else(
                || json!({"available":false, "notice":"폴더의 프로필이 확정되지 않아 개인 설정을 저장하지 않습니다."}),
            )
    }
    fn view(&self) -> View {
        let mut personal = self.personal();
        if let Some((name, source)) = &self.previous {
            if self.personal.as_ref().is_some_and(|store| store.can_import(source)) {
                personal["previousFolder"] = json!(name);
            }
        }
        let mut pin_sources = std::collections::BTreeMap::new();
        if let Some(store) = self.personal.as_ref().filter(|_| self.local_canvases.is_none()) {
            personal["visits"] = store.visits();
            personal["visitsReadOnly"] = json!(store.visits_read_only());
            personal["search"] = store.search();
            personal["searchReadOnly"] = json!(store.search_read_only());
            personal["pins"]=store.pins();
            personal["pinsReadOnly"]=json!(store.pins_read_only());
            let wanted: std::collections::HashSet<_> = personal["pins"]["items"]
                .as_array().into_iter().flatten()
                .filter(|p| p["kind"] == "position")
                .filter_map(|p| p["id"].as_str()).collect();
            let mut budget = 8 * 1024 * 1024;
            let sources: HashMap<_, _> = self.catalog.docs.iter().filter(|d| !d.conflict)
                .map(|d| (d.id.as_str(), d)).collect();
            for doc in self.catalog.docs.iter().filter(|d| !d.conflict && wanted.contains(d.id.as_str())) {
                // An empty run list marks a bookmark as lost. Defer relocation
                // while a partial scan could be hiding its migrated source.
                if self.catalog.incomplete_scan && !doc.has_article() {
                    continue;
                }
                // Only bookmarks created before a split use the owner's old
                // address. Physical versions and all current tabs stay separate.
                let source = doc.legacy_note.as_deref()
                    .and_then(|id| sources.get(id)).copied().unwrap_or(doc);
                if source.body.len() <= budget {
                    budget -= source.body.len();
                    pin_sources.insert(doc.id.clone(), markdown::reader_runs(doc, source));
                }
            }
        }
        View {
            project: self.id.clone(),
            revision: self.revision,
            folder_parent: self
                .root
                .parent()
                .and_then(Path::file_name)
                .map(|name| name.to_string_lossy().into_owned()),
            catalog: self.catalog.clone(),
            watching: self.watcher.is_some(),
            keybindings: personal["keybindings"].clone(),
            personal,
            pin_sources,
            document_versions: self.catalog.docs.iter().filter(|d| !d.conflict)
                .map(|d| (d.id.clone(), navigation::content_version(d))).collect(),
        }
    }

    fn new(root: PathBuf) -> Result<Self, String> {
        let binding = crate::sessions::FolderRef::capture(&root)?;
        Self::open(root, Some(binding))
    }

    fn read_catalog(
        root: &Path,
        binding: Option<&crate::sessions::FolderRef>,
    ) -> Result<Catalog, String> {
        match binding {
            Some(folder) => Catalog::read_checked(root, || folder.pin()),
            None => Catalog::read(root),
        }
    }

    fn open(root: PathBuf, binding: Option<crate::sessions::FolderRef>) -> Result<Self, String> {
        let root = root.canonicalize().map_err(|e| e.to_string())?;
        if binding.as_ref().is_some_and(|b| b.path != root) {
            return Err("데이터 폴더 경로가 변경되었습니다.".into());
        }
        let dirty = Arc::new(AtomicBool::new(false));
        let watcher = watch(&root, &dirty);
        let catalog = Self::read_catalog(&root, binding.as_ref())?;
        Ok(Self {
            root,
            binding,
            codex: Default::default(),
            id: Uuid::new_v4().to_string(),
            catalog,
            dirty,
            watcher,
            revision: 1,
            unavailable: false,
            personal: None,
            previous: None,
            local_canvases: None,
        })
    }

    fn update(&mut self) -> Result<(), String> {
        self.revision += 1;
        // A new directory at the same path must not inherit this live sheet.
        let same_folder = self
            .personal
            .as_ref()
            .map_or(Ok(()), personal::Store::current);
        match same_folder.and_then(|_| Self::read_catalog(&self.root, self.binding.as_ref())) {
            Ok(catalog) => {
                if self.unavailable || self.watcher.is_none() {
                    self.watcher = watch(&self.root, &self.dirty)
                }
                self.unavailable = false;
                self.catalog = catalog;
                Ok(())
            }
            Err(e) => {
                self.unavailable = true;
                self.dirty.store(true, Ordering::Release);
                Err(e)
            }
        }
    }

    fn detail(&self, id: &str) -> Result<Detail, String> {
        if let Some(store) = &self.personal {
            store.current()?;
        }
        if self.unavailable {
            return Err("원본 폴더를 확인할 수 없습니다.".into());
        }
        let doc = self.source(id)?;
        let mut images = markdown::ReaderImages::default();
        let html = markdown::render_links(&self.root, doc, &mut images, &self.catalog);
        let extras = doc
            .notes
            .iter()
            .map(|key| {
                let deleted = self.catalog.deleted.get(key)
                    .filter(|entry| entry.owners.contains(&doc.id));
                let source = self.source(key).and_then(|note| {
                    (note.kind == Kind::Note).then_some(note)
                        .ok_or_else(|| format!("세부 문서 종류 변경 · {}", note.file))
                });
                match source {
                    Ok(note) =>
                    Article {
                        id: note.id.clone(),
                        kind: note.kind,
                        body: note.body.clone(),
                        body_start: note.body_start,
                        source_blocks: markdown::blocks(&note.body),
                        error: None,
                        content_version: navigation::content_version(note),
                        runs: markdown::runs(note),
                        title: note.name.clone(),
                        file: note.file.clone(),
                        html: markdown::render_links(&self.root, note, &mut images, &self.catalog),
                    },
                    Err(error) =>
                    Article {
                        id: key.clone(),
                        kind: Kind::Note,
                        body: String::new(),
                        body_start: 0,
                        source_blocks: vec![],
                        error: Some(if deleted.is_some() { "삭제됨".into() } else { error }),
                        content_version: String::new(),
                        runs: vec![],
                        title: deleted.map(|d| d.name.clone())
                            .unwrap_or_else(|| format!("연결할 수 없는 세부 문서 · {key}")),
                        file: deleted.map(|d| d.file.clone()).unwrap_or_default(),
                        html: String::new(),
                    },
                }
            })
            .collect();
        let nodes = doc
            .nodes
            .iter()
            .filter_map(|n| {
                self.catalog
                    .find(n)
                    .filter(|n| n.kind == Kind::Node)
                    .cloned()
            })
            .collect();
        let mut related = vec![];
        if matches!(doc.kind, Kind::Node | Kind::Note) {
            related.extend(
                self.catalog
                    .docs
                    .iter()
                    .filter(|d| !d.conflict && match doc.kind {
                        Kind::Node => d.claim() && d.nodes.contains(&doc.id),
                        Kind::Note => d.notes.contains(&doc.id),
                        _ => false,
                    })
                    .cloned(),
            );
        }
        for issue in &self.catalog.report.issues {
            if issue.targets.contains(&doc.id) || issue.related.contains(&doc.id) {
                for key in issue.targets.iter().chain(&issue.related) {
                    if key != id && !related.iter().any(|d: &Document| d.id == *key) {
                        if let Some(r) = self.catalog.find(key) {
                            related.push(r.clone());
                        }
                    }
                }
            }
        }
        let personal = self.personal();
        Ok(Detail {
            body: if doc.has_article() { doc.body.clone() } else { String::new() },
            root_version: navigation::content_version(doc),
            images: Arc::new(Mutex::new(images)),
            body_start: doc.body_start,
            fragment: None,
            documents: self.catalog.docs.iter().map(reader::Target::from)
                .chain(self.catalog.deleted.values().map(reader::Target::from))
                .chain(self.catalog.uncertain.values().map(reader::Target::uncertain))
                .collect(),
            reader_widths: personal["readerWidths"].clone(),
            document_theme: personal["documentTheme"].clone(),
            content_version: navigation::content_version(doc),
            runs: markdown::runs(doc),
            source_blocks: markdown::blocks(&doc.body),
            keybindings: personal["keybindings"].clone(),
            appearance: personal["appearance"].clone(),
            app_zoom: personal["appZoom"].clone(),
            revision: self.revision,
            project: self.id.clone(),
            doc: doc.clone(),
            html,
            extras,
            nodes,
            related,
            report: self.catalog.report.clone(),
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{
        fs,
        time::{Duration, Instant},
    };

    #[test]
    #[cfg(windows)]
    fn isolated_picker_does_not_write_windows_recent_history() {
        use windows::Win32::UI::Shell::{
            FOS_DONTADDTORECENT, FOS_FORCEFILESYSTEM, FOS_NOCHANGEDIR, FOS_PICKFOLDERS,
        };
        let flags = folder_flags(true);
        assert!(flags.contains(
            FOS_DONTADDTORECENT | FOS_NOCHANGEDIR | FOS_FORCEFILESYSTEM | FOS_PICKFOLDERS
        ));
        assert!(!folder_flags(false).contains(FOS_DONTADDTORECENT));
    }

    #[test]
    fn selection_is_delivered_before_shell_teardown() {
        use std::sync::mpsc::{channel, Receiver, Sender};
        struct Teardown(Receiver<()>, Sender<bool>);
        impl Drop for Teardown {
            fn drop(&mut self) {
                let delivered = self.0.recv_timeout(Duration::from_secs(1)).is_ok();
                let _ = self.1.send(delivered);
            }
        }
        let (send, received) = channel();
        let (report, teardown) = channel();
        let path =
            picker_result(move || Ok((Some(PathBuf::from("example")), Teardown(received, report))))
                .unwrap();
        assert_eq!(path, Some(PathBuf::from("example")));
        let _ = send.send(());
        assert_eq!(teardown.recv_timeout(Duration::from_secs(2)), Ok(true));
    }

    #[test]
    fn test_picker_rejects_outside_folders_before_id_registration() {
        let tmp = tempfile::tempdir().unwrap();
        let fixtures = tmp.path().join("fixtures");
        let example = fixtures.join("example");
        fs::create_dir_all(&example).unwrap();
        let outside = tmp.path().join("private.md");
        let body = "---\n종류: 노드\n이름: 안전\n---\n본문";
        fs::write(&outside, body).unwrap();
        let session = Workspace::default();
        let scope = Some(fixtures.as_os_str());
        assert!(session.select_scoped(tmp.path().to_owned(), scope).is_err());
        assert!(session.select_scoped(fixtures.clone(), scope).is_err());
        assert!(session.select_scoped(example.join("../.."), scope).is_err());
        assert_eq!(fs::read_to_string(outside).unwrap(), body);
        assert!(session.select_scoped(example, scope).is_ok());
    }

    #[test]
    fn f04_only_manual_selection_updates_the_picker_hint() {
        let tmp = tempfile::tempdir().unwrap();
        let fixtures = tmp.path().join("fixtures");
        let config = tmp.path().join("local");
        let make = |name: &str| {
            let path = fixtures.join(name);
            fs::create_dir_all(&path).unwrap();
            crate::sessions::FolderRef::capture(&path).unwrap()
        };
        let first = make("직접 선택");
        let second = make("자동 복원");
        let scope = Some(fixtures.as_os_str());
        let run = crate::sessions::Session::start(&tmp.path().join("GameRules"), None).unwrap();
        let ws = Workspace::default();
        let fresh = Workspace::default();
        ws.pick_installed(first.path.clone(), scope, Some(&run.session), Some(&config))
            .unwrap();
        assert_eq!(
            fresh.picker_location(scope, Some(&config)),
            Some(first.path.clone())
        );
        ws.select_installed(second.clone(), scope, Some(&run.session))
            .unwrap();
        assert_eq!(ws.picker_start(scope), Some(second.path.clone()));
        assert!(ws
            .pick_installed(tmp.path().into(), scope, Some(&run.session), Some(&config))
            .is_err());
        assert_eq!(
            fresh.picker_location(scope, Some(&config)),
            Some(first.path)
        );
        assert_eq!(ws.picker_start(scope), Some(second.path.clone()));
        run.session.finish().unwrap();
        let next = crate::sessions::Session::start(&tmp.path().join("GameRules"), None).unwrap();
        assert_eq!(next.previous.unwrap().path, second.path);
    }

    #[test]
    fn f04_installed_scans_never_register_private_settings() {
        let tmp = tempfile::tempdir().unwrap();
        let private = tmp.path().join(".gamerules/personal");
        fs::create_dir_all(&private).unwrap();
        let doc = private.join("secret.md");
        let text = "---\n종류: 노드\n이름: 개인 자료\n---\n";
        fs::write(&doc, text).unwrap();
        let ws = Workspace::default();
        for dir in [&private, private.parent().unwrap()] {
            let target = crate::sessions::FolderRef::capture(dir).unwrap();
            let opened = ws.select_installed(target, None, None);
            assert_eq!(fs::read_to_string(&doc).unwrap(), text);
            assert!(opened.is_err());
        }
        assert!(ws.current.lock().unwrap().is_none());
    }

    #[test]
    fn f04_rechecks_directory_at_the_start_of_each_scan() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().join("source");
        fs::create_dir(&root).unwrap();
        let mut view = Folder::new(root.clone()).unwrap();
        view.binding = Some(crate::sessions::FolderRef::capture(&root).unwrap());
        validate_binding(&view).unwrap();
        // Simulate replacement after IPC validation but before scanning.
        fs::rename(&root, tmp.path().join("previous")).unwrap();
        fs::create_dir(&root).unwrap();
        let doc = root.join("new.md");
        let body = "---\n종류: 노드\n이름: 새 원본\n---\n본문";
        fs::write(&doc, body).unwrap();
        let result = view.update();
        assert_eq!(fs::read_to_string(&doc).unwrap(), body);
        assert!(result.is_err());
    }

    #[test]
    fn same_folder_in_two_sessions_shares_files_but_not_views() {
        let temp = tempfile::tempdir().unwrap();
        let other = tempfile::tempdir().unwrap();
        let root = temp.path();
        // Two simultaneous opens may discover the same unregistered documents.
        for i in 0..12 {
            fs::write(
                root.join(format!("{i}.md")),
                format!("---\n종류: 노드\n이름: 증기{i}\n---\n본문"),
            )
            .unwrap();
        }
        let (a, b) = (Workspace::default(), Workspace::default());
        let barrier = std::sync::Barrier::new(2);
        let open = |session: &Workspace| {
            barrier.wait();
            session.select(root.to_owned()).unwrap()
        };
        let (first, second) = std::thread::scope(|s| {
            let left = s.spawn(|| open(&a));
            let right = open(&b);
            (left.join().unwrap(), right)
        });
        assert_ne!(first.project, second.project);
        for view in [&first, &second] {
            assert!(
                view.catalog.warnings.is_empty(),
                "{:?}",
                view.catalog.warnings
            );
            assert_eq!(view.catalog.docs.len(), 12);
        }
        for doc in &first.catalog.docs {
            assert_eq!(second.catalog.find(&doc.id).unwrap().file, doc.file);
        }
        assert_eq!(fs::read_dir(root).unwrap().count(), 12);
        a.select(other.path().to_owned()).unwrap();
        let mut view = b.current.lock().unwrap();
        let folder = view.as_mut().unwrap();
        assert_eq!(folder.id, second.project);
        assert_eq!(folder.root, root.canonicalize().unwrap());
        fs::write(
            root.join("added.md"),
            "---\n종류: 노드\nID: new\n이름: 전기\n---\n",
        )
        .unwrap();
        folder.update().unwrap();
        assert_eq!(folder.catalog.find("new").unwrap().name, "전기");
        assert!(a
            .current
            .lock()
            .unwrap()
            .as_ref()
            .unwrap()
            .catalog
            .docs
            .is_empty());
    }

    #[test]
    fn changed_body_updates_detail_and_changed_header_invalidates_the_record() {
        let temp = tempfile::tempdir().unwrap();
        let node = "ID: n\n종류: 노드\n이름: 증기";
        let claim = "ID: c\n종류: 정의명제\n이름: 정의\n소유노드: n\n명제: 증기다";
        fs::write(temp.path().join("n.md"), format!("---\n{node}\n---\n")).unwrap();
        let doc = temp.path().join("c.md");
        fs::write(&doc, format!("---\n{claim}\n---\n초안")).unwrap();
        fs::create_dir(temp.path().join(".gamerules")).unwrap();
        let packet = serde_json::json!({"v":1,"runId":Uuid::new_v4().to_string(),"state":"complete",
            "sources":{"n":crate::catalog::digest(node),"c":crate::catalog::digest(claim)},
            "checks":{"c":{"status":"verified"}},"issues":[]});
        fs::write(
            temp.path().join(".gamerules/verification.json"),
            packet.to_string(),
        )
        .unwrap();
        let mut folder = Folder::new(temp.path().into()).unwrap();
        assert_eq!(folder.catalog.report.state, "complete");
        fs::write(&doc, format!("---\n{claim}\n---\n수정한 설계 의도")).unwrap();
        if folder.watcher.is_some() {
            let deadline = Instant::now() + Duration::from_secs(5);
            while !folder.dirty.load(Ordering::Acquire) && Instant::now() < deadline {
                std::thread::sleep(Duration::from_millis(25));
            }
            assert!(folder.dirty.load(Ordering::Acquire));
        }
        folder.update().unwrap();
        let updated = folder.detail("c").unwrap();
        assert!(updated.html.contains("수정한 설계 의도"));
        assert_eq!(updated.report.state, "complete");
        fs::write(&doc, format!("---\n{claim}.\n---\n수정한 설계 의도")).unwrap();
        folder.update().unwrap();
        assert_eq!(folder.detail("c").unwrap().report.state, "stale");
    }
}

fn main_only(win: &WebviewWindow) -> Result<(), String> {
    if win.label() == "main" {
        Ok(())
    } else {
        Err("메인 윈도우에서만 폴더를 변경할 수 있습니다.".into())
    }
}

fn validate_binding(folder: &Folder) -> Result<(), String> {
    if let Some(selected) = &folder.binding {
        return selected.validate();
    }
    Ok(())
}

impl Workspace {
    fn picker_location(
        &self,
        scope: Option<&std::ffi::OsStr>,
        config: Option<&Path>,
    ) -> Option<PathBuf> {
        self.picker_start(scope)
            .or_else(|| LastFolder::load(config?, scope))
    }

    // Only a successful open replaces current. Copy the path before the
    // modal picker starts so cancellation and polling never need its lock.
    fn picker_start(&self, scope: Option<&std::ffi::OsStr>) -> Option<PathBuf> {
        let state = self.current.lock().ok()?;
        let folder = state.as_ref()?;
        if folder.unavailable || !folder.root.is_dir() {
            return None;
        }
        validate_binding(folder).ok()?;
        if let Some(store) = &folder.personal {
            store.current().ok()?;
        }
        Self::scoped_root(folder.root.clone(), scope).ok()
    }

    fn scoped_root(root: PathBuf, scope: Option<&std::ffi::OsStr>) -> Result<PathBuf, String> {
        let Some(scope) = scope else {
            return Ok(root);
        };
        let fixtures = Path::new(scope);
        let selected = root.canonicalize().map_err(|e| e.to_string())?;
        if !fixtures.is_absolute()
            || selected.parent()
                != Some(
                    fixtures
                        .canonicalize()
                        .map_err(|e| e.to_string())?
                        .as_path(),
                )
        {
            return Err("실앱 검사는 전용 예제 복사본만 열 수 있습니다.".into());
        }
        Ok(selected)
    }
    fn select_scoped(
        &self,
        root: PathBuf,
        scope: Option<&std::ffi::OsStr>,
    ) -> Result<View, String> {
        self.select(Self::scoped_root(root, scope)?)
    }

    #[cfg(any(test, all(windows, feature = "desktop")))]
    fn pick_installed(
        &self,
        root: PathBuf,
        scope: Option<&std::ffi::OsStr>,
        session: Option<&crate::sessions::Session>,
        config: Option<&Path>,
    ) -> Result<View, String> {
        let root = Self::scoped_root(root, scope)?;
        let target = crate::sessions::FolderRef::capture(&root)?;
        let view = self.select_installed(target.clone(), scope, session)?;
        // A restored window must not replace the user's last manual choice.
        if let Some(config) = config {
            if target.validate().is_ok() && LastFolder::save(config, &target.path).is_err() {
                eprintln!("다음 실행의 폴더 선택 위치를 저장하지 못했습니다.");
            }
        }
        Ok(view)
    }

    #[cfg(any(test, all(windows, feature = "desktop")))]
    pub(crate) fn select_installed(
        &self,
        target: crate::sessions::FolderRef,
        scope: Option<&std::ffi::OsStr>,
        session: Option<&crate::sessions::Session>,
    ) -> Result<View, String> {
        let mut state = self.current.lock().map_err(|_| LOCK_ERROR)?;
        if self.draft_owner(None).is_some() {
            return Err("세부 문서 편집을 먼저 마쳐 주세요.".into());
        }
        target.validate()?;
        let selected = Self::scoped_root(target.path.clone(), scope)?;
        let mut folder = Folder::open(selected, Some(target.clone()))?;
        if let Some(session) = session {
            folder.personal = Some(personal::Store::local_settings(&folder.root, session.local_root())?);
            session.selected(&target)?;
            folder.remember_previous(state.as_mut());
            folder.local_canvases = Some(personal::Store::development(&folder.root, session.local_root()));
        }
        let view = folder.view();
        *state = Some(folder);
        Ok(view)
    }

    pub fn select(&self, root: PathBuf) -> Result<View, String> {
        self.open(root, None, |_| None)
    }

    // Installed caller must already hold F04's lease for this folder and profile.
    pub(crate) fn select_registered_scoped(
        &self,
        root: PathBuf,
        scope: Option<&std::ffi::OsStr>,
        profile_id: &str,
        dir: &Path,
    ) -> Result<View, String> {
        let id = Uuid::parse_str(profile_id).map_err(|_| "등록된 프로필 ID를 확인해 주세요.")?;
        self.select_registered(Self::scoped_root(root, scope)?, id, dir)
    }
    fn select_registered(&self, root: PathBuf, id: Uuid, dir: &Path) -> Result<View, String> {
        let profile = dir.canonicalize().map_err(|e| e.to_string())?;
        if !dir.is_absolute()
            || !profile.is_dir()
            || !profile.ends_with(id.to_string())
            || storage::is_link(&dir.symlink_metadata().map_err(|e| e.to_string())?)
        {
            return Err("등록된 프로필의 저장 경로를 확인해 주세요.".into());
        }
        self.open(root, None, |path| {
            Some(personal::Store::installed(path, id, &profile))
        })
    }
    fn select_development(&self, root: PathBuf, data: &Path) -> Result<View, String> {
        self.open(root, Some(&data.join("config")), |path| {
            Some(personal::Store::development(path, data))
        })
    }
    fn open(
        &self,
        root: PathBuf,
        config: Option<&Path>,
        bind: impl FnOnce(&Path) -> Option<personal::Store>,
    ) -> Result<View, String> {
        let mut state = self.current.lock().map_err(|_| LOCK_ERROR)?;
        if self.draft_owner(None).is_some() {
            return Err("세부 문서 편집을 먼저 마쳐 주세요.".into());
        }
        let mut folder = Folder::new(root)?;
        folder.personal = bind(&folder.root);
        folder.remember_previous(state.as_mut());
        if let Some(config) = config {
            if LastFolder::save(config, &folder.root).is_err() {
                eprintln!("다음 실행의 폴더 선택 위치를 저장하지 못했습니다.");
            }
        }
        let view = folder.view();
        *state = Some(folder);
        Ok(view)
    }
    fn import_settings(&self, project: &str) -> Result<View, String> {
        let mut state = self.current.lock().map_err(|_| LOCK_ERROR)?;
        let target = state.as_mut().filter(|f| f.id == project && !f.unavailable)
            .ok_or("현재 폴더를 확인해 주세요.")?;
        let (_, source) = target.previous.as_ref().ok_or("직전 폴더가 없습니다.")?;
        target.personal.as_mut().ok_or("저장 위치를 확인해 주세요.")?.import_from(source)?;
        Ok(target.view())
    }
    fn save(&self, project: &str, change: personal::Change) -> Result<Value, String> {
        let mut state = self.current.lock().map_err(|_| LOCK_ERROR)?;
        let store = state
            .as_mut()
            .filter(|f| f.id == project && !f.unavailable)
            .and_then(|f| {
                if matches!(&change, personal::Change::Canvases(_)) {
                    f.local_canvases.as_mut().or(f.personal.as_mut())
                } else {
                    f.personal.as_mut()
                }
            })
            .ok_or("현재 폴더의 프로필을 확인해 주세요.")?;
        let theme = matches!(&change, personal::Change::DocumentTheme(_));
        let mut result = store.save(change)?;
        if theme {
            result["documentTheme"] = store.view()["documentTheme"].take();
        }
        Ok(result)
    }
    fn canvas_directory(&self, project: &str, entry: Option<&str>) -> Result<PathBuf, String> {
        let state = self.current.lock().map_err(|_| LOCK_ERROR)?;
        let folder = state.as_ref().filter(|f| f.id == project && !f.unavailable)
            .ok_or("현재 데이터 폴더를 확인해 주세요.")?;
        validate_binding(folder)?;
        let store = folder.local_canvases.as_ref().or(folder.personal.as_ref())
            .ok_or("캔버스 저장소를 사용할 수 없습니다.")?;
        store.canvas_directory(entry)
    }
    pub fn forget(&self, label: &str) {
        if let Ok(mut readers) = self.readers.lock() {
            readers.remove(label);
        }
        if let Ok(mut edits) = self.edits.lock() {
            edits.remove(label);
        }
        let _ = self.set_editing(label, false);
        if let Ok(mut resolutions) = self.resolutions.lock() {
            resolutions.remove(label);
        }
    }
    fn binding(&self, label: &str) -> Result<Reader, String> {
        self.readers
            .lock()
            .map_err(|_| LOCK_ERROR)?
            .get(label)
            .cloned()
            .ok_or_else(|| "등록되지 않은 상세 창입니다.".into())
    }
}

#[cfg(any(test, windows))]
fn picker_result<T>(
    show: impl FnOnce() -> Result<(Option<PathBuf>, T), String> + Send + 'static,
) -> Result<Option<PathBuf>, String> {
    let (send, receive) = std::sync::mpsc::channel();
    std::thread::Builder::new()
        .name("folder-picker".into())
        .spawn(move || match show() {
            Ok((selection, shell)) => {
                let _ = send.send(Ok(selection));
                drop(shell);
            }
            Err(e) => {
                let _ = send.send(Err(e));
            }
        })
        .map_err(|e| e.to_string())?;
    receive.recv().map_err(|e| e.to_string())?
}

#[cfg(windows)]
fn folder_flags(isolated: bool) -> windows::Win32::UI::Shell::FILEOPENDIALOGOPTIONS {
    use windows::Win32::UI::Shell::{
        FOS_DONTADDTORECENT, FOS_FORCEFILESYSTEM, FOS_NOCHANGEDIR, FOS_PICKFOLDERS,
    };
    let flags = FOS_PICKFOLDERS | FOS_FORCEFILESYSTEM | FOS_NOCHANGEDIR;
    if isolated {
        flags | FOS_DONTADDTORECENT
    } else {
        flags
    }
}

#[cfg(all(feature = "desktop", not(test), not(windows)))]
fn pick_folder(
    scope: Option<std::ffi::OsString>,
    current: Option<PathBuf>,
) -> Result<Option<PathBuf>, String> {
    let mut dialog = rfd::FileDialog::new().set_title("Z3 Rulebook 데이터 폴더 열기");
    if let Some(dir) = current.or_else(|| scope.map(PathBuf::from)) {
        dialog = dialog.set_directory(dir);
    }
    Ok(dialog.pick_folder())
}

#[cfg(all(feature = "desktop", not(test), windows))]
fn pick_folder(
    scope: Option<std::ffi::OsString>,
    current: Option<PathBuf>,
) -> Result<Option<PathBuf>, String> {
    use std::os::windows::ffi::OsStringExt;
    use windows::{
        core::{w, HRESULT, HSTRING},
        Win32::{
            Foundation::ERROR_CANCELLED,
            System::Com::{
                CoCreateInstance, CoInitializeEx, CoTaskMemFree, CoUninitialize,
                CLSCTX_INPROC_SERVER, COINIT_APARTMENTTHREADED, COINIT_DISABLE_OLE1DDE,
            },
            UI::Shell::{
                FileOpenDialog, IFileOpenDialog, IShellItem, SHCreateItemFromParsingName,
                SIGDN_FILESYSPATH,
            },
        },
    };
    struct Apartment;
    impl Drop for Apartment {
        fn drop(&mut self) {
            // SAFETY: matched successful initialization on this picker thread.
            unsafe { CoUninitialize() }
        }
    }
    picker_result(move || {
        // SAFETY: the dialog and shell items stay on this one STA thread.
        // Deliver the copied filesystem path before releasing the dialog and COM.
        let open = || -> windows::core::Result<_> {
            unsafe {
                CoInitializeEx(None, COINIT_APARTMENTTHREADED | COINIT_DISABLE_OLE1DDE).ok()?;
                let apartment = Apartment;
                let dialog: IFileOpenDialog =
                    CoCreateInstance(&FileOpenDialog, None, CLSCTX_INPROC_SERVER)?;
                dialog.SetOptions(dialog.GetOptions()? | folder_flags(scope.is_some()))?;
                dialog.SetTitle(w!("Z3 Rulebook 데이터 폴더 열기"))?;
                let set_folder = |dir: &std::ffi::OsStr| -> windows::core::Result<()> {
                    // canonicalize returns extended paths; use the Shell's
                    // ordinary drive or UNC spelling for its initial view.
                    let name = match dir.to_str().and_then(|s| s.strip_prefix(r"\\?\")) {
                        Some(path) => match path.strip_prefix(r"UNC\") {
                            Some(share) => HSTRING::from(format!(r"\\{share}")),
                            None if path.as_bytes().get(1) == Some(&b':') => HSTRING::from(path),
                            None => HSTRING::from(dir),
                        },
                        None => HSTRING::from(dir),
                    };
                    let start: IShellItem = SHCreateItemFromParsingName(&name, None)?;
                    dialog.SetFolder(&start)
                };
                // A stale hint must not prevent choosing a replacement.
                // In isolated runs always fall back to the fixtures root.
                let opened = current
                    .as_ref()
                    .is_some_and(|p| set_folder(p.as_os_str()).is_ok());
                if !opened {
                    if let Some(root) = &scope {
                        set_folder(root)?;
                    }
                }
                if let Err(e) = dialog.Show(None) {
                    if e.code() == HRESULT::from_win32(ERROR_CANCELLED.0) {
                        return Ok((None, (None, dialog, apartment)));
                    }
                    return Err(e);
                }
                let item = dialog.GetResult()?;
                let ptr = item.GetDisplayName(SIGDN_FILESYSPATH)?;
                let path = std::ffi::OsString::from_wide(ptr.as_wide());
                CoTaskMemFree(Some(ptr.0.cast()));
                Ok((Some(PathBuf::from(path)), (Some(item), dialog, apartment)))
            }
        };
        open().map_err(|e| e.to_string())
    })
}

#[tauri::command]
pub async fn choose_folder(window: WebviewWindow) -> Result<Option<View>, String> {
    main_only(&window)?;
    #[cfg(all(feature = "desktop", not(test)))]
    {
        tauri::async_runtime::spawn_blocking(move || {
            let scope = std::env::var_os("RULEGRAPH_CI_DATA_ROOT");
            let state = window.state::<Workspace>();
            let dev = window.try_state::<crate::dev::Profile>();
            let config = if let Some(profile) = &dev {
                Some(profile.appdata().join("config"))
            } else if scope.is_some() {
                // A scoped native run must not read or write the real Shell directory.
                std::env::var_os("LOCALAPPDATA").map(|p| PathBuf::from(p).join("GameRules"))
            } else if cfg!(feature = "custom-protocol") {
                #[cfg(windows)]
                let portable = crate::sessions::portable_data();
                #[cfg(not(windows))]
                let portable: Option<PathBuf> = None;
                portable.or_else(|| window.path().app_local_data_dir().ok())
            } else {
                None
            };
            let current = state.picker_location(scope.as_deref(), config.as_deref());
            let Some(root) = pick_folder(scope.clone(), current)? else {
                return Ok(None);
            };
            if !reader::resolve_folder(window.app_handle())? {
                return Ok(None);
            }
            if let Some(dev) = dev {
                let root = Workspace::scoped_root(root, scope.as_deref())?;
                return state.select_development(root, dev.appdata()).map(Some);
            }
            #[cfg(windows)]
            if window
                .try_state::<crate::sessions::StartupScript>()
                .is_some()
            {
                let session = window.try_state::<crate::sessions::Session>();
                return state
                    .pick_installed(
                        root,
                        scope.as_deref(),
                        session.as_deref(),
                        config.as_deref(),
                    )
                    .map(Some);
            }
            if let Some(config) = config {
                let root = Workspace::scoped_root(root, scope.as_deref())?;
                return state.open(root, Some(&config), |_| None).map(Some);
            }
            state.select_scoped(root, scope.as_deref()).map(Some)
        })
        .await
        .map_err(|e| e.to_string())?
    }
    #[cfg(any(test, not(feature = "desktop")))]
    {
        Ok(None)
    }
}

#[tauri::command]
pub async fn import_settings(window: WebviewWindow, project: String) -> Result<View, String> {
    main_only(&window)?;
    tauri::async_runtime::spawn_blocking(move || window.state::<Workspace>().import_settings(&project))
        .await.map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn save_personal(
    window: WebviewWindow,
    project: String,
    change: personal::Change,
) -> Result<Value, String> {
    main_only(&window)?;
    tauri::async_runtime::spawn_blocking(move || window.state::<Workspace>().save(&project, change))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn open_canvas_folder(
    window: WebviewWindow,
    project: String,
    entry: Option<String>,
) -> Result<(), String> {
    main_only(&window)?;
    tauri::async_runtime::spawn_blocking(move || {
        let dir = window.state::<Workspace>().canvas_directory(&project, entry.as_deref())?;
        #[cfg(all(windows, feature = "desktop", not(test)))]
        if std::env::var_os("RULEGRAPH_CI_DATA_ROOT").is_none() {
            return open_in_explorer(dir);
        }
        let _ = dir;
        Err("현재 환경에서는 파일 탐색기를 열 수 없습니다.".into())
    }).await.map_err(|e| e.to_string())?
}

#[cfg(all(windows, feature = "desktop", not(test)))]
fn open_in_explorer(dir: PathBuf) -> Result<(), String> {
    use windows::{
        core::{w, HSTRING, PCWSTR},
        Win32::{
            System::Com::{CoInitializeEx, CoUninitialize, COINIT_APARTMENTTHREADED, COINIT_DISABLE_OLE1DDE},
            UI::{Shell::ShellExecuteW, WindowsAndMessaging::SW_SHOWNORMAL},
        },
    };
    const ERROR: &str = "Windows 파일 탐색기를 열지 못했습니다.";
    // Shell extensions require STA. Do not pass a command line, a path
    // from the webview, or a canvas document to the system shell.
    std::thread::Builder::new().spawn(move || {
        if !dir.is_dir() || dir.canonicalize().map_err(|_|ERROR)? != dir {
            return Err(ERROR.to_string());
        }
        let path = match dir.to_str().and_then(|p|p.strip_prefix(r"\\?\")) {
            Some(p) if p.starts_with(r"UNC\") => HSTRING::from(format!(r"\\{}", &p[4..])),
            Some(p) if p.as_bytes().get(1) == Some(&b':') => HSTRING::from(p),
            _ => HSTRING::from(dir.as_os_str()),
        };
        // SAFETY: path stays alive for the synchronous call. The COM
        // apartment is initialized and released on the same private thread.
        let result = unsafe {
            CoInitializeEx(None, COINIT_APARTMENTTHREADED | COINIT_DISABLE_OLE1DDE)
                .ok().map_err(|_|ERROR)?;
            let result = ShellExecuteW(None, w!("open"), &path, PCWSTR::null(), PCWSTR::null(), SW_SHOWNORMAL);
            CoUninitialize();
            result.0 as isize
        };
        if result > 32 { Ok(()) } else { Err(ERROR.into()) }
    }).map_err(|_|ERROR)?.join().map_err(|_|ERROR)?
}

#[tauri::command]
pub async fn refresh_folder(
    window: WebviewWindow,
    force: bool,
    project: String,
    revision: u64,
    confirm_personal: Option<String>,
) -> Result<Option<View>, String> {
    main_only(&window)?;
    tauri::async_runtime::spawn_blocking(move || {
        let app = window.state::<Workspace>();
        let mut state = app.current.lock().map_err(|_| LOCK_ERROR)?;
        let Some(folder) = state.as_mut() else {
            return Ok(None);
        };
        if let Err(e) = validate_binding(folder) {
            folder.unavailable = true;
            return Err(e);
        }
        let dirty = folder.dirty.swap(false, Ordering::AcqRel);
        if force
            || folder
                .personal
                .as_ref()
                .is_some_and(|s| s.current().is_err())
            || dirty
            || folder.unavailable
            || folder.catalog.needs_retry
            || !folder.root.is_dir()
        {
            folder.update()?
        }
        if !force && confirm_personal.is_none() && folder.id == project && folder.revision == revision {
            return Ok(None);
        }
        let mut view = folder.view();
        if let Some(key) = confirm_personal {
            if folder.id == project && folder.personal.as_ref().is_some_and(|s| s.confirms(&key)) {
                view.personal["confirmedKey"] = json!(key);
            }
        }
        Ok(Some(view))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn read_article(window: WebviewWindow, revision: u64) -> Result<Option<Detail>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let app = window.state::<Workspace>();
        let mut state = app.current.lock().map_err(|_| LOCK_ERROR)?;
        let Reader { project, id, kind, .. } = app.binding(window.label())?;
        let folder = state
            .as_mut()
            .filter(|f| f.id == project)
            .ok_or("다른 데이터 폴더가 열렸습니다. 기존 상세 창을 닫아 주세요.")?;
        validate_binding(folder)?;
        if revision == 0 {
            folder.prepare_destination(&id)?;
        }
        if !folder.unavailable && revision == folder.revision {
            return Ok(None);
        }
        if folder.source(&id)?.kind != kind {
            return Err("문서 종류가 변경되었습니다.".into());
        }
        let mut detail = folder.detail(&id)?;
        let mut readers = app.readers.lock().map_err(|_| LOCK_ERROR)?;
        let live = readers.get_mut(window.label()).ok_or("상세 창이 닫혔습니다.")?;
        live.show(&detail);
        detail.fragment = live.fragment.take();
        Ok(Some(detail))
    })
    .await
    .map_err(|e| e.to_string())?
}

// The main page arms the close handler after installing its writer. All
// normal exits (including Alt+F4 and CLI close) pass through CloseRequested.
#[tauri::command]
pub fn workspace_close(window: WebviewWindow, proceed: bool) -> Result<(), String> {
    main_only(&window)?;
    let workspace = window.state::<Workspace>();
    workspace.flush_before_close.store(!proceed, Ordering::Release);
    if proceed {
        if let Err(e) = window.close() {
            workspace.flush_before_close.store(true, Ordering::Release);
            return Err(e.to_string());
        }
    }
    Ok(())
}

// At 896 wide the font family and size share a row. The sizing baseline
// includes a fixed allowance for the frame. The toolbar scales with the app.
pub(crate) fn settings_size(percent: u16, work: Option<(f64, f64)>) -> (f64, f64) {
    let zoom = f64::from(percent) / 100.;
    let (mut width, mut height) = (896. * zoom, 32. + 616. * zoom);
    if let Some((w, h)) = work {
        height = height.min((h * 0.92).floor()).max(320.);
        width = width.min(w * 0.92).min(height * 1.6).floor().max(420.);
    }
    (width, height)
}

// A singleton per application, independent of the number of readers. Only
// the main view owns folder selection, persistence and the editor lifetime.
#[tauri::command]
pub async fn settings_window(
    window: WebviewWindow,
    action: String,
    app_zoom: Option<u16>,
) -> Result<bool, String> {
    main_only(&window)?;
    let app = window.app_handle();
    static OPENING: Mutex<()> = Mutex::new(());
    let _guard = OPENING.lock().map_err(|_| LOCK_ERROR)?;
    let existing = app.get_webview_window("settings");
    let err = |e: tauri::Error| e.to_string();
    match action.as_str() {
        "state" => return Ok(existing.is_some()),
        "close" => {
            existing.ok_or("TARGET_CHANGED")?.close().map_err(err)?;
            return Ok(false);
        }
        "open" => {}
        _ => return Err("INVALID_REQUEST".into()),
    }
    let win = match existing {
        Some(w) => w,
        None => {
            let zoom = app_zoom.unwrap_or(100);
            if !(50..=200).contains(&zoom) || zoom % 10 != 0 {
                return Err("INVALID_REQUEST".into());
            }
            let monitor = window.current_monitor().ok().flatten();
            let work = monitor.as_ref().map(|screen| {
                let size = screen.work_area().size.to_logical::<f64>(screen.scale_factor());
                (size.width, size.height)
            });
            let (width, height) = settings_size(zoom, work);
            let state = app.state::<Workspace>();
            let title = state.current.lock().map_err(|_| LOCK_ERROR)?.as_ref()
                .map(|folder| format!("설정 — {}", folder.catalog.folder))
                .unwrap_or_else(|| "설정 — Z3 Rulebook".into());
            crate::dev::window(app, "settings", WebviewUrl::App("workspace.html".into()), &title)
                .initialization_script("window.__RULEGRAPH_SETTINGS__ = true;")
                .on_document_title_changed(|win, name| {
                    if name.starts_with("설정 — ") {
                        let _ = win.set_title(&name);
                    }
                })
                .zoom_hotkeys_enabled(false)
                .inner_size(width, height)
                .min_inner_size(420., 320.)
                .center()
                .prevent_overflow()
                .visible(false)
                .build()
                .map_err(err)?
        }
    };
    crate::restore(&win).map_err(err)?;
    win.set_focus().map_err(err)?;
    Ok(true)
}

#[tauri::command]
pub async fn open_article(
    window: WebviewWindow,
    project: String,
    id: String,
    node: Option<bool>,
    fragment: Option<String>,
) -> Result<String, String> {
    let app: &AppHandle = window.app_handle();
    let state = app.state::<Workspace>();
    let mut origin = vec![window.label().to_owned()];
    if window.label() != "main" {
        let parent = state.binding(window.label())?;
        if parent.project != project {
            return Err("다른 폴더의 문서입니다.".into());
        }
        origin.extend(parent.origin);
    }
    let fragment = fragment.filter(|text| !text.is_empty());
    if fragment.as_ref().is_some_and(|s| s.len() > 4096 || s.contains('\0')) {
        return Err("올바른 문단을 지정해 주세요.".into());
    }
    let (name, kind, zoom) = {
        let mut guard = state.current.lock().map_err(|_| LOCK_ERROR)?;
        let folder = guard
            .as_mut()
            .filter(|f| !f.unavailable && f.id == project)
            .ok_or("폴더를 다시 확인해 주세요.")?;
        validate_binding(folder)?;
        folder.prepare_destination(&id)?;
        let item = folder.source(&id)?;
        if (item.kind == Kind::Node) != node.unwrap_or(false) {
            return Err("등록되지 않은 문서 종류입니다.".into());
        }
        let zoom = match state.app_zoom.load(Ordering::Acquire) {
            0 => crate::dev_zoom(window.clone())
                .or_else(|| folder.personal()["appZoom"].as_u64().map(|z| z as u16))
                .unwrap_or(100),
            percent => percent,
        };
        (item.name.clone(), item.kind, zoom)
    };
    let work = window.current_monitor().ok().flatten().map(|screen| {
        let size = screen.work_area().size.to_logical::<f64>(screen.scale_factor());
        (size.width, size.height)
    });
    let (width, height) = reader::reader_size(zoom, work);
    let key = format!("reader-{}", Uuid::new_v4());
    state
        .readers
        .lock()
        .map_err(|_| LOCK_ERROR)?
        .insert(key.clone(), Reader::new(project, id, kind, origin, fragment));
    let created = crate::dev::window(
        app,
        &key,
        WebviewUrl::App("article.html".into()),
        &format!("{} — Z3 Rulebook", name.chars().take(120).collect::<String>()),
    )
    .zoom_hotkeys_enabled(false)
    .inner_size(width, height)
    .min_inner_size(420., 320.)
    .resizable(true)
    .prevent_overflow()
    .build();
    match created {
        Ok(w) => {
            let _ = w.set_focus();
            Ok(key)
        }
        Err(e) => {
            state.forget(&key);
            Err(e.to_string())
        }
    }
}
