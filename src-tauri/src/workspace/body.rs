//! Body-only edits. The caller supplies neither a path nor the YAML header.
use super::*;

const CHANGED: &str = "원본이 변경되거나 ID가 겹칩니다. 최신 문서를 확인하세요.";

pub(super) fn body_offset<'a>(doc: &Document, raw: &'a str) -> (usize, &'a str) {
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
    (start, newline)
}

fn replace_body(doc: &Document, raw: &str, body: &str) -> Result<String, String> {
    let (start, newline) = body_offset(doc, raw);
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
    file_id: String,
    detached_from: Option<(String, String)>,
    header_hash: String,
    offset: usize,
    pieces: [Vec<u8>; 2],
    hashes: [String; 2],
    undone: bool,
}
enum BodyChange<'a> {
    Save { version: &'a str, body: &'a str },
    Travel { ticket: Uuid, redo: bool },
}

impl Edit {
    // Include the closing delimiter's optional line ending in the diff. The
    // first body save can insert that newline into a formerly empty note.
    fn parts<'a>(doc: &Document, raw: &'a str) -> (&'a str, &'a str) {
        let (start, _) = body_offset(doc, raw);
        raw.split_at(raw[..start].trim_end_matches(['\r', '\n']).len())
    }

    fn new(doc: &Document, before: &str, after: &str) -> Self {
        let (header, before) = Self::parts(doc, before);
        let (_, after) = Self::parts(doc, after);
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
            file_id: doc.id.clone(),
            detached_from: None,
            header_hash: crate::catalog::digest(header),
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
    // F2 in this window may update only tickets bound to the exact previous
    // physical header. A rename elsewhere must still invalidate our tickets.
    pub(super) fn renamed(
        edits: &mut std::collections::VecDeque<Self>,
        doc: &Document,
        before: &str,
        after: &str,
    ) {
        let old = crate::catalog::digest(Self::parts(doc, before).0);
        let new = crate::catalog::digest(Self::parts(doc, after).0);
        for edit in edits {
            if edit.file_id == doc.id && edit.header_hash == old {
                edit.header_hash.clone_from(&new);
            }
        }
    }

    fn replay(&self, doc: &Document, text: &str, redo: bool) -> Result<String, String> {
        let i = usize::from(redo);
        let (header, body) = Self::parts(doc, text);
        if self.undone != redo
            || self.file_id != doc.id
            || crate::catalog::digest(header) != self.header_hash
            || crate::catalog::digest(body) != self.hashes[1 - i]
        {
            return Err(CHANGED.into());
        }
        let at = header.len() + self.offset;
        let mut bytes = text.as_bytes().to_vec();
        bytes.splice(
            at..at + self.pieces[1 - i].len(),
            self.pieces[i].iter().copied(),
        );
        if bytes.len() as u64 > storage::MAX_MD {
            return Err("문서 크기가 4 MiB를 초과합니다.".into());
        }
        String::from_utf8(bytes).map_err(|_| CHANGED.into())
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Applied {
    pub(super) ticket: String,
    id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    migrated_id: Option<String>,
    content_version: Option<String>,
    expected_version: String,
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
            // Close protection belongs to the live window, even if its folder
            // disappears or is replaced. Only publish_body grants write access.
            // Keep this lock until registration so forget cannot leave a stale guard.
            let readers = self.readers.lock().map_err(|_| LOCK_ERROR)?;
            if !readers.contains_key(label) {
                return Err("등록되지 않은 상세 창입니다.".into());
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

    // A reader can arm while main flushes settings. If it blocks the second
    // close request, release the inert main UI and require a fresh flush
    // on retry. A cancelled prompt then leaves the workspace usable.
    pub(crate) fn guard_close(&self, target: &str) -> Option<(String, bool)> {
        let main = target == "main";
        let label = self.draft_owner((!main).then_some(target))?;
        let resume_main = main && !self.flush_before_close.swap(true, Ordering::AcqRel);
        Some((label, resume_main))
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
        self.publish_body(label, project, id, BodyChange::Save { version, body })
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
            .file_id
            .clone();
        self.publish_body(label, project, &id, BodyChange::Travel { ticket: token, redo })
    }

    fn publish_body(
        &self,
        label: &str,
        project: &str,
        id: &str,
        change: BodyChange<'_>,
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
        if fresh.incomplete_scan {
            return Err(format!("일부 원본을 읽을 수 없습니다. · {id}"));
        }
        let doc = fresh.find(id).ok_or_else(|| {
            if let Some(conflict) = fresh.docs.iter().find(|d| d.id == id) {
                format!("ID 충돌 · {}", conflict.file)
            } else {
                format!("문서 삭제됨 · {id}")
            }
        })?;
        if !reader.may_write(doc, &fresh) {
            return Err(format!("문서의 종류나 연결이 변경되었습니다. · {}", doc.file));
        }
        let bytes = storage::read(&folder.root, &doc.path, storage::MAX_MD).map_err(|_| CHANGED)?;
        let raw = std::str::from_utf8(&bytes).map_err(|_| CHANGED)?;
        if crate::catalog::digest(raw) != doc.source_version {
            return Err(CHANGED.into());
        }
        let (ticket, file_id, next) = {
            let readers = self.readers.lock().map_err(|_| LOCK_ERROR)?;
            if !readers.contains_key(label) {
                return Err(CHANGED.into());
            }
            let mut edits = self.edits.lock().map_err(|_| LOCK_ERROR)?;
            let list = edits.entry(label.to_owned()).or_default();
            let replace = |next: &str| {
                storage::replace_with_ticket(
                    &folder.root, &doc.path, &bytes, next.as_bytes(), Uuid::new_v4(),
                ).map_err(|e| e.to_string())
            };
            match change {
                BodyChange::Save { version, body } => {
                    if doc.source_version != version {
                        return Err(format!("원본 변경 · {}", doc.file));
                    }
                    folder.dirty.store(true, Ordering::Release);
                    let (file_id, edit, next) = if doc.kind == Kind::Note {
                        let next = replace_body(doc, raw, body)?;
                        replace(&next)?;
                        (doc.id.clone(), Edit::new(doc, raw, &next), next)
                    } else {
                        // Migrate only on a user write. The verified header stays
                        // byte-identical, and undo restores the original body
                        // inside the new note without undoing its identity.
                        let title = notes::detached_name(&fresh, doc);
                        let (note, before, next) = notes::detach(folder, doc, raw, &title, body)?;
                        let mut edit = Edit::new(&note, &before, &next);
                        let header = &raw[..body_offset(doc, raw).0];
                        edit.detached_from = Some((doc.id.clone(), crate::catalog::digest(header)));
                        (note.id, edit, next)
                    };
                    let ticket = edit.ticket;
                    list.retain(|item| !item.undone);
                    list.push_back(edit);
                    if list.len() > 256 { list.pop_front(); }
                    (ticket, file_id, next)
                }
                BodyChange::Travel { ticket, redo } => {
                    if doc.kind != Kind::Note { return Err(CHANGED.into()); }
                    let edit = list.iter_mut().find(|e| e.ticket == ticket).ok_or(CHANGED)?;
                    if let Some((owner, version)) = &edit.detached_from {
                        if !fresh.find(owner).is_some_and(|host| {
                            host.source_version == *version && host.notes.contains(&doc.id)
                        }) {
                            return Err(CHANGED.into());
                        }
                    }
                    let next = edit.replay(doc, raw, redo)?;
                    folder.dirty.store(true, Ordering::Release);
                    replace(&next)?;
                    edit.undone = !edit.undone;
                    (ticket, doc.id.clone(), next)
                }
            }
        };
        // A later read error must never turn a completed write into a failed
        // save or trigger publication of the same bytes a second time.
        folder.revision += 1;
        let expected_version = crate::catalog::digest(&next);
        let mut content_version = None;
        let detail = match Catalog::read_locked(&folder.root) {
            Ok(updated) => {
                if !updated.incomplete_scan {
                    content_version = updated.find(&file_id)
                        .filter(|saved| saved.kind == Kind::Note && saved.source_version == expected_version)
                        .map(navigation::content_version);
                }
                folder.catalog = updated;
                if content_version.is_some()
                    && folder.catalog.find(&reader.id).is_some_and(|d| d.kind == reader.kind)
                {
                    folder.detail(&reader.id).ok()
                } else {
                    None
                }
            }
            Err(_) => {
                folder.unavailable = true;
                None
            }
        };
        // A save or undo can change the active image set without a later
        // read_article poll. Bind the same checked snapshot as the response.
        let migrated_id = (id != file_id).then_some(file_id);
        if let Ok(mut readers) = self.readers.lock() {
            if let Some(live) = readers.get_mut(label) {
                // A pending save may finish while this reader is already
                // elsewhere. Bind the verified new file to its visited owner.
                if let Some(key) = &migrated_id {
                    if let Some((kind, tabs)) = live.opened.get_mut(id) {
                        if content_version.is_some() && folder.catalog.find(id).is_some_and(|host| {
                            host.kind == *kind && host.notes.contains(key)
                        }) && !tabs.contains(key) {
                            tabs.push(key.clone());
                        }
                    }
                }
                if let Some(detail) = &detail {
                    live.show(detail);
                }
            }
        }
        Ok(Applied {
            ticket: ticket.to_string(),
            id: id.to_owned(),
            migrated_id,
            content_version,
            expected_version,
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
pub fn set_article_editing(
    window: WebviewWindow,
    editing: bool,
    reset: Option<bool>,
) -> Result<(), String> {
    let workspace = window.state::<Workspace>();
    if !editing && reset == Some(true) {
        return workspace.reset_editor(window.label());
    }
    workspace.set_editing(window.label(), editing)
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
