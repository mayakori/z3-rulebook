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

// Keep reversible byte ranges only in the native process. A window can replay
// its own edit after following a link, without sending paths or arbitrary
// replacement text for a document it is no longer displaying.
pub(super) struct Edit {
    ticket: Uuid,
    id: String,
    offset: usize,
    pieces: [Vec<u8>; 2],
    hashes: [String; 2],
    undone: bool,
}
impl Edit {
    fn new(id: &str, before: &str, after: &str) -> Self {
        let (a, b) = (before.as_bytes(), after.as_bytes());
        let offset = a.iter().zip(b).take_while(|(x, y)| x == y).count();
        let tail = a[offset..]
            .iter()
            .rev()
            .zip(b[offset..].iter().rev())
            .take_while(|(x, y)| x == y)
            .count();
        Self {
            ticket: Uuid::new_v4(),
            id: id.to_owned(),
            offset,
            pieces: [
                a[offset..a.len() - tail].to_vec(),
                b[offset..b.len() - tail].to_vec(),
            ],
            hashes: [
                crate::catalog::digest(before),
                crate::catalog::digest(after),
            ],
            undone: false,
        }
    }
    fn replay(&self, text: &str, redo: bool) -> Result<String, String> {
        let i = usize::from(redo);
        if self.undone != redo || crate::catalog::digest(text) != self.hashes[1 - i] {
            return Err(CHANGED.into());
        }
        let mut bytes = text.as_bytes().to_vec();
        bytes.splice(
            self.offset..self.offset + self.pieces[1 - i].len(),
            self.pieces[i].iter().copied(),
        );
        String::from_utf8(bytes).map_err(|_| CHANGED.into())
    }
}

#[derive(Serialize)]
pub struct Applied {
    pub(super) ticket: String,
    pub(super) detail: Option<Detail>,
}

impl Workspace {
    pub(super) fn release_edit(&self, label: &str, ticket: &str) -> Result<(), String> {
        let ticket = Uuid::parse_str(ticket).map_err(|_| CHANGED)?;
        if let Some(edits) = self.edits.lock().map_err(|_| LOCK_ERROR)?.get_mut(label) {
            edits.retain(|edit| edit.ticket != ticket);
        }
        Ok(())
    }

    pub(super) fn set_editing(&self, label: &str, editing: bool) -> Result<(), String> {
        if editing {
            let current = self.current.lock().map_err(|_| LOCK_ERROR)?;
            let readers = self.readers.lock().map_err(|_| LOCK_ERROR)?;
            let reader = readers.get(label).ok_or(CHANGED)?;
            if !current
                .as_ref()
                .is_some_and(|f| f.id == reader.project && !f.unavailable)
            {
                return Err(CHANGED.into());
            }
            self.drafts
                .lock()
                .map_err(|_| LOCK_ERROR)?
                .insert(label.to_owned());
        } else {
            self.drafts.lock().map_err(|_| LOCK_ERROR)?.remove(label);
        }
        Ok(())
    }

    pub(crate) fn draft_owner(&self, label: Option<&str>) -> Option<String> {
        self.drafts
            .lock()
            .ok()?
            .iter()
            .find(|key| label.is_none_or(|id| id == *key))
            .cloned()
    }

    pub(super) fn save_body(
        &self,
        label: &str,
        project: &str,
        id: &str,
        version: &str,
        body: &str,
    ) -> Result<Applied, String> {
        if body.len() as u64 > storage::MAX_MD || body.contains(['\r', '\0']) {
            return Err("본문 크기나 문자 형식을 확인하세요.".into());
        }
        self.publish_body(
            label,
            project,
            id,
            |doc, raw, reader| {
                if reader.id != id
                    || reader.kind != doc.kind
                    || navigation::content_version(doc) != version
                {
                    return Err(CHANGED.into());
                }
                let next = replace_body(doc, raw, body)?;
                let edit = Edit::new(id, raw, &next);
                Ok((next, Some(edit)))
            },
            None,
        )
    }

    pub(super) fn travel_body(
        &self,
        label: &str,
        project: &str,
        ticket: &str,
        redo: bool,
    ) -> Result<Applied, String> {
        let token = Uuid::parse_str(ticket).map_err(|_| CHANGED)?;
        let id = self
            .edits
            .lock()
            .map_err(|_| LOCK_ERROR)?
            .get(label)
            .and_then(|list| list.iter().find(|edit| edit.ticket == token))
            .ok_or(CHANGED)?
            .id
            .clone();
        self.publish_body(
            label,
            project,
            &id,
            |_, raw, _| {
                let edits = self.edits.lock().map_err(|_| LOCK_ERROR)?;
                let edit = edits
                    .get(label)
                    .and_then(|list| list.iter().find(|e| e.ticket == token))
                    .ok_or(CHANGED)?;
                Ok((edit.replay(raw, redo)?, None))
            },
            Some(token),
        )
    }

