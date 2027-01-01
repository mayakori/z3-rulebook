use super::*;
use crate::{catalog::{deleted, Catalog, Document}, personal, report::Report};
use serde::{Deserialize, Serialize};
use std::{
    collections::{BTreeMap, BTreeSet, HashSet},
    fs,
    io::Write,
};
type Files = BTreeMap<String, String>;
const REPORT: &str = ".gamerules/verification.json";
fn err(e: impl std::fmt::Display) -> String {
    format!("EXECUTION_ERROR:{e}")
}
fn raw(f: &Folder, d: &Document) -> Res<String> {
    String::from_utf8(storage::read(&f.root, &d.path, storage::MAX_MD).map_err(err)?).map_err(err)
}
fn version(d: &Document, s: &str) -> String {
    catalog::digest(&format!("{}\0{s}", d.file))
}
fn source<'a>(f: &'a Folder, id: &str) -> Res<(&'a Document, String)> {
    let d = f.catalog.find(id).ok_or("TARGET_CHANGED")?;
    let s = raw(f, d)?;
    let real = catalog::parse(&d.path, &s)?.ok_or("TARGET_CHANGED")?;
    if real.id != id || real.kind != d.kind || real.hash != d.hash || real.body != d.body {
        return Err("STALE_STATE".into());
    }
    Ok((d, s))
}
fn section(s: &str) -> Res<(&str, &str, &str)> {
    let offset = s.len() - s.trim_start_matches('\u{feff}').len();
    let mut lines = s[offset..].split_inclusive('\n');
    let first = lines.next().ok_or("INVALID_REQUEST")?;
    if first.trim_end() != "---" {
        return Err("INVALID_REQUEST".into());
    }
    let start = offset + first.len();
    let mut end = start;
    for l in lines {
        if l.trim_end_matches(['\n', '\r']) == "---" {
            return Ok((&s[..start], &s[start..end], &s[end..]));
        }
        end += l.len();
    }
    Err("INVALID_REQUEST".into())
}
fn headers(s: &str) -> Res<V> {
    serde_yaml_ng::from_str(section(s)?.1).map_err(err)
}
pub(super) fn matches_kind(d: &Document, field: &V) -> bool {
    field.is_null()
        || *field == json!(d.kind)
        || *field
            == match d.kind {
                Kind::Note => "세부문서",
                Kind::Node => "노드",
                Kind::Relation => "관계명제",
                Kind::Definition => "정의명제",
            }
}
pub(super) fn open_target(f: &Folder, args: &V) -> Res<V> {
    let (doc, s) = source(f, string(args, "documentId")?)?;
    if let Some(v) = args.get("documentVersion") {
        if v != &version(doc, &s) {
            return Err("STALE_STATE".into());
        }
    }
    let mut result = args.clone();
    result["documentVersion"] = json!(version(doc, &s));
    let (start, head, _) = section(&s)?;
    let offset = start.lines().count() + head.lines().count() + 1;
    if let Some(n) = args["line"].as_u64() {
        // Only a uniquely identified former body can satisfy an old owner
        // address. Never treat the first linked file as its source.
        let last = if let Some(id) = &doc.legacy_note {
            let note = source(f, id)?.0;
            result["tabId"] = json!(id);
            offset + note.body.lines().count()
        } else if doc.has_article() {
            s.lines().count()
        } else {
            return Err("TARGET_CHANGED".into());
        };
        if n <= offset as u64 || n > last as u64 {
            return Err("TARGET_CHANGED".into());
        }
        result["bodyLine"] = json!(n - offset as u64);
    }
    result["revision"] = json!(f.revision);
    Ok(result)
}

fn index(docs: &[Document], retained: impl Fn(&str, &str) -> bool) -> Res<BTreeMap<String, Kind>> {
    let mut map = BTreeMap::new();
    for d in docs {
        if d.id.is_empty() || map.insert(d.id.clone(), d.kind).is_some() {
            return Err("BROKEN_REFERENCE:duplicate id".into());
        }
    }
    for d in docs {
        for (ids, kind) in [(&d.nodes, Kind::Node), (&d.notes, Kind::Note)] {
            for id in ids {
                // Only an existing edge to an acknowledged deletion may
                // remain unresolved. New references still require a live ID.
                if kind == Kind::Note && !map.contains_key(id) && retained(&d.id, id) {
                    continue;
                }
                if map.get(id) != Some(&kind) {
                    return Err(format!("BROKEN_REFERENCE:{} -> {id}", d.id));
                }
            }
        }
    }
    Ok(map)
}

