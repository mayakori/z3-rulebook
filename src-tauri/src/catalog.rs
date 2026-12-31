use crate::{
    report::Report,
    storage::{self, MAX_MD, MAX_REPORT},
};
use serde::Serialize;
use serde_yaml_ng::Value;
use sha2::{Digest, Sha256};
use std::{
    collections::{BTreeMap, BTreeSet},
    io,
    path::{Path, PathBuf},
};
use uuid::Uuid;
use walkdir::WalkDir;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
    Node,
    Definition,
    Relation,
    Note,
}

#[derive(Clone, Debug, Serialize)]
pub struct Document {
    pub id: String,
    pub kind: Kind,
    pub name: String,
    pub file: String,
    pub category: String,
    pub value: String,
    pub label: String,
    pub text: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub intro: Option<NodeIntro>,
    pub nodes: Vec<String>,
    pub notes: Vec<String>,
    // A note can belong to a tab without rewriting its owner's verified YAML.
    #[serde(skip)]
    pub primary_owner: Option<String>,
    #[serde(skip)]
    pub extra_owner: Option<String>,
    #[serde(skip)]
    pub tab_order: u64,
    #[serde(rename = "primaryNoteId", skip_serializing_if = "Option::is_none")]
    pub primary_note: Option<String>,
    #[serde(skip)]
    pub(crate) ambiguous_primary: bool,
    pub conflict: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    created: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    modified: Option<u64>,
    #[serde(skip)]
    pub body: String,
    #[serde(skip)]
    pub body_start: usize,
    #[serde(skip)]
    pub path: PathBuf,
    #[serde(skip)]
    pub hash: String,
    // Verification hashes the normalized YAML. Editing must also detect
    // changes to the BOM, delimiters, line endings and Markdown itself.
    #[serde(skip)]
    pub source_version: String,
}
#[derive(Clone, Debug, Serialize)]
pub struct NodeIntro {
    pub definition: String,
    pub description: String,
    pub excerpt: String,
    #[serde(rename = "hasBody")]
    pub has_body: bool,
}
impl Document {
    pub fn claim(&self) -> bool {
        matches!(self.kind, Kind::Definition | Kind::Relation)
    }
}

#[derive(Debug, Serialize, Clone)]
pub struct Catalog {
    #[serde(skip)]
    pub needs_retry: bool,
    #[serde(rename = "incompleteScan")]
    pub incomplete_scan: bool,
    pub folder: String,
    pub docs: Vec<Document>,
    pub warnings: Vec<String>,
    pub report: Report,
}

fn string(y: &Value, k: &str) -> Result<String, String> {
    match y.get(k) {
        None | Some(Value::Null) => Ok(String::new()),
        Some(Value::String(s)) => Ok(s.clone()),
        Some(Value::Number(n)) if k == "표시값" => Ok(n.to_string()),
        _ => Err(format!("‘{k}’에는 문자열이 필요합니다.")),
    }
}

fn ids(y: &Value, k: &str) -> Result<Vec<String>, String> {
    let Some(list) = y.get(k) else {
        return Ok(vec![]);
    };
    let mut seen = BTreeSet::new();
    list.as_sequence()
        .ok_or_else(|| format!("‘{k}’에는 ID 목록이 필요합니다."))?
        .iter()
        .map(|v| {
            let id = v
                .as_str()
                .filter(|s| !s.trim().is_empty())
                .ok_or_else(|| format!("‘{k}’에 올바른 ID가 필요합니다."))?;
            if !seen.insert(id) {
                return Err(format!("‘{k}’에 중복 ID가 있습니다."));
            }
            Ok(id.to_owned())
        })
        .collect()
}

pub fn digest(s: &str) -> String {
    format!("{:x}", Sha256::digest(s.as_bytes()))
}

