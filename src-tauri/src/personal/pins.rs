//! Q14 uses the existing checked locations and prepare/commit protocol.
//! The main window owns the complete ordered list. No path comes from JS.
use super::*;

pub(super) struct PinStore {
    profile: Option<Uuid>,
    local: bool,
    files: Files,
    pub(super) error: Option<String>,
}

impl PinStore {
    pub(super) fn new(profile: Option<Uuid>) -> Self {
        Self {
            profile,
            local: false,
            files: Files::new(),
            error: None,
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
        && p.as_object().is_some_and(|o| o.len() == 4)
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

    fn read_pins(&mut self) -> Result<(), String> {
        self.pins.files.clear();
        self.pins.local = self.on_pc;
        if !self.on_pc {
            if let Some(dir) = self.pin_location(true).dir(false).map_err(|_| RECOVERY)? {
                if dir
                    .join(Profile.name())
                    .try_exists()
                    .map_err(|_| RECOVERY)?
                    || transaction::pending(&dir).map_err(|_| RECOVERY)?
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
        self.verify(&loc, portable)?;
        transaction::recover(&dir, &self.owner, &|| self.verify(&loc, portable))?;
        if self.pins.profile.is_some() {
            if let Some(marker) = optional(&dir, Profile.name(), MAX_FILE).map_err(|_| RECOVERY)? {
                if marker != self.owner {
                    return Err(OWNERSHIP.into());
                }
                self.pins.files.insert(Profile, marker);
            }
        }
        let mut damaged = vec![];
        for key in [Favorites, Bookmarks] {
            match optional(&dir, key.name(), MAX_FILE) {
                Ok(Some(s)) if key.valid(&s, &self.owner) => {
                    if self.pins.profile.is_some() && !self.pins.files.contains_key(&Profile) {
                        return Err(OWNERSHIP.into());
                    }
                    self.pins.files.insert(key, s);
                }
                Ok(None) => (),
                _ => damaged.push(key.name()),
            }
        }
        if !damaged.is_empty() {
            return Err(format!("{RECOVERY} · {}", damaged.join(", ")));
        }
        Ok(())
    }
    pub(super) fn load_pins(&mut self) {
        self.pins.error = self.read_pins().err();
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
        if self.pins.error.is_some() {
            self.load_pins();
            if let Some(message) = &self.pins.error {
                return Err(message.clone());
            }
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
        if self.pins.profile.is_some() {
            changes.insert(Profile, self.owner.clone());
        }
        let loc = self.pin_location(self.pins.local);
        let portable = !self.pins.local;
        if portable {
            exclusion::ensure(&self.root).map_err(|_| RECOVERY)?;
        }
        let dir = loc.dir(true).map_err(|_| WRITE_ERROR)?.ok_or(WRITE_ERROR)?;
        transaction::commit(&dir, &self.owner, &self.pins.files, &changes, || {
            self.verify(&loc, portable)
        })?;
        self.pins.files = changes;
        Ok(json!({"notice":self.notice()}))
    }
}