fn index_catalog(current: &Catalog) -> Res<()> {
    index(&current.docs, |owner, id| current.deleted.get(id).is_some_and(|entry| {
        entry.owners.iter().any(|old| old == owner)
    })).map(drop)
}
fn inputs(docs: &[Document]) -> BTreeMap<String, String> {
    docs.iter()
        .filter(|d| d.kind != Kind::Note)
        .map(|d| (d.id.clone(), d.hash.clone()))
        .collect()
}
fn validate_report(f: &Folder, bytes: &[u8]) -> Res<Report> {
    if bytes.len() as u64 > storage::MAX_REPORT {
        return Err("REQUEST_TOO_LARGE".into());
    }
    index_catalog(&f.catalog)?;
    if !f.catalog.warnings.is_empty() {
        return Err("BROKEN_REFERENCE".into());
    }
    let ids: BTreeSet<_> = f
        .catalog
        .docs
        .iter()
        .filter(|d| d.claim())
        .map(|d| d.id.clone())
        .collect();
    let report = Report::parse(Some(bytes), &inputs(&f.catalog.docs), &ids);
    match report.state {
        "pending" | "complete" => Ok(report),
        "stale" => Err("STALE_STATE".into()),
        _ => Err(format!("INVALID_REQUEST:{}", report.message)),
    }
}
fn current_report(f: &Folder) -> Res<V> {
    catalog::report_bytes(&f.root)?
        .map(|b| parse_json(&b))
        .unwrap_or(Ok(V::Null))
}
fn report_dir(f: &Folder) -> Res<PathBuf> {
    let dir = f.root.join(".gamerules");
    if !dir.exists() {
        fs::create_dir(&dir).map_err(err)?
    }
    storage::checked_path(&f.root, Path::new(".gamerules")).map_err(err)
}
fn write_report(f: &Folder, bytes: &[u8], before: Option<&[u8]>) -> Res<()> {
    let dir = report_dir(f)?;
    let mut tmp = tempfile::NamedTempFile::new_in(dir).map_err(err)?;
    tmp.write_all(bytes).map_err(err)?;
    tmp.as_file().sync_all().map_err(err)?;
    let target = f.root.join(REPORT);
    if let Some(old) = before {
        let guard = storage::guarded(&f.root, Path::new(REPORT), old).map_err(|_| "STALE_STATE")?;
        // MoveFileEx cannot replace an open destination. The folder's scan
        // guard and publisher lock serialize participating writers.
        drop(guard);
        tmp.persist(target).map_err(err)?;
    } else {
        tmp.persist_noclobber(target).map_err(|_| "STALE_STATE")?;
    }
    if catalog::report_bytes(&f.root)?.as_deref() != Some(bytes) {
        return Err("APPLY_UNCONFIRMED".into());
    }
    Ok(())
}
fn publisher(f: &Folder) -> Res<Vec<fs::File>> {
    let dir = report_dir(f)?;
    let mut locks = vec![];
    for name in ["verify.lock", "publish.lock"] {
        let p = dir.join(name);
        if name == "publish.lock" && !p.exists() {
            continue;
        }
        if p.exists() && storage::is_link(&p.symlink_metadata().map_err(err)?) {
            return Err("DENIED".into());
        }
        let file = fs::OpenOptions::new()
            .create(true)
            .append(true)
            .read(true)
            .open(p)
            .map_err(err)?;
        file.try_lock().map_err(|_| "BUSY")?;
        locks.push(file);
    }
    Ok(locks)
}
fn begin(
    f: &Folder,
    run: &str,
    v: u64,
    existing: bool,
    prior_run: &V,
    expected: &mut Option<String>,
) -> Res<()> {
    api::uuid(run)?;
    if !matches!(v, 1 | 2) {
        return Err("UNSUPPORTED_VERSION".into());
    }
    let prior = catalog::report_bytes(&f.root)?;
    if prior.as_deref().map(digest) != *expected {
        return Err("STALE_STATE".into());
    }
    if let Some(ref old) = prior {
        let record = parse_json(old)?;
        if record["runId"] == run {
            if existing && record["state"] == "pending" && record["v"] == v {
                return Ok(());
            }
            return Err("ID_REUSED".into());
        }
        if existing && record["state"] == "pending" && record["runId"] != *prior_run {
            return Err("TARGET_CHANGED".into());
        }
    }
    let bytes = serde_json::to_vec(&json!({"v":v,"state":"pending","runId":run})).unwrap();
    validate_report(f, &bytes)?;
    write_report(f, &bytes, prior.as_deref())?;
    *expected = Some(digest(&bytes));
    Ok(())
}
fn validate_path(root: &Path, rel: &str) -> Res<PathBuf> {
    if rel.is_empty()
        || rel.len() > 1024
        || rel.contains([':', '\\', '\0'])
        || (!is_image(rel) && !rel.to_lowercase().ends_with(".md"))
    {
        return Err("INVALID_REQUEST:path".into());
    }
    for part in rel.split('/') {
        let key = part.to_lowercase();
        let stem = key.split('.').next().unwrap_or("").trim();
        if part.is_empty()
            || part.starts_with('.')
            || part.ends_with(['.', ' '])
            || key == "node_modules"
            || matches!(stem, "con" | "prn" | "aux" | "nul" | "conin$" | "conout$")
            || ((stem.starts_with("com") || stem.starts_with("lpt")) && stem.len() == 4)
        {
            return Err("DENIED:path".into());
        }
    }
    let p = Path::new(rel);
    if let Some(parent) = p.parent().filter(|p| !p.as_os_str().is_empty()) {
        let resolved = storage::checked_path(root, parent).map_err(|_| "DENIED:path")?;
        if !resolved.is_dir() || resolved.canonicalize().map_err(err)? != resolved {
            return Err("DENIED:path".into());
        }
    }
    Ok(root.join(p))
}
fn rewrite(source: &str, op: &V) -> Res<String> {
    let (start, header, tail) = section(source)?;
    let newline = if start.ends_with("\r\n") {
        "\r\n"
    } else {
        "\n"
    };
    let mut expected = headers(source)?;
    let mut lines: Vec<String> = header.split_inclusive('\n').map(String::from).collect();
    if let Some(set) = op.get("set") {
        for (key, value) in set.as_object().ok_or("INVALID_REQUEST")? {
            if !matches!(
                key.as_str(),
                "이름"
                    | "명제"
                    | "라벨"
                    | "분류"
                    | "표시값"
                    | "정의"
                    | "설명"
                    | "추가문서"
                    | "연결노드"
                    | "소유노드"
                    | "Lean모듈"
                    | "Lean정리"
            ) {
                return Err("DENIED:field".into());
            }
            let prefix = format!("{key}:");
            let line = lines.iter_mut().find(|l| l.starts_with(&prefix));
            if let Some(line) = line {
                let comment = line
                    .trim_end_matches(['\r', '\n'])
                    .split_once(" #")
                    .map(|(_, c)| format!(" #{c}"))
                    .unwrap_or_default();
                if value.is_null() {
                    *line = if comment.is_empty() {
                        String::new()
                    } else {
                        format!("{comment}{newline}")
                    };
                } else {
                    *line = format!("{key}: {value}{comment}{newline}")
                }
            } else if !value.is_null() {
                lines.push(format!("{key}: {value}{newline}"))
            }
            if value.is_null() {
                expected
                    .as_object_mut()
                    .ok_or("INVALID_REQUEST")?
                    .remove(key);
            } else {
                expected[key] = value.clone()
            }
        }
    }
    let mut text = format!("{start}{}{tail}", lines.concat());
    if headers(&text)? != expected {
        return Err("INVALID_REQUEST:lossy header".into());
    }
    if let Some(body) = op.get("body") {
        if op.get("appendParagraph").is_some() {
            return Err("INVALID_REQUEST".into());
        }
        let body = body.as_str().ok_or("INVALID_REQUEST")?;
        text = format!("{start}{}---{newline}{body}", lines.concat());
    }
    if op.get("appendParagraph").is_some() {
        let append = string(op, "appendParagraph")?;
        if !text.ends_with('\n') {
            text.push_str(newline)
        }
        text.push_str(&format!("{newline}{append}{newline}"));
    }
    Ok(text)
}
#[derive(Serialize, Deserialize, Clone)]
pub(super) struct Draft {
    #[serde(default)]
    ticket: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    detached_owner: Option<String>,
    project: String,
    identity: String,
    stamp: String,
    old: Files,
    new: Files,
    ids: Vec<String>,
    verify: bool,
    run: V,
    reviewed: bool,
    assets: usize,
}
fn stamp(f: &Folder) -> Res<String> {
    let mut hashes = BTreeMap::new();
    for d in &f.catalog.docs {
        hashes.insert(&d.file, digest(raw(f, d)?.as_bytes()));
    }
    Ok(catalog::digest(&serde_json::to_string(&hashes).unwrap()))
}