pub(crate) fn parse(path: &Path, raw: &str) -> Result<Option<Document>, String> {
    let normalized = raw
        .trim_start_matches('\u{feff}')
        .replace("\r\n", "\n")
        .replace('\r', "\n");
    let Some(rest) = normalized.strip_prefix("---\n") else {
        return Ok(None);
    };
    let mut len = 0;
    let mut lines = rest.split_inclusive('\n');
    loop {
        let Some(line) = lines.next() else {
            if rest.lines().any(|l| l.trim_start().starts_with("종류:")) {
                return Err("프론트매터를 닫는 --- 가 없습니다.".into());
            }
            return Ok(None);
        };
        if line.trim_end_matches('\n') == "---" {
            break;
        }
        len += line.len();
    }
    let header = rest[..len].strip_suffix('\n').unwrap_or(&rest[..len]);
    let body = rest[len + 3..]
        .strip_prefix('\n')
        .unwrap_or(&rest[len + 3..])
        .to_owned();
    let y: Value = match serde_yaml_ng::from_str(header) {
        Ok(value) => value,
        Err(_) if !header.contains("종류") => return Ok(None),
        Err(e) => return Err(format!("YAML 오류 · {e}")),
    };
    let Some(category) = y.get("종류").and_then(Value::as_str) else {
        return Ok(None);
    };
    let kind = match category.replace(' ', "").as_str() {
        "노드" => Kind::Node,
        "정의명제" => Kind::Definition,
        "관계명제" => Kind::Relation,
        "세부문서" | "추가세부문서" | "세부설명" => Kind::Note,
        _ => return Ok(None),
    };
    let id = string(&y, "ID")?;
    let name = string(&y, "이름")?;
    if name.trim().is_empty() {
        return Err("이름이 없습니다.".into());
    }
    let (primary_owner, extra_owner, tab_order) = if kind == Kind::Note {
        let owner = |key: &str| match y.get(key) {
            None | Some(Value::Null) => Ok(None),
            Some(Value::String(s)) if !s.trim().is_empty() && *s != id => Ok(Some(s.clone())),
            _ => Err(format!("잘못된 세부 문서 연결 · {key}")),
        };
        let primary = owner("기본대상")?;
        let extra = owner("추가대상")?;
        if primary.is_some() && extra.is_some() {
            return Err("기본대상과 추가대상을 동시에 지정할 수 없습니다.".into());
        }
        let order = if extra.is_some() {
            y.get("탭순서").map(|n| n.as_u64().ok_or("탭순서에는 정수가 필요합니다."))
                .transpose()?.unwrap_or_default()
        } else { 0 };
        (primary, extra, order)
    } else { (None, None, 0) };
    let mut nodes = vec![];
    let mut notes = vec![];
    let mut text = String::new();
    if matches!(kind, Kind::Definition | Kind::Relation) {
        text = string(&y, "명제")?;
        if text.trim().is_empty() {
            return Err("명제 원문이 없습니다.".into());
        }
        nodes = ids(&y, "연결노드")?;
        notes = ids(&y, "추가문서")?;
        if kind == Kind::Definition {
            let owner = string(&y, "소유노드")?;
            if !owner.trim().is_empty() {
                if !nodes.is_empty() && nodes != [owner.as_str()] {
                    return Err("소유노드와 연결노드가 다릅니다.".into());
                }
                nodes = vec![owner];
            }
            if nodes.len() != 1 {
                return Err("정의 명제에는 소유 노드 한 개가 필요합니다.".into());
            }
        } else if nodes.len() < 2 {
            return Err("관계 명제에는 서로 다른 노드가 두 개 이상 필요합니다.".into());
        }
    }
    let intro = if kind == Kind::Node {
        notes = ids(&y, "추가문서")?;
        Some(NodeIntro {
            definition: string(&y, "정의")?,
            description: string(&y, "설명")?,
            excerpt: crate::markdown::excerpt(&body),
            has_body: !body.trim().is_empty(),
        })
    } else {
        None
    };
    let file = path.to_string_lossy().replace('\\', "/");
    Ok(Some(Document {
        id,
        kind,
        name,
        file,
        category: string(&y, "분류")?,
        value: string(&y, "표시값")?,
        label: string(&y, "라벨")?,
        text,
        intro,
        nodes,
        notes,
        primary_owner,
        extra_owner,
        tab_order,
        primary_note: None,
        ambiguous_primary: false,
        conflict: false,
        created: None,
        modified: None,
        path: path.to_owned(),
        body_start: rest[..len].lines().count() + 3,
        body,
        hash: digest(header),
        source_version: digest(raw),
    }))
}

