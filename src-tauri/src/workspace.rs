use crate::{
    catalog::{Catalog, Document, Kind},
    markdown,
    report::Report,
    AppHandle, WebviewWindow,
};
use notify::{EventKind, RecursiveMode, Watcher};
use serde::Serialize;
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
    id: String,
    root: PathBuf,
    binding: Option<crate::sessions::FolderRef>,
    catalog: Catalog,
    revision: u64,
    dirty: Arc<AtomicBool>,
    watcher: Option<notify::RecommendedWatcher>,
    unavailable: bool,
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
}

#[derive(Clone)]
struct Reader {
    project: String,
    id: String,
    kind: Kind,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct View {
    project: String,
    revision: u64,
    #[serde(flatten)]
    catalog: Catalog,
    watching: bool,
}

#[derive(Serialize)]
pub struct Article {
    title: String,
    file: String,
    html: String,
}

#[derive(Serialize)]
pub struct Detail {
    revision: u64,
    project: String,
    doc: Document,
    html: String,
    extras: Vec<Article>,
    nodes: Vec<Document>,
    related: Vec<Document>,
    report: Report,
}

const LOCK_ERROR: &str = "폴더 정보를 읽을 수 없습니다.";

impl Folder {
    fn view(&self) -> View {
        View {
            project: self.id.clone(),
            revision: self.revision,
            catalog: self.catalog.clone(),
            watching: self.watcher.is_some(),
        }
    }