// The confirmation binds every path to its exact scanned bytes. commit()
// computes the same digest from disk immediately before publication.
pub(in crate::workspace) fn scan_stamp(catalog: &Catalog) -> String {
    let hashes: BTreeMap<_, _> = catalog.docs.iter()
        .map(|doc| (&doc.file, &doc.source_version)).collect();
    catalog::digest(&serde_json::to_string(&hashes).unwrap())
}
fn parse_file(path: &str, body: &str, id: &str) -> Res<Document> {
    if body.len() as u64 > storage::MAX_MD {
        return Err("REQUEST_TOO_LARGE".into());
    }
    catalog::parse(Path::new(path), body)?
        .filter(|d| d.id == id)
        .ok_or("INVALID_REQUEST:document".into())
}

// Catalog::scan adds reverse-linked tabs to the UI list. A draft must
// validate the physical 추가문서 list and the reverse links independently,
// including when undoing the creation of a tab.
type RetainedLinks = HashMap<String, HashSet<String>>;

fn physical_docs(f: &Folder) -> Res<(Vec<Document>, RetainedLinks)> {
    let owners: HashSet<_> = f
        .catalog
        .docs
        .iter()
        .filter_map(|d| d.tab_owner.as_ref())
        .chain(f.catalog.deleted.values().flat_map(|d| &d.owners))
        .collect();
    let mut docs = f.catalog.docs.clone();
    let mut retained = RetainedLinks::new();
    for owner in docs.iter_mut().filter(|d| owners.contains(&d.id)) {
        let text = raw(f, owner)?;
        if catalog::digest(&text) != owner.source_version {
            return Err("STALE_STATE".into());
        }
        owner.notes = parse_file(&owner.file, &text, &owner.id)?.notes;
        // A reverse edge or a historical marker alone cannot authorize a
        // new YAML reference. Preserve only IDs still present in the file.
        for id in &owner.notes {
            if f.catalog.deleted.get(id).is_some_and(|entry| entry.owners.contains(&owner.id)) {
                retained.entry(owner.id.clone()).or_default().insert(id.clone());
            }
        }
    }
    Ok((docs, retained))
}

fn check_links(docs: &[Document], current: &Catalog, retained: &RetainedLinks, restoring: bool) -> Res<()> {
    let kinds = index(docs, |owner, id| retained.get(owner).is_some_and(|ids| ids.contains(id)))?;
    for note in docs {
        let Some(id) = &note.tab_owner else {
            continue;
        };
        if !kinds.contains_key(id) && !current.deleted.get(id).is_some_and(|entry| {
            entry.children.contains(&note.id)
                && (current.find(&note.id).is_some_and(|old| old.tab_owner.as_ref() == Some(id))
                    || restoring && current.deleted.get(&note.id)
                        .is_some_and(|child| child.tab_owner.as_ref() == Some(id)))
        }) {
            return Err(format!("BROKEN_REFERENCE:{} -> {id}", note.id));
        }
    }
    Ok(())
}

fn stage(f: &Folder, ops: &V, uploads: &HashMap<String, Upload>) -> Res<Draft> {
    let arr = ops
        .as_array()
        .filter(|x| !x.is_empty() && x.len() <= 128)
        .ok_or("INVALID_REQUEST")?;
    index_catalog(&f.catalog)?;
    let (mut docs, retained) = physical_docs(f)?;
    let mut seen = HashSet::new();
    let mut dest = HashSet::new();
    let mut old = Files::new();
    let mut new = Files::new();
    let mut ids = vec![];
    let mut assets = 0;
    for op in arr {
        let kind = string(op, "op")?;
        if kind.starts_with("asset.") {
            asset_op(f, op, uploads, &mut old, &mut new)?;
            assets += 1;
            continue;
        }
        let id = string(op, "id")?;
        if !seen.insert(id) {
            return Err("INVALID_REQUEST:duplicate operation".into());
        }
        ids.push(id.to_owned());
        let fields = match kind {
            "create" => &["op", "id", "fields", "path", "body"][..],
            "move" => &["op", "id", "documentVersion", "path"][..],
            "update" => &[
                "op",
                "id",
                "documentVersion",
                "set",
                "body",
                "appendParagraph",
            ][..],
            "delete" => &["op", "id", "documentVersion"][..],
            _ => return Err("INVALID_REQUEST".into()),
        };
        if op
            .as_object()
            .unwrap()
            .keys()
            .any(|k| !fields.contains(&k.as_str()))
        {
            return Err("INVALID_REQUEST:operation field".into());
        }
        let (path, body) = if kind == "create" {
            api::uuid(id)?;
            if f.catalog.find(id).is_some() {
                return Err("ID_REUSED".into());
            }
            let mut h = op["fields"].clone();
            if !h.is_object() || h.get("ID").is_some() {
                return Err("INVALID_REQUEST".into());
            }
            h["ID"] = json!(id);
            let body = op
                .get("body")
                .map(|v| v.as_str().ok_or("INVALID_REQUEST"))
                .transpose()?
                .unwrap_or("");
            (
                string(op, "path")?,
                format!(
                    "---\n{}---\n{body}",
                    serde_yaml_ng::to_string(&h).map_err(err)?
                ),
            )
        } else {
            let (d, s) = source(f, id)?;
            validate_path(&f.root, &d.file)?;
            if op["documentVersion"] != version(d, &s) {
                return Err("STALE_STATE".into());
            }
            if !d.has_article() && (op.get("body").is_some() || op.get("appendParagraph").is_some()) {
                return Err(format!(
                    "INVALID_REQUEST:본문은 세부 문서 ID로 수정하세요. 연결된 문서 [{}]",
                    d.notes.join(", ")
                ));
            }
            old.insert(d.file.clone(), s.clone());
            docs.retain(|x| x.id != id);
            if kind == "delete" {
                continue;
            }
            if kind == "move" {
                (string(op, "path")?, s)
            } else {
                (d.file.as_str(), rewrite(&s, op)?)
            }
        };
        let absolute = validate_path(&f.root, path)?;
        if is_image(path) {
            return Err("INVALID_REQUEST".into());
        }
        if !dest.insert(path.to_lowercase())
            || kind != "update" && absolute.try_exists().map_err(err)?
        {
            return Err("TARGET_CHANGED".into());
        }
        let doc = parse_file(path, &body, id)?;
        docs.push(doc);
        new.insert(path.to_owned(), body);
    }
    if [&old, &new]
        .iter()
        .any(|files| files.values().map(String::len).sum::<usize>() > 64 * 1024 * 1024)
    {
        return Err("REQUEST_TOO_LARGE".into());
    }
    check_links(&docs, &f.catalog, &retained, false)?;
    check_assets(&f.root, &docs, &old, &new)?;
    Ok(Draft {
        ticket: None,
        detached_owner: None,
        project: f.id.clone(),
        identity: personal::identity(&f.root).map_err(err)?,
        stamp: stamp(f)?,
        old,
        new,
        ids,
        verify: inputs(&docs) != inputs(&f.catalog.docs),
        run: V::Null,
        reviewed: false,
        assets,
    })
}