// Preserve the input verbatim apart from the single ID line, including BOM,
// existing line endings, comments and Markdown after the closing delimiter.
fn with_id(raw: &str, id: &str) -> Result<String, String> {
    let start = raw.trim_start_matches('\u{feff}');
    let nl = if start.starts_with("---\r\n") {
        "\r\n"
    } else if start.starts_with("---\r") {
        "\r"
    } else {
        "\n"
    };
    let insert = raw.len() - start.len() + 3 + nl.len();
    let mut at = insert;
    for line in raw[insert..].split_inclusive(['\r', '\n']) {
        let content = line.trim_end_matches(['\r', '\n']);
        if content == "---" {
            break;
        }
        if let Some(tail) = content.strip_prefix("ID:") {
            let (token, comment) = tail.split_once('#').unwrap_or((tail, ""));
            if !matches!(
                token.trim(),
                "" | "null" | "Null" | "NULL" | "~" | "''" | "\"\""
            ) {
                return Err("ID 표기를 직접 확인해 주세요.".into());
            }
            let after = if comment.is_empty() {
                String::new()
            } else {
                format!(" #{comment}")
            };
            return Ok(format!(
                "{}ID: {id}{after}{}",
                &raw[..at],
                &raw[at + content.len()..]
            ));
        }
        at += line.len()
    }
    Ok(format!("{}ID: {id}{nl}{}", &raw[..insert], &raw[insert..]))
}

fn load(root: &Path, path: &Path) -> Result<Option<Document>, String> {
    let data = storage::read(root, path, MAX_MD).map_err(|e| e.to_string())?;
    let raw = std::str::from_utf8(&data).map_err(|_| "UTF-8 문서가 아닙니다.")?;
    let Some(doc) = parse(path, raw)? else {
        return Ok(None);
    };
    if !doc.id.trim().is_empty() {
        return Ok(Some(doc));
    }
    let id = Uuid::new_v4().to_string();
    let updated = with_id(raw, &id)?;
    let after = parse(path, &updated)?
        .filter(|d| d.id == id && d.body == doc.body)
        .ok_or("ID를 안전하게 추가할 수 없습니다.")?;
    storage::register(root, path, &data, updated.as_bytes())
        .map_err(|e| format!("ID 등록 실패 · {e}"))?;
    Ok(Some(after))
}

pub(crate) fn report_bytes(root: &Path) -> Result<Option<Vec<u8>>, String> {
    match storage::read(root, Path::new(".gamerules/verification.json"), MAX_REPORT) {
        Ok(v) => Ok(Some(v)),
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(format!("검증 결과를 읽을 수 없습니다. {e}")),
    }
}

fn ordered_load<T: Send>(paths: &[PathBuf], read: impl Fn(&Path) -> T + Sync) -> Vec<T> {
    // Overlap independent file flushes without changing the sorted catalog,
    // bypassing the folder guard, or spawning a thread per document.
    let batch = |slice: &[PathBuf]| slice.iter().map(|p| read(p)).collect::<Vec<_>>();
    if paths.len() < 32 {
        return batch(paths);
    }
    std::thread::scope(|scope| {
        let workers: Vec<_> = paths
            .chunks(paths.len().div_ceil(4))
            .map(|slice| scope.spawn(move || batch(slice)))
            .collect();
        workers
            .into_iter()
            .flat_map(|worker| worker.join().expect("catalog worker"))
            .collect()
    })
}

