//! Materialize the personal collection for Explorer. canvases.json remains
//! authoritative. The index records only the outputs this app may replace.
use super::*;
use std::collections::{BTreeSet, HashMap};

const TREE: &str = "캔버스";
const INDEX: &str = ".canvas-files-v1.json";
const EXT: &str = ".canvas.json";
const CONFLICT: &str = "캔버스 폴더를 갱신할 수 없습니다. 파일 변경이나 접근 권한을 확인하세요.";

#[derive(Default, Serialize, Deserialize, PartialEq)]
#[serde(deny_unknown_fields)]
struct Inventory {
    owner: String,
    folders: BTreeSet<PathBuf>,
    files: BTreeMap<PathBuf, String>,
    // While publishing, both the old bytes and the intended bytes are known.
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pending: BTreeMap<PathBuf, String>,
}

// A display name is always a single component. Reserve '~' for disambiguating
// substitutions, and prevent a folder from masking a canvas file.
fn component(entry: &Value, folder: bool) -> String {
    let name = entry["name"].as_str().unwrap();
    let stem = name
        .split('.')
        .next()
        .unwrap()
        .trim_end()
        .to_ascii_uppercase();
    let reserved = matches!(
        stem.as_str(),
        "CON" | "PRN" | "AUX" | "NUL" | "CONIN$" | "CONOUT$"
    ) || ["COM", "LPT"].iter().any(|prefix| {
        stem.strip_prefix(prefix)
            .is_some_and(|n| n.chars().count() == 1 && "0123456789¹²³".contains(n))
    });
    let invalid = |c: char| r#"<>:"/\|?*~"#.contains(c);
    if !reserved
        && !name.starts_with('.')
        && !name.ends_with('.')
        && !name.contains(invalid)
        && !(folder && name.to_ascii_lowercase().ends_with(EXT))
    {
        return name.to_owned();
    }
    let tag = digest(entry["id"].as_str().unwrap());
    format!("_{}~{}", name.replace(invalid, "_"), &tag[..12])
}

fn checked(root: &Path, rel: &Path) -> io::Result<Option<PathBuf>> {
    match storage::checked_path(root, rel) {
        Ok(path) => Ok(Some(path)),
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e),
    }
}

fn write(dir: &Path, name: &str, previous: Option<&str>, content: &str) -> io::Result<()> {
    match previous {
        None => transaction::publish(dir, name, content),
        Some(old) if old == content => Ok(()),
        Some(old) => storage::register(dir, Path::new(name), old.as_bytes(), content.as_bytes()),
    }
}

fn read_index(dir: &Path, owner: &str) -> io::Result<(Option<String>, Inventory)> {
    let raw = optional(dir, INDEX, storage::MAX_REPORT)?;
    let Some(text) = raw.as_deref() else {
        return Ok((None, Inventory::default()));
    };
    let index: Inventory = serde_json::from_str(text)?;
    if index.owner != owner
        || index
            .files
            .keys()
            .chain(index.pending.keys())
            .any(|p| !p.to_string_lossy().ends_with(EXT))
    {
        return Err(io::Error::other(CONFLICT));
    }
    Ok((raw, index))
}

fn actual_name(root: &Path, rel: &Path) -> io::Result<Option<PathBuf>> {
    let Some(path) = checked(root, rel)? else {
        return Ok(None);
    };
    let actual = path.canonicalize()?;
    let exact = actual
        .strip_prefix(root)
        .map_err(|_| io::Error::other(CONFLICT))?;
    if exact.to_string_lossy().to_lowercase() != rel.to_string_lossy().to_lowercase() {
        return Err(io::Error::other(CONFLICT));
    }
    Ok(Some(exact.into()))
}

fn reconcile(root: &Path, prior: Inventory) -> io::Result<Inventory> {
    // A crash can leave the case of a directory changed on disk but not in
    // the index. Never treat an alias of a live entry as an orphan.
    let mut old = Inventory {
        owner: prior.owner,
        ..Inventory::default()
    };
    for rel in prior.folders {
        if let Some(name) = actual_name(root, &rel)? {
            old.folders.insert(name);
        }
    }
    for (rel, hash) in prior.files {
        if let Some(name) = actual_name(root, &rel)? {
            old.files.insert(name, hash);
        }
    }
    for (rel, hash) in prior.pending {
        if let Some(name) = actual_name(root, &rel)? {
            let bytes = storage::read(root, &name, MAX_FILE)?;
            if std::str::from_utf8(&bytes).is_ok_and(|s| digest(s) == hash) {
                old.files.insert(name, hash);
            }
        }
    }
    Ok(old)
}