fn history(base: &Path, identity: &str) -> Res<PathBuf> {
    let mut dir = base.to_owned();
    for sub in ["", "history", identity] {
        if !sub.is_empty() {
            dir.push(sub)
        }
        if !dir.exists() {
            fs::create_dir(&dir).map_err(err)?
        }
        if !dir.is_dir() || storage::is_link(&dir.symlink_metadata().map_err(err)?) {
            return Err("DENIED".into());
        }
    }
    dir.canonicalize().map_err(err)
}
// Only native journal entries can refer to this fixed metadata directory.
// stage() and asset_op() continue rejecting all user-supplied hidden paths.
fn journal_path(root: &Path, file: &str) -> Res<PathBuf> {
    if !deleted::marker_path(file) {
        return validate_path(root, file);
    }
    let dir = storage::checked_path(root, Path::new(deleted::DIR)).map_err(err)?;
    if !dir.is_dir() || dir.canonicalize().map_err(err)? != dir {
        return Err("DENIED:path".into());
    }
    Ok(root.join(file))
}

fn read_optional(root: &Path, file: &str) -> Res<Option<String>> {
    let path = journal_path(root, file)?;
    match path.symlink_metadata() {
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(err(e)),
        Ok(m) if storage::is_link(&m) => Err("DENIED".into()),
        Ok(_) if is_image(file) => Ok(Some(
            STANDARD.encode(storage::read(root, Path::new(file), 12 * 1024 * 1024).map_err(err)?),
        )),
        Ok(_) => Ok(Some(
            String::from_utf8(storage::read(root, Path::new(file), storage::MAX_MD).map_err(err)?)
                .map_err(err)?,
        )),
    }
}
fn replace(
    root: &Path,
    path: &str,
    old: Option<&String>,
    new: Option<&String>,
    ticket: Uuid,
) -> Res<()> {
    let target = journal_path(root, path)?;
    if old == new {
        return Ok(());
    }
    let bytes = |s: &String| {
        if is_image(path) {
            STANDARD.decode(s).map_err(err)
        } else {
            Ok(s.as_bytes().to_vec())
        }
    };
    match (old, new) {
        (Some(before), Some(after)) => storage::replace_with_ticket(
            root,
            Path::new(path),
            &bytes(before)?,
            &bytes(after)?,
            ticket,
        )
        .map_err(err)?,
        (None, Some(after)) => {
            let mut temp =
                tempfile::NamedTempFile::new_in(target.parent().unwrap()).map_err(err)?;
            temp.write_all(&bytes(after)?).map_err(err)?;
            temp.as_file().sync_all().map_err(err)?;
            temp.persist_noclobber(&target).map_err(|_| "STALE_STATE")?;
        }
        (Some(before), None) => {
            let original = bytes(before)?;
            let guard =
                storage::guarded(root, Path::new(path), &original).map_err(|_| "STALE_STATE")?;
            let displaced = target.with_file_name(format!(".rulegraph-{}.tmp", now_id()));
            fs::rename(&target, &displaced).map_err(err)?;
            let local = displaced.strip_prefix(root).map_err(err)?;
            if storage::read(root, local, original.len() as u64)
                .ok()
                .as_deref()
                != Some(original.as_slice())
            {
                if !target.exists() {
                    let _ = fs::rename(&displaced, &target);
                }
                return Err("STALE_STATE".into());
            }
            fs::remove_file(displaced).map_err(err)?;
            drop(guard)
        }
        _ => {}
    }
    if read_optional(root, path)?.as_ref() != new {
        return Err("APPLY_UNCONFIRMED".into());
    }
    Ok(())
}
fn paths(d: &Draft) -> BTreeSet<&String> {
    d.old.keys().chain(d.new.keys()).collect()
}
fn rollback(root: &Path, d: &Draft) -> Res<()> {
    let ticket = d.ticket.as_deref().map(api::uuid).transpose()?;
    for path in paths(d) {
        let mut actual = read_optional(root, path)?;
        // A failed replace may leave the previous file in its private backup
        // directory with no file at the original path. Recover only when the
        // journal, path and bytes agree. Never overwrite an unrelated edit.
        if let (Some(key), Some(before), Some(after)) = (ticket, d.old.get(path), d.new.get(path)) {
            let target = Path::new(path);
            let dir = target.with_file_name(format!(".rulegraph-id-{key}.bak"));
            let backup = dir.join(target.file_name().ok_or("RECOVERY_REQUIRED")?);
            if root.join(&backup).try_exists().map_err(err)? {
                let bytes = storage::read(root, &backup, storage::MAX_REPORT).map_err(err)?;
                let matches = |expected: &String| {
                    if is_image(path) {
                        STANDARD.encode(&bytes) == *expected
                    } else {
                        expected.as_bytes() == bytes
                    }
                };
                if !matches(before) && !matches(after) {
                    return Err("RECOVERY_REQUIRED".into());
                }
                if actual.is_none() {
                    replace(root, path, None, Some(before), key)?;
                    actual = read_optional(root, path)?;
                }
                if actual.as_ref() != Some(before) && actual.as_ref() != Some(after) {
                    return Err("RECOVERY_REQUIRED".into());
                }
                let guard = storage::guarded(root, &backup, &bytes).map_err(err)?;
                fs::remove_file(root.join(&backup)).map_err(err)?;
                drop(guard);
                let _ = fs::remove_dir(root.join(dir));
            }
        }
    }
    // Multiple files in a directory share a transaction ticket. Finish
    // recovering the displaced file before reusing its backup directory.
    // Restore the previous body before removing its replacement. If the
    // owner is locked or changed, the complete note must remain on disk.
    let owner = d.detached_owner.as_ref();
    for path in owner
        .into_iter()
        .chain(paths(d).into_iter().filter(|p| Some(*p) != owner))
    {
        let actual = read_optional(root, path)?;
        if actual.as_ref() == d.old.get(path) {
            continue;
        }
        if actual.as_ref() != d.new.get(path) {
            return Err("RECOVERY_REQUIRED".into());
        }
        replace(
            root,
            path,
            d.new.get(path),
            d.old.get(path),
            ticket.unwrap_or_else(Uuid::new_v4),
        )?;
    }
    Ok(())
}
const MAX_JOURNAL: u64 = 256 * 1024 * 1024;
fn load_record(dir: &Path, key: &str) -> Res<Draft> {
    let bytes = storage::read(dir, Path::new(key), MAX_JOURNAL).map_err(|_| "REQUEST_NOT_FOUND")?;
    serde_json::from_slice(&bytes).map_err(|_| "RECOVERY_REQUIRED".into())
}
fn recover(root: &Path, dir: &Path, identity: &str) -> Res<()> {
    let marker = dir.join("pending.json");
    if marker.try_exists().map_err(err)? {
        let d = load_record(dir, "pending.json")?;
        if d.identity != identity || rollback(root, &d).is_err() {
            return Err("RECOVERY_REQUIRED".into());
        }
        fs::remove_file(marker).map_err(err)?;
    }
    Ok(())
}
pub(crate) fn recover_before_scan(root: &Path, base: &Path) -> Res<bool> {
    if !base.join("history").exists() {
        return Ok(false);
    }
    let identity = personal::identity(root).map_err(err)?;
    let marker = base.join("history").join(&identity).join("pending.json");
    if !marker.try_exists().map_err(err)? {
        return Ok(false);
    }
    recover(root, &history(base, &identity)?, &identity)?;
    Ok(true)
}
fn prune(dir: &Path) {
    let mut rows = vec![];
    if let Ok(files) = dir.read_dir() {
        for file in files.flatten() {
            if file.path().extension().is_none_or(|s| s != "json")
                || file
                    .path()
                    .file_stem()
                    .and_then(|n| n.to_str())
                    .and_then(|s| api::uuid(s).ok())
                    .is_none()
            {
                continue;
            }
            if let Ok(t) = file.metadata().and_then(|m| m.modified()) {
                rows.push((t, file.path()))
            }
        }
    }
    rows.sort_by(|a, b| b.0.cmp(&a.0));
    for (i, (t, path)) in rows.into_iter().enumerate() {
        if i >= 50 || t.elapsed().is_ok_and(|x| x.as_secs() >= 604800) {
            let _ = fs::remove_file(path);
        }
    }
}
fn inverse(f: &Folder, base: &Path, key: &str) -> Res<Draft> {
    api::uuid(key)?;
    let identity = personal::identity(&f.root).map_err(err)?;
    let dir = history(base, &identity)?;
    prune(&dir);
    let d = load_record(&dir, &format!("{key}.json"))?;
    if d.identity != identity {
        return Err("TARGET_CHANGED".into());
    }
    for path in paths(&d) {
        if read_optional(&f.root, path)?.as_ref() != d.new.get(path) {
            return Err("STALE_STATE".into());
        }
    }
    let (mut docs, retained) = physical_docs(f)?;
    docs.retain(|doc| !d.new.contains_key(&doc.file));
    for (p, s) in &d.old {
        if is_image(p) || deleted::marker_path(p) {
            continue;
        }
        let doc = catalog::parse(Path::new(p), s)?.ok_or("INVALID_REQUEST")?;
        if !d.ids.contains(&doc.id) {
            return Err("TARGET_CHANGED".into());
        }
        docs.push(doc)
    }
    check_links(&docs, &f.catalog, &retained, true)?;
    check_assets(&f.root, &docs, &d.new, &d.old)?;
    Ok(Draft {
        ticket: None,
        detached_owner: None,
        project: f.id.clone(),
        identity,
        stamp: stamp(f)?,
        old: d.new,
        new: d.old,
        ids: d.ids,
        verify: d.verify,
        run: d.run,
        reviewed: true,
        assets: d.assets,
    })
}
fn commit(
    f: &mut Folder,
    base: &Path,
    d: &Draft,
    args: &V,
    expected: &mut Option<String>,
) -> Res<V> {
    let dir = history(base, &d.identity)?;
    if d.identity != personal::identity(&f.root).map_err(err)? || d.project != f.id {
        return Err("TARGET_CHANGED".into());
    }
    if d.stamp != stamp(f)? {
        return Err("STALE_STATE".into());
    }
    let change = publish(f, &dir, d, Some((args, expected)))?;
    prune(&dir);
    Ok(
        json!({"changeId":change,"batchCount":1,"documentIds":d.ids,"documentCount":d.ids.len(),"assetCount":d.assets,"verificationPending":d.verify,"runId":args["runId"]}),
    )
}

