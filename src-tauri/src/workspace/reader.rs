//! A reader keeps its original folder and opener while following document links.
//! Paths and write targets are always resolved from the native folder catalog.
use super::*;
use std::sync::mpsc;

#[derive(Serialize)]
pub(super) struct Target {
    id: String,
    kind: Kind,
    name: String,
    file: String,
    conflict: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    error: Option<&'static str>,
}

impl From<&Document> for Target {
    fn from(doc: &Document) -> Self {
        Self {
            id: doc.id.clone(),
            kind: doc.kind,
            name: doc.name.clone(),
            file: doc.file.clone(),
            conflict: doc.conflict,
            error: None,
        }
    }
}

impl From<&crate::catalog::deleted::DeletedNote> for Target {
    fn from(note: &crate::catalog::deleted::DeletedNote) -> Self {
        Self {
            id: note.id.clone(),
            kind: Kind::Note,
            name: note.name.clone(),
            file: note.file.clone(),
            conflict: false,
            error: Some("삭제됨"),
        }
    }
}

impl Target {
    pub(super) fn uncertain(note: &crate::catalog::deleted::DeletedNote) -> Self {
        Self { error: Some("확인 불가"), ..Self::from(note) }
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Embed {
    #[serde(flatten)]
    target: Target,
    body: String,
    body_start: usize,
    content_version: String,
}

impl Reader {
    pub(super) fn new(
        project: String,
        id: String,
        kind: Kind,
        origin: Vec<String>,
        fragment: Option<String>,
    ) -> Self {
        Self {
            project,
            opened: HashMap::from([(id.clone(), (kind, Vec::new()))]),
            id,
            kind,
            origin,
            explicit_close: false,
            fragment,
            images: Default::default(),
            deletion: None,
        }
    }

    pub(super) fn show(&mut self, detail: &Detail) {
        if self.id != detail.doc.id {
            self.deletion = None;
        }
        self.id = detail.doc.id.clone();
        self.kind = detail.doc.kind;
        self.images = Arc::clone(&detail.images);
        let tabs = detail
            .extras
            .iter()
            .filter(|s| s.error.is_none())
            .map(|s| s.id.clone())
            .collect();
        self.opened.insert(self.id.clone(), (self.kind, tabs));
    }

    // A selection or rename applies to the currently displayed document
    // only, not to the reader's complete history of visited destinations.
    pub(super) fn shows_article(&self, doc: &Document, catalog: &Catalog) -> bool {
        if doc.id == self.id {
            return doc.kind == self.kind && doc.has_article();
        }
        self.shows_tab(&self.id, doc, catalog)
    }

    fn shows_tab(&self, id: &str, doc: &Document, catalog: &Catalog) -> bool {
        doc.kind == Kind::Note && self.opened.get(id).is_some_and(|(kind, tabs)| {
            tabs.contains(&doc.id)
                && catalog.find(id).is_some_and(|host| {
                    host.kind == *kind && host.notes.contains(&doc.id)
                })
        })
    }

    pub(super) fn may_write(&self, doc: &Document, catalog: &Catalog) -> bool {
        // A visible label, an embedded preview or a guessed ID grants no write
        // access. Recheck the parent relationship against the same locked
        // snapshot as the bytes to publish, including when saving on close.
        if !doc.has_article() {
            return false;
        }
        self.opened
            .get(&doc.id)
            .is_some_and(|(kind, _)| *kind == doc.kind)
            || self.opened.keys().any(|id| self.shows_tab(id, doc, catalog))
    }
}

impl Folder {
    pub(super) fn source(&self, id: &str) -> Result<&Document, String> {
        self.catalog.find(id).ok_or_else(|| {
            if let Some(duplicate) = self.catalog.docs.iter().find(|d| d.id == id && d.conflict) {
                format!("ID 충돌 · {} · {}", id, duplicate.file)
            } else if self.catalog.incomplete_scan {
                format!("일시적으로 문서를 읽을 수 없습니다. · {id}")
            } else {
                format!("문서 삭제됨 · {id}")
            }
        })
    }
}

pub(super) fn reader_size(zoom: u16, work: Option<(f64, f64)>) -> (f64, f64) {
    let scale = f64::from(zoom) / 100.;
    let (width, height) = (1120. * scale, 760. * scale);
    match work {
        Some((w, h)) => (
            width.min((w * 0.92).floor()).max(420.),
            height.min((h * 0.92).floor()).max(320.),
        ),
        None => (width, height),
    }
}

fn with_reader<T>(
    window: &WebviewWindow,
    project: &str,
    op: impl FnOnce(&mut Folder, &Reader) -> Result<T, String>,
) -> Result<T, String> {
    let app = window.state::<Workspace>();
    let mut current = app.current.lock().map_err(|_| LOCK_ERROR)?;
    let folder = current
        .as_mut()
        .filter(|f| f.id == project && !f.unavailable)
        .ok_or("원래 데이터 폴더가 닫혔습니다.")?;
    let reader = app.binding(window.label())?;
    if reader.project != project {
        return Err("다른 데이터 폴더의 상세 창입니다.".into());
    }
    let _pin = folder.binding.as_ref().map(|b| b.pin()).transpose()?;
    if let Some(store) = &folder.personal {
        store.current()?;
    }
    op(folder, &reader)
}

#[tauri::command]
pub async fn article_embed(
    window: WebviewWindow,
    project: String,
    id: String,
) -> Result<Embed, String> {
    tauri::async_runtime::spawn_blocking(move || {
        with_reader(&window, &project, |folder, reader| {
            let doc = folder.source(&id)?;
            reader.images.lock().map_err(|_| LOCK_ERROR)?.allow(doc);
            Ok(Embed {
                target: Target::from(doc),
                body: doc.body.clone(),
                body_start: doc.body_start,
                content_version: doc.source_version.clone(),
            })
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn article_image(
    window: WebviewWindow,
    project: String,
    id: String,
    src: String,
    wiki: Option<bool>,
) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        with_reader(&window, &project, |folder, reader| {
            let doc = folder.source(&id)?;
            reader
                .images
                .lock()
                .map_err(|_| LOCK_ERROR)?
                .url(&folder.root, doc, &src, wiki.unwrap_or(false))
                .ok_or_else(|| "폴더 안의 이미지 파일을 확인하세요.".into())
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

// The caption can close this reader in the very next window message. Accept
// and publish this single-field commit in order, while its binding is live.
#[tauri::command]
pub fn save_reader_width(
    window: WebviewWindow,
    project: String,
    field: personal::WidthField,
    value: Option<u32>,
) -> Result<Value, String> {
    with_reader(&window, &project, |folder, _| {
        let store = folder
            .personal
            .as_mut()
            .ok_or("현재 폴더의 프로필을 확인해 주세요.")?;
        store.save_reader_width(field, value)
    })
}

#[derive(Serialize, Deserialize, Copy, Clone, Eq, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum Action {
    Reader,
    Main,
    Folder,
}

impl Action {
    pub(super) fn after_edit(self) -> CloseStep {
        if self == Self::Main { CloseStep::Flush } else { CloseStep::Proceed }
    }
}

pub(super) struct Pending {
    action: Action,
    answer: mpsc::Sender<bool>,
}

impl Workspace {
    pub(crate) fn take_explicit_close(&self, label: &str) -> bool {
        self.readers
            .lock()
            .ok()
            .and_then(|mut map| {
                map.get_mut(label)
                    .map(|reader| std::mem::take(&mut reader.explicit_close))
            })
            .unwrap_or(false)
    }

    // Reloading a WebView discards its pending JS callback, not its HWND.
    // Cancel only that callback, never grant a previous close or folder switch.
    pub(super) fn reset_editor(&self, label: &str) -> Result<(), String> {
        let mut pending = self.resolutions.lock().map_err(|_| LOCK_ERROR)?;
        self.set_editing(label, false)?;
        if let Some(old) = pending.remove(label) {
            let _ = old.answer.send(false);
        }
        Ok(())
    }

    pub(super) fn begin_resolution(
        &self,
        label: &str,
        action: Action,
    ) -> Result<mpsc::Receiver<bool>, String> {
        let (answer, result) = mpsc::channel();
        let mut pending = self.resolutions.lock().map_err(|_| LOCK_ERROR)?;
        if pending.contains_key(label) || self.draft_owner(Some(label)).is_none() {
            return Err("편집 중인 창의 확인을 기다리고 있습니다.".into());
        }
        pending.insert(label.to_owned(), Pending { action, answer });
        Ok(result)
    }

    fn resolve(&self, label: &str, action: Action, proceed: bool) -> Result<(), String> {
        let mut pending = self.resolutions.lock().map_err(|_| LOCK_ERROR)?;
        if pending.get(label).is_none_or(|p| p.action != action) {
            return Err("편집 확인 요청이 변경되었습니다.".into());
        }
        if proceed && self.draft_owner(Some(label)).is_some() {
            return Err("저장 안 된 문서가 남아 있습니다.".into());
        }
        let response = pending.remove(label).expect("pending action was checked");
        response
            .answer
            .send(proceed)
            .map_err(|_| "편집 확인 요청이 만료되었습니다.".into())
    }
}

// A real click on the reader caption identifies the caller even where the
// WebView child, not its parent HWND, holds keyboard focus. A background
// window.close from another window or the CLI does not set this one-shot flag.
pub(crate) fn close_reader(window: &WebviewWindow) -> tauri::Result<()> {
    let state = window.state::<Workspace>();
    if let Ok(mut readers) = state.readers.lock() {
        if let Some(reader) = readers.get_mut(window.label()) {
            reader.explicit_close = true;
        }
    }
    window.close().inspect_err(|_| {
        state.take_explicit_close(window.label());
    })
}

// The request originates from CloseRequested or the main folder picker.
// The webview can answer its own pending question only. Never wait while
// holding the UI thread or the folder lock needed by save_article_body.
#[tauri::command]
pub fn finish_article_edit(
    window: WebviewWindow,
    action: Action,
    proceed: bool,
) -> Result<(), String> {
    window
        .state::<Workspace>()
        .resolve(window.label(), action, proceed)
}

#[cfg(all(feature = "desktop", not(test)))]
fn prompt(app: &AppHandle, label: &str, action: Action) -> Result<mpsc::Receiver<bool>, String> {
    let reader = app
        .get_webview_window(label)
        .ok_or("상세 창이 닫혔습니다.")?;
    let _ = reader.unminimize();
    let _ = reader.set_focus();
    let state = app.state::<Workspace>();
    let reply = state.begin_resolution(label, action)?;
    let payload = json!(action);
    if let Err(error) = reader.eval(format!(
        "window.dispatchEvent(new CustomEvent('finish-body-edit',{{detail:{payload}}}))"
    )) {
        let _ = state.resolve(label, action, false);
        return Err(error.to_string());
    }
    Ok(reply)
}

#[cfg(all(feature = "desktop", not(test)))]
pub(super) fn resolve_folder(app: &AppHandle) -> Result<bool, String> {
    while let Some(label) = app.state::<Workspace>().draft_owner(None) {
        if !prompt(app, &label, Action::Folder)?.recv().unwrap_or(false) {
            return Ok(false);
        }
    }
    Ok(true)
}

#[cfg(all(windows, feature = "desktop", not(test)))]
pub(crate) fn request_close(app: &AppHandle, target: &str, label: &str) {
    let action = if target == "main" {
        Action::Main
    } else {
        Action::Reader
    };
    let Ok(reply) = prompt(app, label, action) else {
        return;
    };
    let Some(window) = app.get_webview_window(target) else {
        return;
    };
    tauri::async_runtime::spawn_blocking(move || {
        // guard_close rearmed the main page so a failed save leaves it usable.
        // On success, repeat its exit flush. A plain close would hide to tray.
        if reply.recv().unwrap_or(false) {
            if action.after_edit() == CloseStep::Flush {
                let _ = window.eval("window.dispatchEvent(new Event('workspace-close'))");
            } else {
                let _ = close_reader(&window);
            }
        }
    });
}
