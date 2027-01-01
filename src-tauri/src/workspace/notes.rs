//! Note names and attachment links belong to their own Markdown files.
//! The webview never chooses a path, an ID for a new note, or a YAML fragment.
use super::*;
use crate::catalog::{digest, parse};
use std::io::Write;

const CHANGED: &str = "원본이나 세부 문서 연결이 변경되었습니다. 최신 문서를 확인하세요.";
const BAD_HEADER: &str = "세부 문서의 이름 표기를 안전하게 수정할 수 없습니다.";
const TOO_LONG: &str = "문서 크기가 4 MiB를 초과합니다.";
const MAX_TITLE: usize = 120;

fn invalid_title_char(c: char) -> bool {
    c.is_control() || matches!(c, '\u{2028}' | '\u{2029}')
}

fn source(folder: &Folder, doc: &Document, version: &str) -> Result<String, String> {
    if version != doc.source_version {
        return Err(CHANGED.into());
    }
    let bytes = storage::read(&folder.root, &doc.path, storage::MAX_MD).map_err(|_| CHANGED)?;
    let raw = String::from_utf8(bytes).map_err(|_| CHANGED)?;
    if digest(&raw) != version {
        return Err(CHANGED.into());
    }
    Ok(raw)
}

// The original field may contain a quoted "#" or escaped quotes. Change
// exactly the token, preserving surrounding whitespace and the real comment.
fn name_token(s: &str) -> Option<std::ops::Range<usize>> {
    let value = ["이름", "\"이름\"", "'이름'"]
        .into_iter()
        .find_map(|key| s.trim_start().strip_prefix(key))?
        .trim_start()
        .strip_prefix(':')?
        .trim_start();
    let start = s.len() - value.len();
    let bytes = value.as_bytes();
    let quote = *bytes.first()?;
    if !matches!(quote, b'\'' | b'"') {
        let end = bytes
            .windows(2)
            .position(|pair| pair[0].is_ascii_whitespace() && pair[1] == b'#')
            .unwrap_or(bytes.len());
        return Some(start..start + value[..end].trim_end().len());
    }
    let mut at = 1;
    while at < bytes.len() {
        if (quote == b'"' && bytes[at] == b'\\')
            || (quote == b'\'' && bytes[at..].starts_with(b"''"))
        {
            at += 2;
        } else if bytes[at] == quote {
            return Some(start..start + at + 1);
        } else {
            at += 1;
        }
    }
    None
}

fn header<'a>(doc: &Document, text: &'a str) -> Result<&'a str, String> {
    let (at, _) = body::body_offset(doc, text);
    text[..at]
        .trim_end_matches(['\r', '\n'])
        .strip_suffix("---")
        .ok_or_else(|| BAD_HEADER.into())
}

fn renamed(doc: &Document, raw: &str, name: &str) -> Result<String, String> {
    let head = header(doc, raw)?;
    let yaml = |s: &str| {
        let s = s
            .trim_start_matches('\u{feff}')
            .strip_prefix("---")
            .ok_or(BAD_HEADER)?;
        serde_yaml_ng::from_str::<serde_yaml_ng::Value>(s).map_err(|_| BAD_HEADER)
    };
    let mut expected = yaml(head)?;
    expected["이름"] = name.into();
    let mut next = raw.to_owned();
    let mut offset = 0;
    for line in head.split_inclusive(['\r', '\n']) {
        if let Some(token) = name_token(line) {
            next.replace_range(
                offset + token.start..offset + token.end,
                &json!(name).to_string(),
            );
            break;
        }
        offset += line.len();
    }
    if next.len() as u64 > storage::MAX_MD {
        return Err(TOO_LONG.into());
    }
    // Reject ambiguous YAML (aliases, multi-line scalars, nested keys)
    // instead of silently changing any other field or the body.
    if yaml(header(doc, &next)?)? != expected {
        return Err(BAD_HEADER.into());
    }
    parse(&doc.path, &next)?
        .filter(|d| d.kind == Kind::Note && d.id == doc.id && d.name == name && d.body == doc.body)
        .ok_or(BAD_HEADER)?;
    Ok(next)
}