// A reader deletion never edits the owner's verification inputs. Journal
// the note and its label together so change.restore can undo both writes.
pub(in crate::workspace) fn delete_article(
    f: &mut Folder,
    base: &Path,
    root_id: &str,
    id: &str,
    stamp: String,
) -> Res<String> {
    let (doc, text) = source(f, id)?;
    if catalog::digest(&text) != doc.source_version || !doc.has_article() {
        return Err("STALE_STATE".into());
    }
    validate_path(&f.root, &doc.file)?;
    let mut old = Files::new();
    let mut new = Files::new();
    let marker = deleted::DeletedNote::new(&f.catalog, doc, root_id);
    if doc.kind == Kind::Note || !marker.suppressed_legacy.is_empty() {
        marker.validate()?;
        let path = marker.path();
        let encoded = serde_json::to_string(&marker).map_err(err)?;
        if encoded.len() as u64 > storage::MAX_MD {
            return Err("REQUEST_TOO_LARGE".into());
        }
        let dir = report_dir(f)?.join("deleted-notes");
        if !dir.try_exists().map_err(err)? {
            fs::create_dir(&dir).map_err(err)?;
        }
        if let Some(previous) = read_optional(&f.root, &path)? {
            old.insert(path.clone(), previous);
        }
        new.insert(path, encoded);
    }
    if doc.kind != Kind::Note {
        if doc.id != root_id {
            return Err("TARGET_CHANGED".into());
        }
        let header = &text[..crate::workspace::body::body_offset(doc, &text).0];
        let checked = parse_file(&doc.file, header, id)?;
        if checked.hash != doc.hash || !checked.body.is_empty() {
            return Err("STALE_STATE".into());
        }
        new.insert(doc.file.clone(), header.to_owned());
    }
    old.insert(doc.file.clone(), text);
    let draft = Draft {
        ticket: None,
        detached_owner: None,
        project: f.id.clone(),
        identity: personal::identity(&f.root).map_err(err)?,
        stamp,
        old,
        new,
        ids: vec![id.to_owned()],
        verify: false,
        run: V::Null,
        reviewed: true,
        assets: 0,
    };
    let result = commit(f, base, &draft, &json!({}), &mut None)?;
    Ok(string(&result, "changeId")?.to_owned())
}