#[test]
fn batch_registration_bounds_workers_and_preserves_order() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path().canonicalize().unwrap();
    let mut paths = Vec::new();
    for index in 0..128 {
        let path = PathBuf::from(format!("item-{index:03}.md"));
        std::fs::write(
            root.join(&path),
            format!("---\n종류: 노드\n이름: 장치{index}\n---\n본문"),
        )
        .unwrap();
        paths.push(path);
    }
    let loaded = ordered_load(&paths, |p| {
        (
            std::thread::current().id(),
            load(&root, p).unwrap().unwrap(),
        )
    });
    let workers: std::collections::HashSet<_> = loaded.iter().map(|(id, _)| id).collect();
    assert!(
        (2..=4).contains(&workers.len()),
        "large batches must not queue all flushes on one thread"
    );
    let scan = Catalog::read(&root).unwrap();
    assert_eq!(scan.docs.len(), 128);
    assert!(scan.warnings.is_empty());
    for (i, (doc, (_, first))) in scan.docs.iter().zip(loaded).enumerate() {
        assert_eq!(doc.name, format!("장치{i}"));
        assert_eq!(doc.id, first.id);
        assert!(doc.body.contains("본문"));
    }
    assert_eq!(std::fs::read_dir(root).unwrap().count(), 128);
}

impl Catalog {
    pub fn find(&self, id: &str) -> Option<&Document> {
        self.docs.iter().find(|d| d.id == id && !d.conflict)
    }

    // Keep physical sources intact for the CLI and optimistic concurrency.
    // Only the reader projects the primary note onto the owner's first tab.
    pub(crate) fn primary(&self, id: &str) -> Result<Option<&Document>, String> {
        let d = self.find(id).ok_or_else(|| format!("원본을 찾을 수 없습니다. · {id}"))?;
        if d.ambiguous_primary {
            return Err(format!("기본 설명이 중복됩니다. 원본과 연결 문서를 확인하세요. · {}", d.file));
        }
        d.primary_note.as_deref().map(|key| {
            self.find(key).ok_or_else(|| format!("기본 설명 연결을 확인하세요. · {key}"))
        }).transpose()
    }

    pub fn read(root: &Path) -> Result<Self, String> {
        Self::read_checked(root, || Ok(()))
    }

    pub fn read_checked<G>(
        root: &Path,
        pin: impl FnOnce() -> Result<G, String>,
    ) -> Result<Self, String> {
        if storage::personal_path(root)
            || root
                .file_name()
                .is_some_and(|name| name.eq_ignore_ascii_case(".gamerules"))
        {
            return Err("개인 설정 경로는 데이터 폴더로 열 수 없습니다.".into());
        }
        // A scan may insert missing IDs. No reader can see another app's
        // temporary rename. Never keep this guard in a Folder or a window.
        let _guard = storage::scan_guard(root).map_err(|e| format!("문서 등록 대기 실패 · {e}"))?;
        let _pin = pin()?;
        #[cfg(all(windows,feature="desktop",not(test)))]
        if let Ok(local)=crate::pipe::directory(){
            crate::workspace::control::data::recover_before_scan(root,&local)?;
        }
        Self::read_locked(root)
    }

    // Called only inside the same scan guard by the data transaction.
    pub(crate) fn read_locked(root: &Path) -> Result<Self, String> {
        Self::read_stable(root, report_bytes)
    }

    fn read_stable(
        root: &Path,
        mut fetch: impl FnMut(&Path) -> Result<Option<Vec<u8>>, String>,
    ) -> Result<Self, String> {
        let first = Self::scan(root, &mut fetch)?;
        if first.needs_retry {
            Self::scan(root, &mut fetch)
        } else {
            Ok(first)
        }
    }