// Automatic splits must not make an existing [[title]] or [[file]] link
// ambiguous. Use the locked scan, including files added since the last read.
pub(super) fn detached_name(fresh: &Catalog, owner: &Document) -> String {
    let mut used = std::collections::HashSet::new();
    for doc in &fresh.docs {
        used.insert(doc.name.as_str());
        // Catalog paths use '/' and end in a case-insensitive .md extension.
        if let Some((stem, _)) = doc.file.rsplit_once('.') {
            used.insert(stem);
            if let Some((_, basename)) = stem.rsplit_once('/') {
                used.insert(basename);
            }
        }
    }
    let base: String = owner.name.trim().chars().take(MAX_TITLE)
        .map(|c| if invalid_title_char(c) { ' ' } else { c })
        .collect();
    let base = if base.trim().is_empty() { "문서" } else { base.trim() };
    let mut number = 1;
    loop {
        let suffix = if number == 1 { " 설명".to_owned() } else { format!(" 설명 {number}") };
        let prefix: String = base.chars().take(MAX_TITLE - suffix.chars().count()).collect();
        let title = format!("{}{suffix}", prefix.trim_end());
        if !used.contains(title.as_str()) {
            return title;
        }
        number += 1;
    }
}

fn note_header(
    owner: &Document,
    name: &str,
    order: u64,
    newline: &str,
    from_inline: bool,
) -> (PathBuf, String) {
    let id = Uuid::new_v4();
    let path = owner.path.with_file_name(format!("{id}.md"));
    let key = json!(owner.id);
    let provenance = if from_inline { "이전본문: true\n" } else { "" };
    let head = format!(
        "---\n종류: 세부문서\nID: {id}\n이름: {}\n추가대상: {key}\n탭순서: {order}\n{provenance}---\n",
        json!(name)
    );
    (path, head.replace('\n', newline))
}

fn checked_note(folder: &Folder, path: &Path, text: &str) -> Result<Document, String> {
    if text.len() as u64 > storage::MAX_MD {
        return Err(TOO_LONG.into());
    }
    parse(path, text)?
        .filter(|d| {
            d.kind == Kind::Note && !folder.catalog.docs.iter().any(|other| other.id == d.id)
        })
        .ok_or_else(|| CHANGED.into())
}

// Publish a new tab beside its unchanged owner, preserving relative links.
fn create_file(
    folder: &Folder,
    owner: &Document,
    raw: &str,
    note: &Document,
    text: &str,
) -> Result<(), String> {
    let path = storage::checked_path(&folder.root, &owner.path).map_err(|_| CHANGED)?;
    let mut pending = tempfile::NamedTempFile::new_in(path.parent().ok_or(CHANGED)?)
        .map_err(|e| e.to_string())?;
    pending
        .write_all(text.as_bytes())
        .map_err(|e| e.to_string())?;
    pending.as_file().sync_all().map_err(|e| e.to_string())?;
    let _guard =
        storage::guarded(&folder.root, &owner.path, raw.as_bytes()).map_err(|e| e.to_string())?;
    pending
        .persist_noclobber(folder.root.join(&note.path))
        .map_err(|e| e.to_string())?;
    Ok(())
}

fn add_tab(
    folder: &Folder,
    fresh: &Catalog,
    owner: &Document,
    raw: &str,
    name: &str,
) -> Result<String, String> {
    let order = fresh
        .docs
        .iter()
        .filter(|d| d.tab_owner.as_deref() == Some(&owner.id))
        .map(|d| d.tab_order)
        .max()
        .unwrap_or(0)
        .checked_add(1)
        .ok_or(CHANGED)?;
    let (path, text) = note_header(owner, name, order, body::body_offset(owner, raw).1, false);
    let new = checked_note(folder, &path, &text)?;
    if fresh.docs.iter().any(|d| d.id == new.id)
        || new.tab_owner.as_deref() != Some(&owner.id)
        || new.tab_order != order
    {
        return Err(CHANGED.into());
    }
    create_file(folder, owner, raw, &new, &text)?;
    Ok(new.id)
}

// Only existing inline text can be split. The undo pair represents the
// new physical note, independent of all other linked files.
pub(super) fn detach(
    folder: &Folder,
    owner: &Document,
    raw: &str,
    name: &str,
    body: &str,
) -> Result<(Document, String, String), String> {
    if owner.kind == Kind::Note || !owner.has_article() || digest(raw) != owner.source_version {
        return Err(CHANGED.into());
    }
    let (at, newline) = body::body_offset(owner, raw);
    let (header, original) = raw.split_at(at);
    let (path, prefix) = note_header(owner, name, 0, newline, true);
    let before = format!("{prefix}{original}");
    let after = if body == owner.body {
        before.clone()
    } else {
        format!("{prefix}{}", body.replace('\n', newline))
    };
    let note = checked_note(folder, &path, &after)?;
    if note.body != body || note.tab_owner.as_deref() != Some(&owner.id) {
        return Err(CHANGED.into());
    }
    if before.len() as u64 > storage::MAX_MD {
        return Err(TOO_LONG.into());
    }
    #[cfg(all(windows, feature = "desktop", not(test)))]
    let base = crate::pipe::directory()?;
    #[cfg(not(all(windows, feature = "desktop", not(test))))]
    let temp = tempfile::tempdir().map_err(|e| e.to_string())?;
    #[cfg(not(all(windows, feature = "desktop", not(test))))]
    let base = temp.path().to_owned();
    control::data::detach_note(folder, &base, owner, raw, header, &note, &after)
        .map_err(|e| format!("세부 문서를 분리할 수 없습니다. · {e}"))?;
    Ok((note, before, after))
}