// Moving the inline Markdown to its own note must recover as a unit after a
// crash. Reader edits keep the verification inputs and use their own undo log.
pub(in crate::workspace) fn detach_note(
    f: &Folder,
    base: &Path,
    owner: &Document,
    before: &str,
    header: &str,
    note: &Document,
    text: &str,
) -> Res<()> {
    let identity = personal::identity(&f.root).map_err(err)?;
    let dir = history(base, &identity)?;
    let d = Draft {
        ticket: None,
        detached_owner: Some(owner.file.clone()),
        project: f.id.clone(),
        identity,
        stamp: String::new(),
        old: Files::from([(owner.file.clone(), before.to_owned())]),
        new: Files::from([
            (owner.file.clone(), header.to_owned()),
            (note.file.clone(), text.to_owned()),
        ]),
        ids: vec![owner.id.clone(), note.id.clone()],
        verify: false,
        run: V::Null,
        reviewed: false,
        assets: 0,
    };
    publish(f, &dir, &d, None).map(drop)
}

fn write_order(d: &Draft) -> impl Iterator<Item = &String> {
    // Install and verify a detached note before clearing its owner's body.
    // CLI changes keep their existing order and carry no detached_owner.
    d.new
        .keys()
        .filter(|key| Some(*key) != d.detached_owner.as_ref())
        .chain(d.detached_owner.iter())
        .chain(d.old.keys().filter(|k| !d.new.contains_key(*k)))
}

#[test]
fn detach_publishes_new_note_before_clearing_owner() {
    for (owner, note) in [("a.md", "z.md"), ("z.md", "a.md")] {
        let d = Draft {
            ticket: None,
            detached_owner: Some(owner.into()),
            project: String::new(),
            identity: String::new(),
            stamp: String::new(),
            old: Files::from([(owner.into(), "header\nbody".into())]),
            new: Files::from([
                (owner.into(), "header\n".into()),
                (note.into(), "body".into()),
            ]),
            ids: vec![],
            verify: false,
            run: V::Null,
            reviewed: false,
            assets: 0,
        };
        assert_eq!(
            write_order(&d).map(String::as_str).collect::<Vec<_>>(),
            [note, owner]
        );
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path().canonicalize().unwrap();
        for (path, text) in &d.new {
            fs::write(root.join(path), text).unwrap();
        }
        let file = root.join(owner);
        let normal = fs::metadata(&file).unwrap().permissions();
        let mut locked = normal.clone();
        locked.set_readonly(true);
        fs::set_permissions(&file, locked).unwrap();
        let blocked = rollback(&root, &d);
        fs::set_permissions(&file, normal).unwrap();
        assert!(blocked.is_err());
        assert_eq!(fs::read_to_string(root.join(note)).unwrap(), "body");
        rollback(&root, &d).unwrap();
        assert_eq!(fs::read_to_string(&file).unwrap(), "header\nbody");
        assert!(!root.join(note).exists());
    }
}

fn publish(
    f: &Folder,
    dir: &Path,
    d: &Draft,
    cli: Option<(&V, &mut Option<String>)>,
) -> Res<String> {
    for path in paths(d) {
        if read_optional(&f.root, path)?.as_ref() != d.old.get(path) {
            return Err("STALE_STATE".into());
        }
    }
    let ticket = Uuid::new_v4();
    let change = ticket.to_string();
    let pending = dir.join("pending.json");
    let mut tmp = tempfile::NamedTempFile::new_in(dir).map_err(err)?;
    let mut backup = d.clone();
    backup.ticket = Some(change.clone());
    let keep_history = cli.is_some();
    if let Some((args, _)) = &cli {
        backup.run = args["runId"].clone();
    }
    serde_json::to_writer(&mut tmp, &backup).map_err(err)?;
    // Escaped Markdown and encoded image bytes count toward the *read* limit.
    if tmp.as_file().metadata().map_err(err)?.len() > MAX_JOURNAL {
        return Err("REQUEST_TOO_LARGE".into());
    }
    tmp.as_file().sync_all().map_err(err)?;
    let _publisher = if d.verify { Some(publisher(f)?) } else { None };
    if d.verify {
        let (args, expected) = cli.ok_or("INVALID_REQUEST")?;
        begin(f, string(args, "runId")?, 2, true, &d.run, expected)?;
    }
    tmp.persist_noclobber(&pending)
        .map_err(|_| "RECOVERY_REQUIRED")?;
    let publish = (|| -> Res<()> {
        for path in write_order(d) {
            replace(&f.root, path, d.old.get(path), d.new.get(path), ticket)?;
        }
        for path in paths(d) {
            if read_optional(&f.root, path)?.as_ref() != d.new.get(path) {
                return Err("STALE_STATE".into());
            }
        }
        if keep_history {
            fs::rename(&pending, dir.join(format!("{change}.json"))).map_err(err)?;
        } else {
            fs::remove_file(&pending).map_err(err)?;
        }
        Ok(())
    })();
    if let Err(e) = publish {
        recover(&f.root, dir, &d.identity)?;
        return Err(e);
    }
    Ok(change)
}

