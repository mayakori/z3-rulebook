//! In-place reader changes keep the window label, its opener and the folder lease.
use super::*;

pub(super) fn content_version(doc: &Document) -> String {
    format!("{}:{}", doc.hash, crate::catalog::digest(&doc.body))
}

impl Folder {
    // A link may be clicked after a filesystem notification but before the
    // next main-window poll. Refresh the shared catalog while holding its lease.
    pub(super) fn prepare_destination(&mut self, id: &str) -> Result<(), String> {
        if self.dirty.swap(false, Ordering::AcqRel)
            || self.catalog.needs_retry
            || self.watcher.is_none()
        {
            return self.update();
        }
        // A second file with the same ID may exist before the watcher fires.
        // Reuse the folder's checked scan only on actual transitions, never on
        // periodic reader polls. An unchanged target keeps its current revision.
        if let Some(store) = &self.personal {
            store.current()?;
        }
        let fresh = Self::read_catalog(&self.root, self.binding.as_ref())?;
        let Some(actual) = fresh.find(id) else {
            self.dirty.store(true, Ordering::Release);
            return Err("문서를 읽을 수 없거나 ID가 겹칩니다.".into());
        };
        if !self.catalog.find(id).is_some_and(|doc| {
            actual.path == doc.path
                && actual.kind == doc.kind
                && actual.hash == doc.hash
                && actual.body == doc.body
        }) {
            self.dirty.store(true, Ordering::Release);
            return Err("문서가 변경되었습니다. 갱신 후 다시 시도하세요.".into());
        }
        Ok(())
    }
}

impl Workspace {
    pub(super) fn navigate(
        &self,
        label: &str,
        project: &str,
        from: &str,
        id: &str,
    ) -> Result<Detail, String> {
        let mut state = self.current.lock().map_err(|_| LOCK_ERROR)?;
        let folder = state
            .as_mut()
            .filter(|f| f.id == project && !f.unavailable)
            .ok_or("원래 데이터 폴더가 닫혔습니다.")?;
        validate_binding(folder)?;
        let reader = self.binding(label)?;
        if reader.project != project || reader.id != from {
            return Err("상세 창의 문서가 변경되었습니다.".into());
        }
        // Never repoint a live reader on failed lookup, ambiguous IDs or read errors.
        folder.prepare_destination(id)?;
        let detail = folder.detail(id)?;
        let mut readers = self.readers.lock().map_err(|_| LOCK_ERROR)?;
        let live = readers
            .get_mut(label)
            .filter(|w| w.project == project && w.id == from)
            .ok_or("상세 창이 닫혔거나 변경되었습니다.")?;
        live.id = detail.doc.id.clone();
        live.kind = detail.doc.kind;
        Ok(detail)
    }
}

#[tauri::command]
pub async fn navigate_article(
    window: WebviewWindow,
    project: String,
    from: String,
    id: String,
) -> Result<Detail, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let detail = window
            .state::<Workspace>()
            .navigate(window.label(), &project, &from, &id)?;
        let title = format!(
            "{} — Rulegraph",
            detail.doc.name.chars().take(120).collect::<String>()
        );
        let _ = window.set_title(&crate::dev::reader_title(window.app_handle(), &title));
        Ok(detail)
    })
    .await
    .map_err(|e| e.to_string())?
}

pub(crate) fn restore_origin(app: &AppHandle, label: &str) -> Result<(), String> {
    let workspace = app.state::<Workspace>();
    let reader = workspace.binding(label)?;
    if !workspace
        .current
        .lock()
        .map_err(|_| LOCK_ERROR)?
        .as_ref()
        .is_some_and(|f| f.id == reader.project && !f.unavailable)
    {
        return Err("원래 데이터 폴더가 닫혔습니다.".into());
    }
    let mut child = label;
    for parent in &reader.origin {
        let Some(target) = app.get_webview_window(parent) else {
            child = parent;
            continue;
        };
        if target.is_minimized().unwrap_or(false) {
            target.unminimize().map_err(|e| e.to_string())?;
        }
        target.set_focus().map_err(|e| e.to_string())?;
        // Use only a native-generated reader label; no document or path goes into JS.
        if let Some(id) = child
            .strip_prefix("reader-")
            .and_then(|s| Uuid::parse_str(s).ok())
        {
            target.eval(format!("window.dispatchEvent(new CustomEvent('rulegraph-return',{{detail:'reader-{id}'}}))"))
                .map_err(|e| e.to_string())?;
        }
        return Ok(());
    }
    Err("복귀할 창이 없습니다.".into())
}

// A closed opener's receipt stays valid until its last descendant closes.
pub(crate) fn release_origin(app: &AppHandle, label: &str) {
    let workspace = app.state::<Workspace>();
    let Ok(reader) = workspace.binding(label) else {
        return;
    };
    workspace.forget(label);
    let mut child = label;
    for parent in &reader.origin {
        let Ok(live) = workspace.readers.lock() else {
            return;
        };
        if live.contains_key(child)
            || live
                .values()
                .any(|r| r.origin.iter().any(|name| name == child))
        {
            return;
        }
        drop(live);
        if let (Some(target), Some(id)) = (
            app.get_webview_window(parent),
            child
                .strip_prefix("reader-")
                .and_then(|s| Uuid::parse_str(s).ok()),
        ) {
            let _ = target.eval(format!(
                "window.dispatchEvent(new CustomEvent('rulegraph-released',{{detail:'reader-{id}'}}))"
            ));
            return;
        }
        child = parent;
    }
}

#[tauri::command]
pub async fn return_to_origin(window: WebviewWindow) -> Result<(), String> {
    restore_origin(window.app_handle(), window.label())
}

// A palette call belongs to the actual caller, even when several readers
// display the same document or its original sheet no longer exists.
#[tauri::command]
pub async fn palette_window(
    window: WebviewWindow,
    project: String,
    reader: Option<String>,
) -> Result<(), String> {
    let app = window.app_handle();
    let ws = app.state::<Workspace>();
    let returning = window.label() == "main";
    let label = match (returning, reader.as_deref()) {
        (true, Some(label)) => label,
        (false, None) => window.label(),
        _ => return Err("잘못된 팔레트 호출입니다.".into()),
    };
    if ws.binding(label)?.project != project {
        return Err("다른 폴더의 창입니다.".into());
    }
    {
        let guard = ws.current.lock().map_err(|_| LOCK_ERROR)?;
        let folder = guard.as_ref().filter(|f| f.id == project && !f.unavailable)
            .ok_or("폴더가 변경되었습니다.")?;
        validate_binding(folder)?;
    }
    let target = app.get_webview_window(if returning { label } else { "main" })
        .ok_or("창이 닫혔습니다.")?;
    if target.is_minimized().map_err(|e| e.to_string())? {
        target.unminimize().map_err(|e| e.to_string())?;
    }
    target.set_focus().map_err(|e| e.to_string())?;
    // Both identifiers have been checked against native bindings. No query
    // text, reader content or script from the invoking window is forwarded.
    let event = if returning { "rulegraph-palette-return" } else { "rulegraph-palette" };
    let data = json!({"project":project,"reader":label});
    target.eval(format!("window.dispatchEvent(new CustomEvent('{event}',{{detail:{data}}}))"))
        .map_err(|e| e.to_string())
}
