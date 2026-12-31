//! Q14 uses the existing checked locations and prepare/commit protocol.
//! The main window owns the complete ordered list. No path comes from JS.
use super::*;

pub(super) struct PinStore {
    profile: Option<Uuid>,
    local: bool,
    files: Files,
    pub(super) error: Option<String>,
    pub(super) visits_damaged: bool,
    pub(super) search_damaged: bool,
    profile_ready: bool,
}

impl PinStore {
    pub(super) fn new(profile: Option<Uuid>) -> Self {
        Self {
            profile,
            local: false,
            files: Files::new(),
            error: None,
            visits_damaged: false,
            search_damaged: false,
            profile_ready: false,
        }
    }
}

fn string(value: &Value, allow_empty: bool) -> bool {
    value
        .as_str()
        .is_some_and(|v| (allow_empty || !v.trim().is_empty()) && v.len() <= 4096)
}

fn valid_item(item: &Value) -> bool {
    let Some(obj) = item.as_object() else {
        return false;
    };
    if !obj.keys().all(|k| {
        matches!(
            k.as_str(),
            "id" | "kind" | "name" | "folder" | "origin" | "point" | "lost" | "file"
        )
    }) || !string(&item["id"], false)
        || !string(&item["name"], false)
        || !string(&item["folder"], true)
        || item.get("file").is_some_and(|f| !string(f, true))
    {
        return false;
    }
    if item["kind"] != "position" {
        return matches!(
            item["kind"].as_str(),
            Some("node" | "relation" | "definition" | "note")
        ) && !obj.contains_key("point")
            && !obj.contains_key("origin")
            && !obj.contains_key("lost");
    }
    let p = &item["point"];
    string(&item["origin"], false)
        && item.get("lost").is_none_or(Value::is_boolean)
        && p.as_object()
            .is_some_and(|o| o.len() == 4 || (o.len() == 5 && o.contains_key("stamp")))
        && p.get("stamp")
            .is_none_or(|s| s.as_u64().is_some_and(|v| v <= u32::MAX as u64))
        && ["line", "column"]
            .iter()
            .all(|k| p[*k].as_u64().is_some_and(|n| (1..=8_388_608).contains(&n)))
        && string(&p["left"], true)
        && string(&p["right"], true)
        && (p["left"] != "" || p["right"] != "")
}

fn data_valid(v: &Value) -> bool {
    let (Some(folders), Some(items)) = (v["folders"].as_array(), v["items"].as_array()) else {
        return false;
    };
    if v["version"] != 1
        || v.as_object().is_none_or(|o| o.len() != 3)
        || folders.len() > 4096
        || items.len() > 32768
    {
        return false;
    }
    let mut parents = BTreeMap::new();
    let mut names = HashSet::new();
    for folder in folders {
        if folder.as_object().is_none_or(|o| o.len() != 4)
            || !string(&folder["id"], false)
            || !string(&folder["name"], false)
            || !string(&folder["parent"], true)
            || !folder["collapsed"].is_boolean()
        {
            return false;
        }
        let id = folder["id"].as_str().unwrap();
        let parent = folder["parent"].as_str().unwrap();
        if parents.insert(id, parent).is_some()
            || !names.insert((parent, folder["name"].as_str().unwrap()))
        {
            return false;
        }
    }
    for mut id in parents.keys().copied() {
        for _ in 0..32 {
            if id.is_empty() {
                break;
            }
            let Some(p) = parents.get(id) else {
                return false;
            };
            id = p;
        }
        if !id.is_empty() {
            return false;
        }
    }
    let mut seen = HashSet::new();
    items.iter().all(|item| {
        let folder = item["folder"].as_str().unwrap_or("");
        valid_item(item)
            && (folder.is_empty() || parents.contains_key(folder))
            && seen.insert((
                item["kind"].as_str(),
                item["id"].as_str(),
                item["point"]["line"].as_u64(),
                item["point"]["column"].as_u64(),
            ))
    })
}