    fn new(root: PathBuf) -> Result<Self, String> {
        Self::open(root, None)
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
            id: Uuid::new_v4().to_string(),
            catalog,
            dirty,
            watcher,
            revision: 1,
            unavailable: false,
        })
    }

    fn update(&mut self) -> Result<(), String> {
        self.revision += 1;
        match Self::read_catalog(&self.root, self.binding.as_ref()) {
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
        if self.unavailable {
            return Err("원본 폴더를 확인할 수 없습니다.".into());
        }
        let doc = self
            .catalog
            .find(id)
            .filter(|d| d.claim() || d.kind == Kind::Node)
            .ok_or("문서가 삭제됐거나 ID가 겹칩니다.")?;
        let mut budget = 24 * 1024 * 1024;
        let html = markdown::render(&self.root, doc, &mut budget);
        let extras = doc
            .notes
            .iter()
            .map(|key| {
                if let Some(note) = self.catalog.find(key).filter(|n| n.kind == Kind::Note) {
                    Article {
                        title: note.name.clone(),
                        file: note.file.clone(),
                        html: markdown::render(&self.root, note, &mut budget),
                    }
                } else {
                    Article {
                        title: format!("연결할 수 없는 세부 문서 · {key}"),
                        file: String::new(),
                        html: String::new(),
                    }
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
        if doc.kind == Kind::Node {
            related.extend(
                self.catalog
                    .docs
                    .iter()
                    .filter(|d| !d.conflict && d.claim() && d.nodes.contains(&doc.id))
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
        Ok(Detail {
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
    fn checked_selection(
        root: PathBuf,
        scope: Option<&std::ffi::OsStr>,
    ) -> Result<PathBuf, String> {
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
        self.select(Self::checked_selection(root, scope)?)
    }

    #[cfg(any(test, all(windows, feature = "desktop")))]
    pub(crate) fn select_installed(
        &self,
        target: crate::sessions::FolderRef,
        scope: Option<&std::ffi::OsStr>,
        session: Option<&crate::sessions::Session>,
    ) -> Result<View, String> {
        let mut state = self.current.lock().map_err(|_| LOCK_ERROR)?;
        target.validate()?;
        let selected = Self::checked_selection(target.path.clone(), scope)?;
        let folder = Folder::open(selected, Some(target.clone()))?;
        if let Some(session) = session {
            session.selected(&target)?;
        }
        let view = folder.view();
        *state = Some(folder);
        Ok(view)
    }

    pub fn select(&self, root: PathBuf) -> Result<View, String> {
        let mut state = self.current.lock().map_err(|_| LOCK_ERROR)?;
        let folder = Folder::new(root)?;
        let view = folder.view();
        *state = Some(folder);
        Ok(view)
    }
    pub fn forget(&self, label: &str) {
        if let Ok(mut readers) = self.readers.lock() {
            readers.remove(label);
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
fn pick_folder(_: Option<std::ffi::OsString>) -> Result<Option<PathBuf>, String> {
    Ok(rfd::FileDialog::new()
        .set_title("Rulegraph 데이터 폴더 열기")
        .pick_folder())
}

#[cfg(all(feature = "desktop", not(test), windows))]
pub(crate) fn pick_folder(scope: Option<std::ffi::OsString>) -> Result<Option<PathBuf>, String> {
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
                dialog.SetTitle(w!("Rulegraph 데이터 폴더 열기"))?;
                if let Some(dir) = &scope {
                    let start: IShellItem =
                        SHCreateItemFromParsingName(&HSTRING::from(dir.as_os_str()), None)?;
                    dialog.SetFolder(&start)?;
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
            let Some(root) = pick_folder(scope.clone())? else {
                return Ok(None);
            };
            let workspace = window.state::<Workspace>();
            #[cfg(windows)]
            if window
                .try_state::<crate::sessions::StartupScript>()
                .is_some()
            {
                let session = window.try_state::<crate::sessions::Session>();
                let target = crate::sessions::FolderRef::capture(&root)?;
                return workspace
                    .select_installed(target, scope.as_deref(), session.as_deref())
                    .map(Some);
            }
            workspace.select_scoped(root, scope.as_deref()).map(Some)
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
pub async fn refresh_folder(
    window: WebviewWindow,
    force: bool,
    project: String,
    revision: u64,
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
            || dirty
            || folder.unavailable
            || folder.catalog.needs_retry
            || !folder.root.is_dir()
        {
            folder.update()?
        }
        if !force && folder.id == project && folder.revision == revision {
            return Ok(None);
        }
        Ok(Some(folder.view()))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn read_article(window: WebviewWindow, revision: u64) -> Result<Option<Detail>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let app = window.state::<Workspace>();
        let Reader { project, id, kind } = app.binding(window.label())?;
        let state = app.current.lock().map_err(|_| LOCK_ERROR)?;
        let folder = state
            .as_ref()
            .filter(|f| f.id == project)
            .ok_or("다른 데이터 폴더가 열렸습니다. 기존 상세 창을 닫아 주세요.")?;
        validate_binding(folder)?;
        if !folder.unavailable && revision == folder.revision {
            return Ok(None);
        }
        if folder.catalog.find(&id).map(|d| d.kind) != Some(kind) {
            return Err("문서가 삭제됐거나 종류 또는 ID가 변경되었습니다.".into());
        }
        folder.detail(&id).map(Some)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn open_article(
    window: WebviewWindow,
    project: String,
    id: String,
    node: Option<bool>,
) -> Result<(), String> {
    let app: &AppHandle = window.app_handle();
    let state = app.state::<Workspace>();
    if window.label() != "main" && state.binding(window.label())?.project != project {
        return Err("다른 폴더의 문서입니다.".into());
    }
    let (name, kind) = {
        let guard = state.current.lock().map_err(|_| LOCK_ERROR)?;
        let folder = guard
            .as_ref()
            .filter(|f| !f.unavailable && f.id == project)
            .ok_or("폴더를 다시 확인해 주세요.")?;
        validate_binding(folder)?;
        let item = folder
            .catalog
            .find(&id)
            .filter(|d| {
                if node == Some(true) {
                    d.kind == Kind::Node
                } else {
                    d.claim()
                }
            })
            .ok_or("등록되지 않은 노드 또는 명제입니다.")?;
        (item.name.clone(), item.kind)
    };
    let key = format!("reader-{}", Uuid::new_v4());
    state
        .readers
        .lock()
        .map_err(|_| LOCK_ERROR)?
        .insert(key.clone(), Reader { project, id, kind });
    let created = crate::dev::window(
        app,
        &key,
        WebviewUrl::App("article.html".into()),
        &format!("{} — Rulegraph", name.chars().take(120).collect::<String>()),
    )
    .zoom_hotkeys_enabled(false)
    .inner_size(932., 680.)
    .min_inner_size(420., 320.)
    .resizable(true)
    .prevent_overflow()
    .build();
    match created {
        Ok(w) => {
            let _ = w.set_focus();
            Ok(())
        }
        Err(e) => {
            state.forget(&key);
            Err(e.to_string())
        }
    }
}
