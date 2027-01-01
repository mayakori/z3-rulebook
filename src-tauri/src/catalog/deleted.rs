//! Deletion receipts preserve labels and old edges, never content or authority.
//! In particular, a marker's display path is never used to read or write a file.
use super::*;
use serde::Deserialize;
use std::fs;

pub(crate) const DIR: &str = ".gamerules/deleted-notes";
const INVALID: &str = "세부 문서 삭제 기록을 확인할 수 없습니다.";

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub(crate) struct DeletedNote {
    pub id: String,
    pub name: String,
    pub file: String,
    pub owners: Vec<String>,
    pub children: Vec<String>,
    pub hidden_in: Option<String>,
    pub tab_owner: Option<String>,
    pub tab_order: u64,
    pub from_inline: bool,
    // A cleared inline body must not transfer its old positions to another
    // document which happened to use the legacy owner field.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub suppressed_legacy: Vec<String>,
}

impl DeletedNote {
    pub fn new(catalog: &Catalog, source: &Document, root: &str) -> Self {
        let mut owners: Vec<_> = catalog.docs.iter().filter(|d| d.notes.contains(&source.id))
            .map(|d| d.id.clone()).collect();
        // A still-independent child can be deleted after its parent. Preserve
        // only an edge recorded by that parent's own committed deletion.
        if let Some(parent) = &source.tab_owner {
            if catalog.deleted.get(parent).is_some_and(|d| d.children.contains(&source.id)) {
                owners.push(parent.clone());
            }
        }
        Self {
            id: source.id.clone(),
            name: source.name.clone(),
            file: source.file.clone(),
            owners,
            children: catalog.docs.iter().filter(|d| d.tab_owner.as_ref() == Some(&source.id))
                .map(|d| d.id.clone()).collect(),
            hidden_in: (root != source.id).then(|| root.to_owned()),
            tab_owner: source.tab_owner.clone(),
            tab_order: source.tab_order,
            from_inline: source.from_inline,
            suppressed_legacy: catalog.docs.iter().filter(|d| {
                source.kind != Kind::Note && d.from_inline && d.tab_owner.as_ref() == Some(&source.id)
            }).map(|d| d.id.clone()).collect(),
        }
    }

    pub fn path(&self) -> String {
        format!("{DIR}/{}.json", digest(&self.id))
    }

    pub fn validate(&self) -> Result<(), String> {
        if self.id.trim().is_empty() || self.name.trim().is_empty()
            || self.file.contains([':', '\\', '\0'])
            || self.file.split('/').any(|part| part.is_empty() || part == "." || part == "..")
            || !self.file.to_ascii_lowercase().ends_with(".md")
            || self.tab_owner.iter().chain(&self.hidden_in).any(|id| !self.owners.contains(id))
        {
            return Err(INVALID.into());
        }
        Ok(())
    }
}

// The transaction journal has exactly one extra path form. External requests
// still go through the CLI path checker, which rejects hidden directories.
pub(crate) fn marker_path(path: &str) -> bool {
    path.strip_prefix(DIR)
        .and_then(|s| s.strip_prefix('/'))
        .and_then(|s| s.strip_suffix(".json"))
        .is_some_and(|s| s.len() == 64 && s.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f')))
}

pub(super) fn read(root: &Path) -> Result<BTreeMap<String, DeletedNote>, String> {
    let mut entries = BTreeMap::new();
    let dir = match storage::checked_path(root, Path::new(DIR)) {
        Ok(dir) => dir,
        Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(entries),
        Err(_) => return Err(INVALID.into()),
    };
    for entry in fs::read_dir(dir).map_err(|_| INVALID)? {
        let name = entry.map_err(|_| INVALID)?.file_name();
        let rel = format!("{DIR}/{}", name.to_string_lossy());
        if !marker_path(&rel) {
            continue;
        }
        let bytes = storage::read(root, Path::new(&rel), MAX_MD).map_err(|_| INVALID)?;
        let marker: DeletedNote = serde_json::from_slice(&bytes).map_err(|_| INVALID)?;
        marker.validate()?;
        if marker.path() != rel {
            return Err(INVALID.into());
        }
        entries.insert(marker.id.clone(), marker);
    }
    Ok(entries)
}