    fn scan(
        root: &Path,
        fetch: &mut impl FnMut(&Path) -> Result<Option<Vec<u8>>, String>,
    ) -> Result<Self, String> {
        if !root.is_dir() || storage::is_link(&root.symlink_metadata().map_err(|e| e.to_string())?)
        {
            return Err("데이터 폴더를 찾을 수 없습니다. 위치를 다시 확인해 주세요.".into());
        }
        let before = fetch(root);
        let mut docs = vec![];
        let mut warnings = vec![];
        let mut counts = BTreeMap::new();
        let mut paths = vec![];
        let mut times = vec![];
        let mut files = WalkDir::new(root)
            .follow_links(false)
            .sort_by_file_name()
            .into_iter()
            .filter_entry(|entry| {
                if entry.depth() == 0 {
                    return true;
                }
                if entry.file_type().is_symlink() {
                    return false;
                }
                if entry.file_type().is_dir() {
                    let name = entry.file_name().to_string_lossy().to_ascii_lowercase();
                    if storage::personal_path(entry.path())
                        || matches!(
                            name.as_str(),
                            ".git" | ".gamerules" | ".lake" | ".obsidian" | "node_modules"
                        )
                    {
                        return false;
                    }
                    if entry
                        .path()
                        .symlink_metadata()
                        .is_ok_and(|m| storage::is_link(&m))
                    {
                        return false;
                    }
                }
                true
            });
        while let Some(result) = files.next() {
            let f = match result {
                Ok(v) => v,
                Err(e) => {
                    warnings.push(e.to_string());
                    continue;
                }
            };
            let filename = f.file_name().to_string_lossy();
            if filename.starts_with(".rulegraph-id-") && filename.ends_with(".bak") {
                if f.file_type().is_dir() {
                    files.skip_current_dir();
                    // An interruption between mkdir and the first rename can
                    // leave an empty staging directory. Never recurse or
                    // remove a directory that still contains a recovery file.
                    let token = &filename[".rulegraph-id-".len()..filename.len() - 4];
                    let registration = Uuid::parse_str(token)
                        .is_ok_and(|id| id.get_version_num() == 4 && id.to_string() == token);
                    if registration && std::fs::remove_dir(f.path()).is_ok() {
                        continue;
                    }
                }
                warnings.push(format!(
                    "ID 등록이 중단됐을 수 있습니다. 보존된 원본을 확인하세요 · {}",
                    f.path().display()
                ));
                continue;
            }
            if !f.file_type().is_file()
                || !f
                    .path()
                    .extension()
                    .is_some_and(|x| x.eq_ignore_ascii_case("md"))
            {
                continue;
            }
            let p = f.path().strip_prefix(root).map_err(|e| e.to_string())?;
            paths.push(p.to_owned());
            // File times affect the inspector sort only, never the document
            // fingerprint or the verification input. Some volumes lack birth time.
            let millis = |time: io::Result<std::time::SystemTime>| {
                Some(
                    time.ok()?
                        .duration_since(std::time::UNIX_EPOCH)
                        .ok()?
                        .as_millis() as u64,
                )
            };
            times.push(
                f.metadata()
                    .ok()
                    .map(|m| (millis(m.created()), millis(m.modified()))),
            );
        }
        let loaded = ordered_load(&paths, |p| load(root, p));
        for ((p, result), time) in paths.iter().zip(loaded).zip(times) {
            match result {
                Ok(Some(mut doc)) => {
                    if doc.kind == Kind::Relation {
                        (doc.created, doc.modified) = time.unwrap_or_default();
                    }
                    *counts.entry(doc.id.clone()).or_insert(0usize) += 1;
                    docs.push(doc)
                }
                Ok(None) => {}
                Err(e) => warnings.push(format!("{} · {e}", p.display())),
            }
        }
        // Unknown IDs on a partial scan may still refer to unreadable documents.
        let incomplete_scan = !warnings.is_empty();
        let mut blocked = incomplete_scan;
        let mut types = BTreeMap::new();
        let mut sources = BTreeMap::new();
        let mut claims = BTreeSet::new();
        for d in &mut docs {
            if counts[&d.id] > 1 {
                d.conflict = true;
                blocked = true;
                warnings.push(format!("{} · ID 충돌 ({})", d.file, d.id));
                continue;
            }
            types.insert(d.id.clone(), d.kind);
            if d.kind != Kind::Note {
                sources.insert(d.id.clone(), d.hash.clone());
            }
            if d.claim() {
                claims.insert(d.id.clone());
            }
        }
        // Existing shared references retain their order. Sort reverse links
        // by declared tab order and ID, independent of filesystem traversal.
        let mut attached = BTreeMap::<String, Vec<(bool, u64, String, bool)>>::new();
        let mut excerpts = BTreeMap::new();
        for note in &docs {
            let Some(owner) = note.primary_owner.as_ref().or(note.extra_owner.as_ref()) else { continue };
            let primary = note.primary_owner.is_some();
            if !types.contains_key(owner) || primary && types[owner] == Kind::Note {
                warnings.push(format!("{} · 세부 문서 연결 대상을 확인하세요 ({owner})", note.file));
                continue;
            }
            if primary && types.get(owner) == Some(&Kind::Node) {
                excerpts.insert(note.id.clone(), (crate::markdown::excerpt(&note.body), !note.body.trim().is_empty()));
            }
            attached.entry(owner.clone()).or_default()
                .push((!primary, note.tab_order, note.id.clone(), note.conflict));
        }
        for d in &mut docs {
            let Some(mut links) = attached.remove(&d.id) else { continue };
            links.sort();
            for (extra, _, id, conflict) in links {
                if !extra {
                    if conflict || d.primary_note.is_some() || !d.body.trim().is_empty() {
                        d.ambiguous_primary = true;
                        warnings.push(format!("{} · 기본 설명이 중복됩니다 ({id})", d.file));
                    } else {
                        d.primary_note = Some(id.clone());
                        d.notes.retain(|n| *n != id);
                        d.notes.insert(0, id);
                    }
                } else if !d.notes.contains(&id) {
                    d.notes.push(id);
                }
            }
            if !d.ambiguous_primary {
                if let (Some(intro), Some(id)) = (&mut d.intro, &d.primary_note) {
                    if let Some((text,has_body)) = excerpts.remove(id) {
                        intro.excerpt = text;
                        intro.has_body = has_body;
                    }
                }
            }
        }
        for d in &docs {
            for id in &d.nodes {
                if types.get(id) != Some(&Kind::Node) {
                    blocked = true;
                    warnings.push(format!(
                        "{} · 연결할 노드가 없거나 ID가 겹칩니다 ({id})",
                        d.file
                    ))
                }
            }
            for id in &d.notes {
                if types.get(id) != Some(&Kind::Note) {
                    warnings.push(format!("{} · 세부 문서를 찾을 수 없습니다 ({id})", d.file))
                }
            }
        }
        let after = fetch(root);
        let needs_retry = after != before;
        let report = if blocked {
            Report::empty("invalid", "원본 오류 · 결과 확인 불가")
        } else if needs_retry {
            Report::empty("pending", "갱신 중 · 결과 다시 읽기")
        } else {
            match after {
                Ok(data) => Report::parse(data.as_deref(), &sources, &claims),
                Err(msg) => Report::empty("invalid", msg),
            }
        };
        Ok(Self {
            needs_retry,
            incomplete_scan,
            folder: root
                .file_name()
                .unwrap_or(root.as_os_str())
                .to_string_lossy()
                .into_owned(),
            docs,
            warnings,
            report,
        })
    }
}

#[test]
fn retries_replaced_report_even_without_a_watcher() {
    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path().canonicalize().unwrap();
    let mut attempts = 0;
    let stable = Catalog::read_stable(&root, |_| {
        attempts += 1;
        Ok(if attempts == 1 { Some(vec![0]) } else { None })
    })
    .unwrap();
    assert_eq!(attempts, 4);
    assert!(!stable.needs_retry);
    assert_eq!(stable.report.state, "none");
    let changing = Catalog::read_stable(&root, |_| {
        attempts += 1;
        Ok(Some(vec![attempts]))
    })
    .unwrap();
    assert!(changing.needs_retry);
    assert_eq!(changing.report.state, "pending");
}