fn publish_index(dir: &Path, prior: Option<&str>, index: &Inventory) -> io::Result<String> {
    use std::io::Write;
    let encoded = serde_json::to_string(index)?;
    if encoded.len() as u64 > storage::MAX_REPORT {
        return Err(io::Error::other(CONFLICT));
    }
    // The index is private metadata, serialized by scan_guard. Never move
    // it out of the way: after interruption either complete version is valid.
    if let Some(before) = prior {
        if before != encoded {
            let mut tmp = tempfile::NamedTempFile::new_in(dir)?;
            tmp.write_all(encoded.as_bytes())?;
            tmp.as_file().sync_all()?;
            drop(storage::guarded(dir, Path::new(INDEX), before.as_bytes())?);
            tmp.persist(dir.join(INDEX)).map_err(|e| e.error)?;
        }
    } else {
        transaction::publish(dir, INDEX, &encoded)?;
    }
    Ok(encoded)
}

// Never unlink a newly placed file by its predecessor's path. Deny writes
// and renames between checking the contents and marking this handle deleted.
#[cfg(windows)]
fn remove_owned(root: &Path, rel: &Path, hash: &str) -> io::Result<()> {
    use std::io::Read;
    use std::os::windows::{fs::OpenOptionsExt, io::AsRawHandle};
    use windows::Win32::{
        Foundation::HANDLE,
        Storage::FileSystem::{
            FileDispositionInfo, SetFileInformationByHandle, DELETE, FILE_DISPOSITION_INFO,
            FILE_FLAG_OPEN_REPARSE_POINT, FILE_GENERIC_READ, FILE_SHARE_READ,
        },
    };
    let Some(path) = checked(root, rel)? else {
        return Ok(());
    };
    // Externally edited files are no longer ours. Reading first avoids
    // requesting delete access on a file open in somebody else's editor.
    if fs::metadata(&path)?.len() > MAX_FILE
        || !std::str::from_utf8(&storage::read(root, rel, MAX_FILE)?)
            .is_ok_and(|s| digest(s) == hash)
    {
        return Ok(());
    }
    let file = fs::OpenOptions::new()
        .access_mode(FILE_GENERIC_READ.0 | DELETE.0)
        .share_mode(FILE_SHARE_READ.0)
        .custom_flags(FILE_FLAG_OPEN_REPARSE_POINT.0)
        .open(&path)?;
    let metadata = file.metadata()?;
    if storage::is_link(&metadata) || !metadata.is_file() || metadata.len() > MAX_FILE {
        return Ok(());
    }
    let mut bytes = Vec::new();
    (&file).take(MAX_FILE + 1).read_to_end(&mut bytes)?;
    if !std::str::from_utf8(&bytes).is_ok_and(|s| digest(s) == hash) {
        return Ok(());
    }
    let info = FILE_DISPOSITION_INFO { DeleteFile: true };
    // SAFETY: both the file and disposition buffer live through this call.
    unsafe {
        SetFileInformationByHandle(
            HANDLE(file.as_raw_handle()),
            FileDispositionInfo,
            std::ptr::from_ref(&info).cast(),
            std::mem::size_of_val(&info) as u32,
        )?;
    }
    Ok(())
}

#[cfg(not(windows))]
fn remove_owned(root: &Path, rel: &Path, hash: &str) -> io::Result<()> {
    let Some(path) = checked(root, rel)? else {
        return Ok(());
    };
    let bytes = storage::read(root, rel, MAX_FILE)?;
    if !std::str::from_utf8(&bytes).is_ok_and(|s| digest(s) == hash) {
        return Ok(());
    }
    let staging = path.with_file_name(format!(".canvas-{}.tmp", Uuid::new_v4()));
    fs::rename(&path, &staging)?;
    if storage::guarded(root, staging.strip_prefix(root).unwrap(), &bytes).is_ok() {
        fs::remove_file(staging)
    } else {
        let mut file = tempfile::TempPath::try_from_path(&staging)?;
        file.disable_cleanup(true);
        file.persist_noclobber(path).map_err(|e| e.error)?;
        Err(io::Error::other(CONFLICT))
    }
}