pub(super) struct Upload {
    bytes: Vec<u8>,
    index: u64,
    sealed: bool,
    project: String,
    parts: Vec<String>,
}
fn upload(f: &Folder, state: &mut Inner, cmd: &str, a: &V) -> Res<V> {
    let key = string(a, "uploadId")?;
    api::uuid(key)?;
    if state.uploads.len() >= 4 && !state.uploads.contains_key(key) {
        return Err("BUSY".into());
    }
    let x = state.uploads.entry(key.into()).or_insert_with(|| Upload {
        bytes: vec![],
        index: 0,
        sealed: false,
        project: f.id.clone(),
        parts: vec![],
    });
    if x.project != f.id || x.sealed {
        return Err("TARGET_CHANGED".into());
    }
    if cmd == "upload.part" {
        let block = STANDARD
            .decode(string(a, "data")?)
            .map_err(|_| "INVALID_REQUEST")?;
        let i = a["index"].as_u64().ok_or("INVALID_REQUEST")?;
        let hash = digest(&block);
        if i < x.index && x.parts.get(i as usize) == Some(&hash) {
            return Ok(
                json!({"uploadId":key,"nextIndex":x.index,"sealed":false,"length":x.bytes.len()}),
            );
        }
        if i != x.index || i >= 4096 {
            return Err("STALE_STATE".into());
        }
        if block.len() + x.bytes.len() > storage::MAX_REPORT as usize {
            return Err("REQUEST_TOO_LARGE".into());
        }
        x.parts.push(hash);
        x.bytes.extend(block);
        x.index += 1;
    } else {
        if a["length"] != x.bytes.len() || a["sha256"] != digest(&x.bytes) {
            return Err("INVALID_REQUEST".into());
        }
        x.sealed = true;
    }
    Ok(json!({"uploadId":key,"nextIndex":x.index,"sealed":x.sealed,"length":x.bytes.len()}))
}
fn image_paths(doc: &Document) -> Vec<PathBuf> {
    use pulldown_cmark::{Event, Parser, Tag};
    Parser::new(&doc.body)
        .filter_map(|ev| {
            let Event::Start(Tag::Image { dest_url, .. }) = ev else {
                return None;
            };
            crate::markdown::image_path(doc, &dest_url)
        })
        .collect()
}
fn verify(f: &Folder, state: &mut Inner, cmd: &str, a: &V) -> Res<V> {
    let _publisher = publisher(f)?;
    let run = string(a, "runId")?;
    api::uuid(run)?;
    if cmd == "verification.begin" {
        begin(
            f,
            run,
            a["v"].as_u64().unwrap_or(2),
            false,
            &V::Null,
            &mut state.report_version,
        )?;
        return Ok(json!({"runId":run,"state":"pending"}));
    }
    let old = catalog::report_bytes(&f.root)?;
    if old.as_deref().map(digest) != state.report_version {
        return Err("STALE_STATE".into());
    }
    let previous = parse_json(old.as_deref().ok_or("TARGET_CHANGED")?)?;
    if previous["runId"] != run {
        return Err("TARGET_CHANGED".into());
    }
    if cmd == "verification.clear" {
        let _g = storage::guarded(
            &f.root,
            Path::new(REPORT),
            old.as_deref().ok_or("TARGET_CHANGED")?,
        )
        .map_err(|_| "STALE_STATE")?;
        fs::remove_file(f.root.join(REPORT)).map_err(err)?;
        state.report_version = None;
        return Ok(json!({"state":"none"}));
    }
    let bytes = match (a.get("report"), a["uploadId"].as_str()) {
        (Some(v), None) => serde_json::to_vec(v).unwrap(),
        (None, Some(k)) => state
            .uploads
            .get(k)
            .filter(|x| x.sealed && x.project == f.id)
            .ok_or("TARGET_CHANGED")?
            .bytes
            .clone(),
        _ => return Err("INVALID_REQUEST".into()),
    };
    let r = parse_json(&bytes)?;
    if previous["state"] != "pending"
        || previous["v"] != r["v"]
        || r["runId"] != run
        || r["state"] != "complete"
    {
        return Err("TARGET_CHANGED".into());
    }
    let checked = validate_report(f, &bytes)?;
    write_report(f, &bytes, old.as_deref())?;
    state.report_version = Some(digest(&bytes));
    if let Some(k) = a["uploadId"].as_str() {
        state.uploads.remove(k);
    }
    Ok(json!({"runId":run,"state":checked.state,"issueCount":checked.issues.len()}))
}

fn read(f: &Folder, cmd: &str, a: &V) -> Res<V> {
    match cmd {
        "catalog.search" => {
            let q = a["query"].as_str().unwrap_or("").to_lowercase();
            let matches: Vec<_> = f
                .catalog
                .docs
                .iter()
                .filter(|d| {
                    matches_kind(d, &a["kind"])
                        && [&d.id, &d.name, &d.text, &d.label]
                            .iter()
                            .any(|x| x.to_lowercase().contains(&q))
                })
                .collect();
            Ok(json!({"documents":matches,"warnings":f.catalog.warnings}))
        }
        "personal.get" => Ok(f.personal()),
        "data.get" => {
            let (doc, text) = source(f, string(a, "id")?)?;
            Ok(
                json!({"document":doc,"fields":headers(&text)?,"documentVersion":version(doc,&text)}),
            )
        }
        "document.links" => {
            let (doc, _) = source(f, string(a, "documentId")?)?;
            let incoming: Vec<_> = f
                .catalog
                .docs
                .iter()
                .filter(|d| d.nodes.contains(&doc.id) || d.notes.contains(&doc.id))
                .map(|d| &d.id)
                .collect();
            Ok(
                json!({"nodes":doc.nodes,"notes":doc.notes,"incoming":incoming,"assets":image_paths(doc)}),
            )
        }
        "document.read" => {
            if a.get("range").is_some_and(|v| v != "full") {
                return Err("UNSUPPORTED_COMMAND:selection".into());
            }
            let (first, _) = source(f, string(a, "documentId")?)?;
            let mut list = vec![&first.id];
            if a["includeLinked"] == true {
                list.extend(first.notes.iter().filter(|id| {
                    !f.catalog.deleted.get(*id).is_some_and(|entry| entry.owners.contains(&first.id))
                }));
            }
            let mut docs = vec![];
            let mut size = 0;
            for id in list {
                let (d, text) = source(f, id)?;
                size += text.len();
                if size > 32 * 1024 * 1024 {
                    return Err("RESPONSE_TOO_LARGE".into());
                }
                docs.push(json!({"documentId":id,"documentVersion":version(d,&text),"content":d.body,"source":text}));
            }
            Ok(json!({"documents":docs,"nextCursor":V::Null}))
        }
        "asset.read" => {
            let (doc, _) = source(f, string(a, "documentId")?)?;
            let p = Path::new(string(a, "path")?);
            if !image_paths(doc).iter().any(|x| x == p) || storage::personal_path(&f.root.join(p)) {
                return Err("DENIED".into());
            }
            let b = storage::read(&f.root, p, 12 * 1024 * 1024).map_err(err)?;
            Ok(json!({"data":STANDARD.encode(&b),"length":b.len(),"sha256":digest(&b)}))
        }
        "model.export" => {
            if a.get("scope").is_some_and(|v| v != "all") {
                return Err("INVALID_REQUEST".into());
            }
            index_catalog(&f.catalog)?;
            let mut h = json!({});
            for doc in &f.catalog.docs {
                if doc.kind != Kind::Note {
                    let (_, raw) = source(f, &doc.id)?;
                    h[&doc.id] = headers(&raw)?;
                }
            }
            Ok(
                json!({"headers":h,"sources":inputs(&f.catalog.docs),"checks":f.catalog.report.checks}),
            )
        }
        "verification.get" => {
            let mut result = json!(f.catalog.report);
            let value = current_report(f).unwrap_or_default();
            result["runId"] = value["runId"].clone();
            if result["state"] == "complete" {
                result["report"] = value;
            }
            Ok(result)
        }
        _ => Err("UNSUPPORTED_COMMAND".into()),
    }
}
pub(super) fn execute(f: &mut Folder, base: &Path, state: &mut Inner, cmd: &str, a: &V) -> Res<V> {
    if cmd.starts_with("upload.") {
        return upload(f, state, cmd, a);
    }
    let _lock = storage::scan_guard(&f.root).map_err(err)?;
    let _pin = f.binding.as_ref().map(|b| b.pin()).transpose()?;
    let write = matches!(
        cmd,
        "change.commit"
            | "change.restore"
            | "change.apply"
            | "verification.publish"
            | "verification.begin"
            | "verification.clear"
    );
    if recover_before_scan(&f.root, base)? {
        f.catalog = catalog::Catalog::read_locked(&f.root)?;
        f.revision += 1;
    }
    if write
        || f.dirty.load(std::sync::atomic::Ordering::Acquire)
        || cmd == "verification.get"
        || cmd == "model.export"
    {
        f.catalog = catalog::Catalog::read_locked(&f.root)?;
    }
    let result = match cmd {
        "change.stage" | "change.preview" | "change.apply" => {
            let mut d = if let Some(key) = a["stageId"].as_str() {
                state
                    .drafts
                    .get(key)
                    .filter(|d| d.project == f.id)
                    .ok_or("TARGET_CHANGED")?
                    .clone()
            } else {
                stage(f, &a["operations"], &state.uploads)?
            };
            if cmd == "change.apply" {
                commit(f, base, &d, a, &mut state.report_version)
            } else {
                let id = now_id();
                let receipt = if cmd == "change.stage" {
                    json!({"stageId":id,"documentIds":d.ids})
                } else {
                    json!({"previewId":id,"documentIds":d.ids,"before":d.old,"after":d.new,"verificationRequired":d.verify})
                };
                if state.drafts.len() >= 128 {
                    return Err("BUSY".into());
                }
                d.reviewed = cmd == "change.preview";
                state.drafts.insert(id, d);
                Ok(receipt)
            }
        }
        "change.commit" => {
            let key = string(a, "previewId")?;
            let d = state.drafts.get(key).ok_or("TARGET_CHANGED")?;
            if !d.reviewed {
                return Err("TARGET_CHANGED".into());
            }
            let result = commit(f, base, d, a, &mut state.report_version);
            if result.is_ok() {
                state.drafts.retain(|_, v| v.project != f.id);
            }
            result
        }
        "change.restore" => {
            let d = inverse(f, base, string(a, "changeId")?)?;
            commit(f, base, &d, a, &mut state.report_version)
        }
        "verification.publish" | "verification.begin" | "verification.clear" => {
            verify(f, state, cmd, a)
        }
        _ => read(f, cmd, a),
    };
    if write {
        f.dirty.swap(false, std::sync::atomic::Ordering::AcqRel);
        f.catalog = catalog::Catalog::read_locked(&f.root)?;
        f.revision += 1;
    }
    result
}