    fn publish_body(
        &self,
        label: &str,
        project: &str,
        id: &str,
        prepare: impl FnOnce(&Document, &str, &Reader) -> Result<(String, Option<Edit>), String>,
        replay: Option<Uuid>,
    ) -> Result<Applied, String> {
        let mut state = self.current.lock().map_err(|_| LOCK_ERROR)?;
        let folder = state
            .as_mut()
            .filter(|f| f.id == project && !f.unavailable)
            .ok_or(CHANGED)?;
        let reader = self.binding(label)?;
        if reader.project != project {
            return Err(CHANGED.into());
        }
        let _guard = storage::scan_guard(&folder.root).map_err(|e| e.to_string())?;
        let _pin = folder.binding.as_ref().map(|b| b.pin()).transpose()?;
        if let Some(store) = &folder.personal {
            store.current()?;
        }
        #[cfg(all(windows, feature = "desktop", not(test)))]
        control::data::recover_before_scan(&folder.root, &crate::pipe::directory()?)?;
        let fresh = Catalog::read_locked(&folder.root)?;
        let doc = fresh.find(id).ok_or(CHANGED)?;
        if fresh.incomplete_scan {
            return Err(CHANGED.into());
        }
        let bytes = storage::read(&folder.root, &doc.path, storage::MAX_MD).map_err(|_| CHANGED)?;
        let raw = std::str::from_utf8(&bytes).map_err(|_| CHANGED)?;
        let actual = crate::catalog::parse(&doc.path, raw)?.ok_or(CHANGED)?;
        if navigation::content_version(&actual) != navigation::content_version(doc) {
            return Err(CHANGED.into());
        }
        let (next, new_edit) = prepare(doc, raw, &reader)?;
        let ticket = {
            // Keep reader binding and edit log live until the guarded publication completes.
            let readers = self.readers.lock().map_err(|_| LOCK_ERROR)?;
            if !readers.contains_key(label) {
                return Err(CHANGED.into());
            }
            let mut edits = self.edits.lock().map_err(|_| LOCK_ERROR)?;
            let list = edits.entry(label.to_owned()).or_default();
            let prior = if let Some(token) = replay {
                Some(list.iter_mut().find(|e| e.ticket == token).ok_or(CHANGED)?)
            } else {
                None
            };
            folder.dirty.store(true, Ordering::Release);
            storage::replace_with_ticket(
                &folder.root,
                &doc.path,
                &bytes,
                next.as_bytes(),
                Uuid::new_v4(),
            )
            .map_err(|e| e.to_string())?;
            if let Some(edit) = prior {
                edit.undone = !edit.undone;
                edit.ticket
            } else {
                let edit = new_edit.expect("prepared edit");
                let ticket = edit.ticket;
                list.retain(|item| !item.undone);
                list.push_back(edit);
                if list.len() > 256 {
                    list.pop_front();
                }
                ticket
            }
        };
        // A later read error must never turn a completed write into a failed
        // save or trigger publication of the same bytes a second time.
        folder.revision += 1;
        let detail = match Catalog::read_locked(&folder.root) {
            Ok(updated) => {
                folder.catalog = updated;
                folder.detail(&reader.id).ok()
            }
            Err(_) => {
                folder.unavailable = true;
                None
            }
        };
        Ok(Applied {
            ticket: ticket.to_string(),
            detail,
        })
    }
}

#[tauri::command]
pub fn release_article_edit(window: WebviewWindow, ticket: String) -> Result<(), String> {
    window
        .state::<Workspace>()
        .release_edit(window.label(), &ticket)
}

#[tauri::command]
pub async fn set_article_editing(window: WebviewWindow, editing: bool) -> Result<(), String> {
    window
        .state::<Workspace>()
        .set_editing(window.label(), editing)
}

#[tauri::command]
pub async fn travel_article_body(
    window: WebviewWindow,
    project: String,
    ticket: String,
    redo: bool,
) -> Result<Applied, String> {
    tauri::async_runtime::spawn_blocking(move || {
        window
            .state::<Workspace>()
            .travel_body(window.label(), &project, &ticket, redo)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn save_article_body(
    window: WebviewWindow,
    project: String,
    id: String,
    version: String,
    body: String,
) -> Result<Applied, String> {
    tauri::async_runtime::spawn_blocking(move || {
        window
            .state::<Workspace>()
            .save_body(window.label(), &project, &id, &version, &body)
    })
    .await
    .map_err(|e| e.to_string())?
}
