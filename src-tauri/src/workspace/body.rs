//! Body-only edits. The caller supplies neither a path nor the YAML header.
use super::*;

const CHANGED: &str = "원본이 변경되거나 ID가 겹칩니다. 최신 문서를 확인하세요.";

fn replace_body(doc: &Document, raw: &str, body: &str) -> Result<String, String> {
    // parse() counts normalized lines. Walk the original bytes to retain the
    // exact frontmatter including BOM, comments and mixed line endings.
    let mut start = 0;
    let mut newline = "\n";
    for _ in 1..doc.body_start {
        let Some(at) = raw[start..].find(['\r', '\n']) else {
            start = raw.len();
            break;
        };
        start += at;
        newline = if raw[start..].starts_with("\r\n") {
            "\r\n"
        } else if raw[start..].starts_with('\r') {
            "\r"
        } else {
            "\n"
        };
        start += newline.len();
    }
    let mut next = raw[..start].to_owned();
    if !next.ends_with(['\n', '\r']) && !body.is_empty() {
        next.push_str(newline);
    }
    next.push_str(&body.replace('\n', newline));
    if next.len() as u64 > storage::MAX_MD {
        return Err("문서 크기가 4 MiB를 초과합니다.".into());
    }
    let parsed = crate::catalog::parse(&doc.path, &next)?.ok_or(CHANGED)?;
    if parsed.hash != doc.hash
        || parsed.id != doc.id
        || parsed.kind != doc.kind
        || parsed.body != body
    {
        return Err(CHANGED.into());
    }
    Ok(next)
}

impl Workspace {
    pub(super) fn save_body(
        &self,
        label: &str,
        project: &str,
        id: &str,
        version: &str,
        body: &str,
    ) -> Result<Detail, String> {
        if body.len() as u64 > storage::MAX_MD || body.contains(['\r', '\0']) {
            return Err("본문 크기나 문자 형식을 확인하세요.".into());
        }
        let mut state = self.current.lock().map_err(|_| LOCK_ERROR)?;
        let folder = state
            .as_mut()
            .filter(|f| f.id == project && !f.unavailable)
            .ok_or(CHANGED)?;
        let reader = self.binding(label)?;
        if reader.project != project || reader.id != id {
            return Err(CHANGED.into());
        }
        let _guard = storage::scan_guard(&folder.root).map_err(|e| e.to_string())?;
        let _pin = folder.binding.as_ref().map(|b| b.pin()).transpose()?;
        if let Some(store) = &folder.personal {
            store.current()?;
        }
        #[cfg(all(windows, feature = "desktop", not(test)))]
        control::data::recover_before_scan(&folder.root, &crate::pipe::directory()?)?;

        // A file or a duplicate ID may arrive before the watcher notifies us.
        let fresh = Catalog::read_locked(&folder.root)?;
        let doc = fresh.find(id).ok_or(CHANGED)?;
        if fresh.incomplete_scan
            || doc.kind != reader.kind
            || navigation::content_version(doc) != version
        {
            return Err(CHANGED.into());
        }
        let bytes = storage::read(&folder.root, &doc.path, storage::MAX_MD).map_err(|_| CHANGED)?;
        let raw = std::str::from_utf8(&bytes).map_err(|_| CHANGED)?;
        let actual = crate::catalog::parse(&doc.path, raw)?.ok_or(CHANGED)?;
        if navigation::content_version(&actual) != version {
            return Err(CHANGED.into());
        }
        let next = replace_body(doc, raw, body)?;
        folder.dirty.store(true, Ordering::Release);
        if doc.body != body {
            storage::replace_with_ticket(
                &folder.root,
                &doc.path,
                &bytes,
                next.as_bytes(),
                Uuid::new_v4(),
            )
            .map_err(|e| e.to_string())?;
        }
        folder.catalog = Catalog::read_locked(&folder.root)?;
        folder.revision += 1;
        let result = folder.detail(id)?;
        if result.body != body || result.doc.hash != doc.hash {
            return Err(CHANGED.into());
        }
        Ok(result)
    }
}

#[tauri::command]
pub async fn save_article_body(
    window: WebviewWindow,
    project: String,
    id: String,
    version: String,
    body: String,
) -> Result<Detail, String> {
    tauri::async_runtime::spawn_blocking(move || {
        window
            .state::<Workspace>()
            .save_body(window.label(), &project, &id, &version, &body)
    })
    .await
    .map_err(|e| e.to_string())?
}
