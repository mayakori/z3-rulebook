//! A confirmation is scoped to a single reader and one exact catalog.
//! The webview supplies an ID and a version, never a filesystem path.
use super::*;

const CHANGED: &str = "원본이나 연결이 변경되었습니다. 삭제할 문서를 다시 확인하세요.";

#[derive(Clone)]
pub(super) struct Confirmation {
    token: String,
    id: String,
    version: String,
    snapshot: String,
    // A repeated IPC after a lost response returns only the original receipt.
    // Never delete again, even if the same bytes have since been restored.
    receipt: Option<(String, bool)>,
}

fn history_root(window: &WebviewWindow) -> Result<PathBuf, String> {
    #[cfg(all(windows, not(test)))]
    {
        let _ = window;
        crate::pipe::directory()
    }
    #[cfg(test)]
    {
        window.try_state::<PathBuf>().map(|p| p.inner().clone()).ok_or(CHANGED.into())
    }
    #[cfg(all(not(windows), not(test)))]
    {
        window.path().app_local_data_dir().map_err(|e| e.to_string())
    }
}

fn run(
    window: &WebviewWindow,
    project: String,
    root_id: String,
    id: String,
    version: String,
    token: Option<String>,
) -> Result<Value, String> {
    let ws = window.state::<Workspace>();
    let mut current = ws.current.lock().map_err(|_| LOCK_ERROR)?;
    let folder = current.as_mut().filter(|f| f.id == project).ok_or(CHANGED)?;
    let binding = ws.binding(window.label())?;
    if binding.project != project || binding.id != root_id {
        return Err(CHANGED.into());
    }
    if let Some(key) = &token {
        let previous = binding.deletion.as_ref().filter(|p| {
            &p.token == key && p.id == id && p.version == version
        }).ok_or(CHANGED)?;
        if let Some((change, closed)) = &previous.receipt {
            return Ok(json!({"id":id, "closed":closed, "changeId":change, "detail":null}));
        }
    }
    if folder.unavailable {
        return Err(CHANGED.into());
    }
    let base = history_root(window)?;
    let _scan = storage::scan_guard(&folder.root).map_err(|e| e.to_string())?;
    let _pin = folder.binding.as_ref().map(|b| b.pin()).transpose()?;
    if let Some(store) = &folder.personal {
        store.current()?;
    }
    control::data::recover_before_scan(&folder.root, &base)?;
    let fresh = Catalog::read_locked(&folder.root)?;
    if fresh.incomplete_scan || fresh.docs.iter().any(|d| d.conflict) {
        return Err("원본 읽기 오류 또는 ID 충돌이 있어 삭제를 보류했습니다.".into());
    }
    let doc = fresh.find(&id).filter(|doc| {
        doc.source_version == version && binding.shows_article(doc, &fresh)
    }).ok_or(CHANGED)?;
    let note = doc.kind == Kind::Note;
    let stamp = control::data::scan_stamp(&fresh);
    let path = storage::checked_path(&folder.root, &doc.path).map_err(|_| CHANGED)?;
    let identity = crate::sessions::identity(&path)?;
    let snapshot = crate::catalog::digest(&json!([stamp, identity, fresh.deleted]).to_string());
    // Keep close/draft registration serialized with the final publication.
    let mut readers = ws.readers.lock().map_err(|_| LOCK_ERROR)?;
    let drafts = ws.drafts.lock().map_err(|_| LOCK_ERROR)?;
    if drafts.iter().any(|label| label != window.label() &&
        readers.get(label).is_some_and(|r| r.project == project && r.may_write(doc, &fresh)))
    {
        return Err("다른 창의 편집 내용을 저장하고 열람 모드로 전환한 뒤 다시 시도하세요.".into());
    }
    let reader = readers.get_mut(window.label()).filter(|r| {
        r.project == project && r.id == root_id && r.shows_article(doc, &fresh)
    }).ok_or(CHANGED)?;
    let Some(key) = token else {
        let owners: Vec<_> = fresh.docs.iter().filter(|d| {
            if note { d.notes.contains(&id) } else { d.id == id }
        }).map(|d| json!({"id":d.id, "name":d.name})).collect();
        let token = Uuid::new_v4().to_string();
        reader.deletion = Some(Confirmation {
            token: token.clone(), id: id.clone(), version, snapshot, receipt: None,
        });
        return Ok(json!({
            "token":token, "id":id, "title":doc.name, "file":doc.file,
            "kind":if note { "note" } else { "inline" }, "owners":owners,
            "verify":false, "canDelete":true, "canUnlink":false,
        }));
    };
    let proof = reader.deletion.as_mut().filter(|p| {
        p.token == key && p.id == id && p.version == version && p.snapshot == snapshot
    }).ok_or(CHANGED)?;
    let closed = note && root_id == id;
    folder.catalog = fresh;
    folder.dirty.store(true, Ordering::Release);
    let change = control::data::delete_article(folder, &base, &root_id, &id, stamp)
        .map_err(|e| format!("세부 문서를 삭제할 수 없습니다. · {e}"))?;
    proof.receipt = Some((change.clone(), closed));
    // Once committed, a rescan failure must not turn into another write.
    folder.revision += 1;
    let detail = match Catalog::read_locked(&folder.root) {
        Ok(updated) => {
            folder.catalog = updated;
            if !closed && !folder.catalog.incomplete_scan
                && folder.catalog.find(&root_id).is_some_and(|d| d.kind == reader.kind)
            {
                folder.detail(&root_id).ok()
            } else {
                None
            }
        }
        Err(_) => {
            folder.unavailable = true;
            None
        }
    };
    if let Some(detail) = &detail {
        reader.show(detail);
    }
    Ok(json!({"id":id, "detail":detail, "closed":closed, "changeId":change}))
}

#[tauri::command]
pub async fn preview_article_delete(
    window: WebviewWindow,
    project: String,
    root_id: String,
    id: String,
    version: String,
) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        run(&window, project, root_id, id, version, None)
    }).await.map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn delete_article_note(
    window: WebviewWindow,
    project: String,
    root_id: String,
    id: String,
    version: String,
    token: String,
    action: String,
) -> Result<Value, String> {
    if action != "delete" {
        return Err(CHANGED.into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        run(&window, project, root_id, id, version, Some(token))
    }).await.map_err(|e| e.to_string())?
}