// On a case-insensitive filesystem a case-only edit resolves to the same
// object. Rename that object and keep its existing children in the inventory.
#[cfg(windows)]
fn match_case(root: &Path, rel: &Path, old: &mut Inventory) -> io::Result<()> {
    let Some(target) = checked(root, rel)? else {
        return Ok(());
    };
    let actual = target.canonicalize()?;
    if actual == target {
        return Ok(());
    }
    let prior = actual
        .strip_prefix(root)
        .map_err(|_| io::Error::other(CONFLICT))?;
    if prior.parent() != rel.parent()
        || prior.to_string_lossy().to_lowercase() != rel.to_string_lossy().to_lowercase()
    {
        return Err(io::Error::other(CONFLICT));
    }
    if let Some(hash) = old.files.remove(prior) {
        let data = storage::read(root, prior, MAX_FILE)?;
        if !std::str::from_utf8(&data).is_ok_and(|s| digest(s) == hash) {
            return Err(io::Error::other(CONFLICT));
        }
        fs::rename(&actual, &target)?;
        old.files.insert(rel.into(), hash);
    } else if old.folders.contains(prior) && actual.is_dir() {
        fs::rename(&actual, &target)?;
        let rebase = |path: PathBuf| match path.strip_prefix(prior) {
            Ok(rest) if rest.as_os_str().is_empty() => rel.into(),
            Ok(rest) => rel.join(rest),
            Err(_) => path,
        };
        old.folders = std::mem::take(&mut old.folders)
            .into_iter()
            .map(rebase)
            .collect();
        old.files = std::mem::take(&mut old.files)
            .into_iter()
            .map(|(p, h)| (rebase(p), h))
            .collect();
    } else {
        return Err(io::Error::other(CONFLICT));
    }
    Ok(())
}

