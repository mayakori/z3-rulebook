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
            .any(|p| !p.to_string_lossy().ends_with(EXT))
    {
        return Err(io::Error::other(CONFLICT));
    }
    Ok((raw, index))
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
    let (raw, mut old) = read_index(dir, owner)?;
    let root = Location {
        base: dir.into(),
        relative: TREE.into(),
    }
    .dir(true)?
    .ok_or_else(|| io::Error::other(CONFLICT))?;
    let mut next = Inventory {
        owner: owner.into(),
        ..Inventory::default()
    };
    let mut dirs: Vec<_> = paths
        .values()
        .filter(|p| !p.as_os_str().is_empty())
        .collect();
    dirs.sort();
    for rel in dirs {
        #[cfg(windows)]
        match_case(&root, rel, &mut old)?;
        let existing = checked(&root, rel)?;
        if existing.is_none() || old.folders.contains(rel) {
            next.folders.insert(rel.clone());
        }
        Location {
            base: root.clone(),
            relative: rel.clone(),
        }
        .dir(true)?;
    }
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
        write(&dest, &file, prior.as_deref(), &contents)?;
        next.files.insert(rel, digest(&contents));
    }
    // Remove only managed preimages. Preserve external edits and unrelated
    // files, and never recursively delete a directory.
    for (rel, hash) in &old.files {
        if next.files.contains_key(rel) {
            continue;
        }
        let Some(path) = checked(&root, rel)? else {
            continue;
        };
        let bytes = storage::read(&root, rel, MAX_FILE)?;
        if std::str::from_utf8(&bytes).is_ok_and(|text| digest(text) == *hash) {
            let _guard = storage::guarded(&root, rel, &bytes)?;
            fs::remove_file(path)?;
        }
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
    let encoded = serde_json::to_string(&next)?;
    if encoded.len() as u64 > storage::MAX_REPORT {
        return Err(io::Error::other(CONFLICT));
    }
    write(dir, INDEX, raw.as_deref(), &encoded)?;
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
        if !self.files.contains_key(&Canvases) {
            if entry.is_some() {
                return Err("캔버스 항목이 없습니다.".into());
            }
            return Location {
                base: dir,
                relative: TREE.into(),
            }
            .dir(true)
            .map_err(|_| CONFLICT)?
            .ok_or_else(|| CONFLICT.into());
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
