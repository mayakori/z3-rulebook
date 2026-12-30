//! In-place reader changes keep the window label, its opener and the folder lease.
use super::*;

impl Workspace {
    pub(super) fn navigate(
        &self,
        label: &str,
        project: &str,
        from: &str,
        id: &str,
    ) -> Result<Detail, String> {
        let state = self.current.lock().map_err(|_| LOCK_ERROR)?;
        let folder = state
            .as_ref()
            .filter(|f| f.id == project && !f.unavailable)
            .ok_or("원래 데이터 폴더가 닫혔습니다.")?;
        validate_binding(folder)?;
        let reader = self.binding(label)?;
        if reader.project != project || reader.id != from {
            return Err("상세 창의 문서가 변경되었습니다.".into());
        }
        // Never repoint a live reader on failed lookup, ambiguous IDs or read errors.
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

// Keep the main-tab receipt for a closed opener while a descendant still needs it.
pub(crate) fn release_origin(app: &AppHandle, label: &str) {
    let workspace = app.state::<Workspace>();
    let Ok(reader) = workspace.binding(label) else {
        return;
    };
    let root = reader
        .origin
        .iter()
        .rev()
        .find(|name| *name != "main")
        .map_or(label, String::as_str);
    workspace.forget(label);
    let Ok(live) = workspace.readers.lock() else {
        return;
    };
    if live.contains_key(root)
        || live
            .values()
            .any(|r| r.origin.iter().any(|name| name == root))
    {
        return;
    }
    drop(live);
    if let (Some(target), Some(id)) = (
        app.get_webview_window("main"),
        root.strip_prefix("reader-")
            .and_then(|s| Uuid::parse_str(s).ok()),
    ) {
        let _ = target.eval(format!(
            "window.dispatchEvent(new CustomEvent('rulegraph-released',{{detail:'reader-{id}'}}))"
        ));
    }
}

#[tauri::command]
pub async fn return_to_origin(window: WebviewWindow) -> Result<(), String> {
    restore_origin(window.app_handle(), window.label())
}