fn is_image(path: &str) -> bool {
    matches!(
        path.rsplit('.')
            .next()
            .unwrap_or_default()
            .to_lowercase()
            .as_str(),
        "png" | "gif" | "jpg" | "jpeg" | "webp"
    )
}
fn linked(docs: &[Document]) -> HashSet<String> {
    docs.iter()
        .flat_map(image_paths)
        .map(|s| s.to_string_lossy().replace('\\', "/"))
        .collect()
}
fn check_assets(root: &Path, docs: &[Document], old: &Files, new: &Files) -> Res<()> {
    let refs = linked(docs);
    for name in old.keys().filter(|s| is_image(s)) {
        if new.contains_key(name) {
            continue;
        }
        let original = storage::checked_path(root, Path::new(name))
            .and_then(|p| p.canonicalize())
            .ok();
        if refs.iter().any(|link| {
            link == name
                || cfg!(windows) && link.to_lowercase() == name.to_lowercase()
                || original.as_ref().is_some_and(|source| {
                    storage::checked_path(root, Path::new(link))
                        .and_then(|p| p.canonicalize())
                        .as_ref()
                        .ok()
                        == Some(source)
                })
        }) {
            return Err(format!("BROKEN_REFERENCE:{name}"));
        }
    }
    for name in new.keys().filter(|s| is_image(s)) {
        if !refs.contains(name) {
            return Err(format!("BROKEN_REFERENCE:{name}"));
        }
    }
    for d in docs.iter().filter(|d| new.contains_key(&d.file)) {
        for p in image_paths(d) {
            if !new.contains_key(&p.to_string_lossy().replace('\\', "/"))
                && storage::checked_path(root, &p).is_err()
            {
                return Err("BROKEN_REFERENCE:image".into());
            }
        }
    }
    Ok(())
}
fn asset_op(
    f: &Folder,
    op: &V,
    uploads: &HashMap<String, Upload>,
    old: &mut Files,
    new: &mut Files,
) -> Res<()> {
    let kind = string(op, "op")?;
    let path = string(op, "path")?;
    let target = if kind == "asset.move" {
        string(op, "to")?
    } else {
        path
    };
    for key in [path, target] {
        if !is_image(key) || old.contains_key(key) || new.contains_key(key) {
            return Err("INVALID_REQUEST:path".into());
        }
        validate_path(&f.root, key)?;
    }
    if !matches!(
        kind,
        "asset.create" | "asset.update" | "asset.move" | "asset.delete"
    ) {
        return Err("INVALID_REQUEST".into());
    }
    if kind != "asset.create" {
        if !linked(&f.catalog.docs).contains(path) {
            return Err("DENIED".into());
        }
        let prior = read_optional(&f.root, path)?.ok_or("TARGET_CHANGED")?;
        if op["sha256"] != digest(&STANDARD.decode(&prior).map_err(err)?) {
            return Err("STALE_STATE".into());
        }
        old.insert(path.into(), prior);
    }
    if kind == "asset.delete" {
        return Ok(());
    }
    if kind != "asset.update" && read_optional(&f.root, target)?.is_some() {
        return Err("TARGET_CHANGED".into());
    }
    let bytes = if kind == "asset.move" {
        STANDARD.decode(&old[path]).map_err(err)?
    } else if let Some(k) = op["uploadId"].as_str() {
        uploads
            .get(k)
            .filter(|x| x.project == f.id && x.sealed)
            .ok_or("TARGET_CHANGED")?
            .bytes
            .clone()
    } else {
        STANDARD
            .decode(string(op, "data")?)
            .map_err(|_| "INVALID_REQUEST")?
    };
    let valid = match target.rsplit('.').next().unwrap().to_lowercase().as_str() {
        "png" => bytes.starts_with(b"\x89PNG\r\n\x1a\n"),
        "jpg" | "jpeg" => bytes.starts_with(b"\xff\xd8\xff"),
        "gif" => bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a"),
        "webp" => bytes.starts_with(b"RIFF") && bytes.get(8..12) == Some(b"WEBP"),
        _ => false,
    };
    if !valid || bytes.len() > 12 * 1024 * 1024 {
        return Err("INVALID_REQUEST:image".into());
    }
    new.insert(target.into(), STANDARD.encode(bytes));
    Ok(())
}