fn sync(dir: &Path, owner: &str, data: &Value, entry: Option<&str>) -> io::Result<PathBuf> {
    let folders = data["folders"]
        .as_array()
        .map(Vec::as_slice)
        .unwrap_or_default();
    let items = data["items"]
        .as_array()
        .map(Vec::as_slice)
        .unwrap_or_default();
    let by_id: HashMap<_, _> = folders
        .iter()
        .map(|f| (f["id"].as_str().unwrap(), f))
        .collect();
    let requested = match entry {
        None => "",
        Some(id) if by_id.contains_key(id) => id,
        Some(id) => items
            .iter()
            .find(|v| v["id"] == id)
            .and_then(|v| v["parent"].as_str())
            .ok_or_else(|| io::Error::other("목록에 없는 캔버스입니다."))?,
    };
    // The collection validator has already checked the ancestry and depth.
    let mut paths = HashMap::from([("", PathBuf::new())]);
    for &id in by_id.keys() {
        let mut chain = Vec::new();
        let mut key = id;
        while !paths.contains_key(key) {
            let node = by_id[key];
            chain.push((key, component(node, true)));
            key = node["parent"].as_str().unwrap();
        }
        let mut path = paths[key].clone();
        for (key, name) in chain.into_iter().rev() {
            path.push(name);
            paths.insert(key, path.clone());
        }
    }
    let (raw, prior) = read_index(dir, owner)?;
    let root = Location {
        base: dir.into(),
        relative: TREE.into(),
    }
    .dir(true)?
    .ok_or_else(|| io::Error::other(CONFLICT))?;
    if (raw.is_none() && fs::read_dir(&root)?.next().is_some())
        || (data.is_null()
            && (!prior.folders.is_empty() || !prior.files.is_empty() || !prior.pending.is_empty()))
    {
        return Err(io::Error::other(OWNERSHIP));
    }
    // Looking at a genuinely empty root is not a save and must not
    // reserve that data folder for a profile which has no collection.
    if data.is_null() {
        return Ok(root);
    }
    let mut old = reconcile(&root, prior)?;
    old.owner = owner.into();
    let mut next = Inventory {
        owner: owner.into(),
        ..Inventory::default()
    };
    let mut dirs: Vec<_> = paths
        .values()
        .filter(|p| !p.as_os_str().is_empty())
        .collect();
    dirs.sort();
    for &rel in &dirs {
        #[cfg(windows)]
        match_case(&root, rel, &mut old)?;
        let existing = checked(&root, rel)?;
        if existing.is_none() || old.folders.contains(rel) {
            next.folders.insert(rel.clone());
        }
    }
    let mut updates = Vec::new();
    // Check the entire collection before replacing any of its file contents.
    for item in items {
        let parent = &paths[item["parent"].as_str().unwrap()];
        let file = format!("{}{EXT}", component(item, false));
        let rel = parent.join(&file);
        #[cfg(windows)]
        match_case(&root, &rel, &mut old)?;
        let contents = json!({"version":1,"id":item["id"],"parent":item["parent"],
            "name":item["name"],"view":item["view"]})
        .to_string();
        let dest = root.join(parent);
        let prior = optional(&dest, &file, MAX_FILE)?;
        if let Some(before) = prior.as_deref() {
            if before != contents && old.files.get(&rel) != Some(&digest(before)) {
                return Err(io::Error::other(CONFLICT));
            }
        }
        let hash = digest(&contents);
        if prior.as_ref() != Some(&contents) {
            old.pending.insert(rel.clone(), hash.clone());
            updates.push((dest, file, prior, contents));
        }
        next.files.insert(rel, hash);
    }
    old.folders.extend(next.folders.iter().cloned());
    let staged = publish_index(dir, raw.as_deref(), &old)?;
    for rel in dirs {
        Location {
            base: root.clone(),
            relative: rel.clone(),
        }
        .dir(true)?;
    }
    for (dest, file, before, contents) in updates {
        write(&dest, &file, before.as_deref(), &contents)?;
    }
    // Remove only managed preimages. Preserve external edits and unrelated
    // files, and never recursively delete a directory.
    for (rel, hash) in &old.files {
        if next.files.contains_key(rel) {
            continue;
        }
        remove_owned(&root, rel, hash)?;
    }
    for rel in old
        .folders
        .iter()
        .rev()
        .filter(|rel| !next.folders.contains(*rel))
    {
        if let Some(path) = checked(&root, rel)? {
            if let Err(error) = fs::remove_dir(path) {
                if error.kind() != io::ErrorKind::DirectoryNotEmpty {
                    return Err(error);
                }
            }
        }
    }
    publish_index(dir, Some(&staged), &next)?;
    if requested.is_empty() {
        return Ok(root);
    }
    storage::checked_path(&root, &paths[requested])
}

impl Store {
    pub(crate) fn canvas_directory(&self, entry: Option<&str>) -> Result<PathBuf, String> {
        self.current()?;
        if self.blocked || self.invalid.contains(&Canvases) {
            return Err(RECOVERY.into());
        }
        let loc = if self.on_pc {
            &self.local
        } else {
            self.portable.as_ref().unwrap()
        };
        self.verify_canvas_location(loc)?;
        let dir = loc.dir(true).map_err(|_| CONFLICT)?.ok_or(CONFLICT)?;
        let _guard = storage::scan_guard(&dir).map_err(|_| CONFLICT)?;
        if transaction::pending(&dir).map_err(|_| RECOVERY)?
            || optional(&dir, Canvases.name(), MAX_FILE)
                .map_err(|_| CONFLICT)?
                .as_ref()
                != self.files.get(&Canvases)
            || (self.portable.is_some()
                && optional(&dir, Profile.name(), MAX_FILE)
                    .map_err(|_| OWNERSHIP)?
                    .as_ref()
                    != self.files.get(&Profile))
        {
            return Err(
                "저장된 캔버스 목록이 달라졌습니다. 데이터 폴더를 다시 열어 주세요.".into(),
            );
        }
        let data = self.value(Canvases);
        sync(&dir, &self.owner, &data, entry).map_err(|_| CONFLICT.into())
    }

    fn verify_canvas_location(&self, loc: &Location) -> Result<(), String> {
        if !self.on_pc {
            exclusion::ensure(&self.root).map_err(|_| RECOVERY)?;
        }
        loc.dir(false).map_err(|_| RECOVERY)?;
        Ok(())
    }
}