// Both halves carry a stable cross-file ordering index. A lost half cannot
// invalidate or renumber the other one's entries merely by being opened.
pub(super) fn valid_file(slot: Slot, v: &Value) -> bool {
    if v["version"] != 1 || v.as_object().is_none_or(|o| o.len() != 3) {
        return false;
    }
    let Some(rows) = v["items"].as_array() else {
        return false;
    };
    if slot == Bookmarks && v["folders"] != json!([]) {
        return false;
    }
    let mut ranks = HashSet::new();
    let mut flat = Vec::new();
    for row in rows {
        if row.as_array().is_none_or(|a| a.len() != 2)
            || row[0]
                .as_u64()
                .is_none_or(|i| i > 32768 || !ranks.insert(i))
            || (row[1]["kind"] == "node") != (slot == Favorites)
            || !valid_item(&row[1])
        {
            return false;
        }
        let mut item = row[1].clone();
        if slot == Bookmarks {
            item["folder"] = json!("");
        }
        flat.push(item);
    }
    data_valid(&json!({"version":1,"folders":v["folders"],"items":flat}))
}

impl Store {
    pub(super) fn confirms_profile(&self, key: &str) -> bool {
        let slots: &[Slot] = match key {
            "pins" if !self.pins_read_only() => &[Favorites, Bookmarks],
            "visits" if !self.visits_read_only() => &[Visits],
            "search" if !self.search_read_only() => &[Search],
            _ => return false,
        };
        self.matches_files(&self.pin_location(self.pins.local), &self.pins.files, slots)
    }

    fn pin_location(&self, local: bool) -> Location {
        let mut loc = if local {
            self.local.clone()
        } else {
            self.portable.clone().unwrap()
        };
        if let Some(id) = self.pins.profile {
            loc.relative.push(id.to_string());
        }
        loc
    }

    fn verify_pin_dir(&self, loc: &Location, portable: bool) -> Result<(), String> {
        self.verify(loc, portable)?;
        let dir = loc.dir(false).map_err(|_| RECOVERY)?.ok_or(RECOVERY)?;
        Self::check_leaf(&dir)
    }

    fn check_leaf(dir: &Path) -> Result<(), String> {
        match fs::symlink_metadata(dir.join(".git")) {
            Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(()),
            _ => Err("즐겨찾기 저장 경로의 별도 Git 저장소를 확인하세요.".into()),
        }
    }

