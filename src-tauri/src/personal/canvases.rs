//! A canvas is personal view state. Only the native Explorer adapter maps
//! validated records to individual files in the bound personal directory.
use super::*;
use std::collections::HashMap;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Collection {
    version: u8,
    folders: Vec<Directory>,
    items: Vec<Canvas>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Directory {
    id: String,
    parent: String,
    name: String,
    #[serde(rename = "collapsed")]
    _collapsed: bool,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Canvas {
    id: String,
    parent: String,
    name: String,
    view: Sheet,
}

pub(super) fn valid_id(id: &str) -> bool {
    (1..=64).contains(&id.len())
        && id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_'))
}

pub(super) fn valid(value: Value) -> bool {
    let Ok(data) = serde_json::from_value::<Collection>(value) else {
        return false;
    };
    if data.version != 1 {
        return false;
    }
    let parents: HashMap<_, _> = data
        .folders
        .iter()
        .map(|folder| (folder.id.as_str(), folder.parent.as_str()))
        .collect();
    let mut ids = HashSet::new();
    let mut names = HashSet::new();
    let mut accept = |id: &str, parent: &str, name: &str| {
        valid_id(id)
            && ids.insert(id.to_owned())
            && (parent.is_empty() || parents.contains_key(parent))
            && !name.is_empty()
            && name.trim() == name
            && name.encode_utf16().count() <= 120
            && !name.chars().any(char::is_control)
            && names.insert((parent.to_owned(), name.to_lowercase()))
    };
    for folder in &data.folders {
        if !accept(&folder.id, &folder.parent, &folder.name) {
            return false;
        }
        // Flat on disk. Bound traversal even when the file contains a cycle.
        let mut link = folder.id.as_str();
        for _ in 0..64 {
            if link.is_empty() {
                break;
            }
            let Some(&parent) = parents.get(link) else {
                return false;
            };
            link = parent;
        }
        if !link.is_empty() {
            return false;
        }
    }
    data.items.iter().all(|item| {
        let sheet = &item.view;
        accept(&item.id, &item.parent, &item.name)
            && sheet.valid()
            && sheet.folded.is_empty()
            && sheet.library.groups.is_empty()
            && sheet.library.order.is_empty()
            && sheet.library.moved.is_empty()
    })
}