#[derive(Serialize)]
pub struct Updated {
    id: String,
    detail: Option<Detail>,
}

fn edit(
    window: &WebviewWindow,
    project: &str,
    root_id: &str,
    id: String,
    version: &str,
    name: &str,
    create: bool,
) -> Result<Updated, String> {
    let title = name.trim();
    if title.is_empty() || title.chars().count() > MAX_TITLE || name.chars().any(invalid_title_char) {
        return Err("세부 문서 이름을 한 줄로 1~120자 입력하세요.".into());
    }
    let name = title;
    let ws = window.state::<Workspace>();
    let mut current = ws.current.lock().map_err(|_| LOCK_ERROR)?;
    let folder = current
        .as_mut()
        .filter(|f| f.id == project && !f.unavailable)
        .ok_or(CHANGED)?;
    let binding = ws.binding(window.label())?;
    if binding.project != project || binding.id != root_id || create && id != root_id {
        return Err(CHANGED.into());
    }
    let _scan = storage::scan_guard(&folder.root).map_err(|e| e.to_string())?;
    let _pin = folder.binding.as_ref().map(|b| b.pin()).transpose()?;
    if let Some(store) = &folder.personal {
        store.current()?;
    }
    #[cfg(all(windows, feature = "desktop", not(test)))]
    control::data::recover_before_scan(&folder.root, &crate::pipe::directory()?)?;
    let fresh = Catalog::read_locked(&folder.root)?;
    if fresh.incomplete_scan {
        return Err("일부 원본을 읽을 수 없습니다.".into());
    }
    let owner = fresh.find(root_id).ok_or(CHANGED)?;
    let mut readers = ws.readers.lock().map_err(|_| LOCK_ERROR)?;
    let reader = readers
        .get_mut(window.label())
        .filter(|r| r.project == project && r.id == root_id && r.kind == owner.kind)
        .ok_or(CHANGED)?;
    let doc = fresh.find(&id).ok_or(CHANGED)?;
    if !create && !reader.shows_article(doc, &fresh) {
        return Err(CHANGED.into());
    }
    let raw = source(folder, doc, version)?;
    folder.dirty.store(true, Ordering::Release);
    let saved = if create {
        add_tab(folder, &fresh, owner, &raw, name)?
    } else if doc.kind != Kind::Note {
        detach(folder, doc, &raw, name, &doc.body)?.0.id
    } else {
        if doc.name != name {
            let next = renamed(doc, &raw, name)?;
            let mut edits = ws.edits.lock().map_err(|_| LOCK_ERROR)?;
            storage::replace_with_ticket(
                &folder.root,
                &doc.path,
                raw.as_bytes(),
                next.as_bytes(),
                Uuid::new_v4(),
            )
            .map_err(|e| e.to_string())?;
            if let Some(history) = edits.get_mut(window.label()) {
                body::Edit::renamed(history, doc, &raw, &next);
            }
        }
        id
    };
    // The mutation has already succeeded. A failed rescan must not
    // cause a retry to create an additional note.
    folder.revision += 1;
    let detail = match Catalog::read_locked(&folder.root) {
        Ok(updated) => {
            folder.catalog = updated;
            if !folder.catalog.incomplete_scan
                && folder
                    .catalog
                    .find(root_id)
                    .is_some_and(|d| d.kind == reader.kind)
            {
                folder.detail(root_id).ok()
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
    Ok(Updated { id: saved, detail })
}

#[tauri::command]
pub async fn edit_article_note(
    window: WebviewWindow,
    project: String,
    root_id: String,
    id: String,
    version: String,
    name: String,
    create: bool,
) -> Result<Updated, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let updated = edit(&window, &project, &root_id, id, &version, &name, create)?;
        // No folder, reader or scan lock may be held while calling the UI.
        if let Some(detail) = &updated.detail {
            if detail.doc.kind == Kind::Note && detail.doc.id == updated.id {
                let title = format!("{} — Z3 Rulebook", detail.doc.name);
                let _ = window.set_title(&crate::dev::reader_title(window.app_handle(), &title));
            }
        }
        Ok(updated)
    })
    .await
    .map_err(|e| e.to_string())?
}