    fn read_pins(&mut self) -> Result<(), String> {
        self.pins.files.clear();
        self.pins.visits_damaged = false;
        self.pins.search_damaged = false;
        self.pins.local = self.portable.is_none();
        if self.portable.is_some() {
            let pc = self.pin_location(true);
            if let Some(dir) = pc.dir(false).map_err(|_| RECOVERY)? {
                Self::check_leaf(&dir)?;
                transaction::recover(&dir, &self.owner, &|| self.verify_pin_dir(&pc, false))?;
                if dir
                    .join(Profile.name())
                    .try_exists()
                    .map_err(|_| RECOVERY)?
                {
                    self.pins.local = true;
                }
            }
        }
        let loc = self.pin_location(self.pins.local);
        let Some(dir) = loc.dir(false).map_err(|_| RECOVERY)? else {
            return Ok(());
        };
        let portable = !self.pins.local;
        Self::check_leaf(&dir)?;
        // An owned portable copy can still be read after a policy change.
        // No recovery writes are made until the policy is verified.
        transaction::recover(&dir, &self.owner, &|| self.verify_pin_dir(&loc, portable))?;
        if self.pins.profile.is_some() {
            if let Some(marker) = optional(&dir, Profile.name(), MAX_FILE).map_err(|_| RECOVERY)? {
                if marker != self.owner {
                    return Err(OWNERSHIP.into());
                }
                self.pins.files.insert(Profile, marker);
            }
        }
        let mut damaged = vec![];
        for key in [Visits, Search, Favorites, Bookmarks] {
            match optional(&dir, key.name(), MAX_FILE) {
                Ok(Some(s)) if key.valid(&s, &self.owner) => {
                    if self.pins.profile.is_some() && !self.pins.files.contains_key(&Profile) {
                        return Err(OWNERSHIP.into());
                    }
                    self.pins.files.insert(key, s);
                }
                Ok(None) => (),
                _ if key == Visits => self.pins.visits_damaged = true,
                _ if key == Search => self.pins.search_damaged = true,
                _ => damaged.push(key.name()),
            }
        }
        if !damaged.is_empty() {
            self.pins.profile_ready = true;
            return Err(format!("{RECOVERY} · {}", damaged.join(", ")));
        }
        if self.pins.files.contains_key(&Favorites) != self.pins.files.contains_key(&Bookmarks) {
            self.pins.profile_ready = true;
            return Err(format!("{RECOVERY} · 즐겨찾기 파일 쌍을 확인하세요."));
        }
        Ok(())
    }
    pub(super) fn load_pins(&mut self) {
        self.pins.profile_ready = false;
        self.pins.error = self.read_pins().err();
        self.pins.profile_ready |= self.pins.error.is_none();
    }
    pub(crate) fn pins_read_only(&self) -> bool {
        self.blocked || self.pins.error.is_some()
    }
    pub(crate) fn pins(&self) -> Value {
        let mut folders = json!([]);
        let mut items = vec![];
        for key in [Favorites, Bookmarks] {
            let Some(s) = self.pins.files.get(&key) else {
                continue;
            };
            let v: Value = serde_json::from_str(s).unwrap_or_default();
            if key == Favorites {
                folders = v["folders"].clone();
            }
            for row in v["items"].as_array().into_iter().flatten() {
                items.push((row[0].as_u64(), row[1].clone()));
            }
        }
        items.sort_by_key(|row| row.0);
        let ids: HashSet<_> = folders
            .as_array()
            .unwrap()
            .iter()
            .filter_map(|f| f["id"].as_str())
            .collect();
        let rows: Vec<_> = items
            .into_iter()
            .map(|(_, mut item)| {
                if !ids.contains(item["folder"].as_str().unwrap_or("")) {
                    item["folder"] = json!("")
                }
                item
            })
            .collect();
        json!({"version":1,"folders":folders,"items":rows})
    }
    pub(super) fn save_pins(&mut self, v: Value) -> Result<Value, String> {
        if !data_valid(&v) {
            return Err(WRITE_ERROR.into());
        }
        if let Some(message) = &self.pins.error {
            // A repaired file must be opened and reviewed, never adopted as
            // the expected preimage for an older, incomplete UI snapshot.
            return Err(format!("{message} · 복구한 폴더를 다시 열어 주세요."));
        }
        let mut changes = Files::new();
        for key in [Favorites, Bookmarks] {
            let items: Vec<_> = v["items"]
                .as_array()
                .unwrap()
                .iter()
                .enumerate()
                .filter(|(_, item)| (item["kind"] == "node") == (key == Favorites))
                .collect();
            let folders = if key == Favorites {
                v["folders"].clone()
            } else {
                json!([])
            };
            changes.insert(
                key,
                json!({"version":1,"folders":folders,"items":items}).to_string(),
            );
        }
        self.save_profile_files(changes)
    }
    pub(crate) fn search(&self) -> Value {
        self.pins.files.get(&Search)
            .and_then(|text| serde_json::from_str(text).ok()).unwrap_or(Value::Null)
    }
    pub(crate) fn search_read_only(&self) -> bool {
        self.blocked || self.pins.search_damaged || !self.pins.profile_ready
    }
    pub(super) fn save_search(&mut self, value: Value) -> Result<Value, String> {
        if self.search_read_only() || !navigation::valid_search(&value) {
            return Err(format!("{RECOVERY} · search-history.json"));
        }
        self.save_profile_files(Files::from([(Search, value.to_string())]))
    }
    pub(crate) fn visits(&self) -> Value {
        self.pins.files.get(&Visits)
            .and_then(|text| serde_json::from_str(text).ok()).unwrap_or(Value::Null)
    }
    pub(crate) fn visits_read_only(&self) -> bool {
        self.blocked || self.pins.visits_damaged || !self.pins.profile_ready
    }
    pub(super) fn save_visits(&mut self, value: Value) -> Result<Value, String> {
        if self.visits_read_only() || !navigation::valid_visits(&value) {
            return Err(format!("{RECOVERY} · visit-history.json"));
        }
        self.save_profile_files(Files::from([(Visits, value.to_string())]))
    }
    // One profile marker and journal. A normal edit commits only the changed
    // record family. A fallback must move all validated preimages together.
    fn save_profile_files(&mut self, mut changes: Files) -> Result<Value, String> {
        if self.pins.profile.is_some() {
            changes.insert(Profile, self.owner.clone());
        }
        let source = self.pin_location(self.pins.local);
        let mut local = self.pins.local;
        if !local {
            if let Some(dir) = source.dir(false).map_err(|_| RECOVERY)? {
                Self::check_leaf(&dir)?;
            }
            let policy = exclusion::ensure(&self.root);
            let writable_pins = || -> io::Result<()> {
                let dir = source
                    .dir(true)?
                    .ok_or_else(|| io::Error::other(RECOVERY))?;
                Self::check_leaf(&dir).map_err(io::Error::other)?;
                for slot in changes.keys() {
                    let path = dir.join(slot.name());
                    if path.try_exists()? && fs::symlink_metadata(path)?.permissions().readonly() {
                        return Err(io::Error::other(WRITE_ERROR));
                    }
                }
                tempfile::tempfile_in(&dir).map(drop)
            };
            if self.on_pc || policy.is_err() || writable_pins().is_err() {
                if self.pins.visits_damaged || self.pins.search_damaged || self.pins.error.is_some() {
                    return Err(RECOVERY.into());
                }
                local = true;
                // Neither a later edit to the source nor an existing PC
                // snapshot may be overwritten by this migration.
                if let Some(dir) = source.dir(false).map_err(|_| RECOVERY)? {
                    Self::check_leaf(&dir)?;
                    if transaction::pending(&dir).map_err(|_| RECOVERY)? {
                        return Err(RECOVERY.into());
                    }
                    for key in [Profile, Favorites, Bookmarks, Visits, Search] {
                        if optional(&dir, key.name(), MAX_FILE)
                            .map_err(|_| RECOVERY)?
                            .as_ref()
                            != self.pins.files.get(&key)
                        {
                            return Err(RECOVERY.into());
                        }
                    }
                } else if !self.pins.files.is_empty() {
                    return Err(RECOVERY.into());
                }
                for (&key,text) in &self.pins.files {
                    changes.entry(key).or_insert_with(|| text.clone());
                }
            }
        }
        let loc = self.pin_location(local);
        let portable = !local;
        let dir = loc.dir(true).map_err(|_| WRITE_ERROR)?.ok_or(WRITE_ERROR)?;
        let verify = || self.verify_pin_dir(&loc, portable);
        verify()?;
        let empty = Files::new();
        let old = if local == self.pins.local {
            &self.pins.files
        } else {
            &empty
        };
        if transaction::pending(&dir).map_err(|_| RECOVERY)? {
            transaction::recover(&dir, &self.owner, &verify)?;
        }
        transaction::commit(&dir, &self.owner, old, &changes, verify)?;
        if local && !self.pins.local {
            self.notice = format!("{} · 개인 기록 {PC}", self.notice);
        }
        self.pins.local = local;
        self.pins.files.extend(changes);
        Ok(json!({"notice":self.notice()}))
    }
}
