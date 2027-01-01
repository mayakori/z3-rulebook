//! Personal state is bound by native code to an already chosen folder.
//! The webview supplies only the current project token and a typed change.
mod canvases;
mod canvas_files;
mod exclusion;
mod navigation;
mod pins;
pub(crate) mod transaction;

use crate::{catalog::digest, storage};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    collections::{BTreeMap, HashSet},
    fs, io,
    path::{Path, PathBuf},
};
use uuid::Uuid;

const MAX_FILE: u64 = 4 * 1024 * 1024;
const RECOVERY: &str = "설정 복구 필요";
const WRITE_ERROR: &str = "개인 설정을 저장할 수 없습니다.";
const PC: &str = "이 PC에만 저장";
const OWNERSHIP: &str = "설정 복구 필요 · 기존 개인 설정의 프로필을 확인해 주세요.";
type Files = BTreeMap<Slot, String>;

fn optional(dir: &Path, name: &str, limit: u64) -> io::Result<Option<String>> {
    match storage::read(dir, Path::new(name), limit) {
        Ok(bytes) => String::from_utf8(bytes).map(Some).map_err(io::Error::other),
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e),
    }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Sheet {
    version: u8,
    placed: Vec<String>,
    hidden: Vec<String>,
    selected: Option<String>,
    mark: Option<String>,
    selection: Option<Selection>,
    folded: Vec<String>,
    #[serde(default)]
    library: Library,
    #[serde(default)]
    expanded: Vec<String>,
    #[serde(default)]
    companions: Vec<String>,
    board: Board,
}

// Older v1 sheets have no custom order. Entries may be dormant while a
// document is missing or its ID conflicts, independently of the canvas.
#[derive(Default, Deserialize)]
#[serde(deny_unknown_fields)]
struct Library {
    groups: Vec<String>,
    order: Vec<String>,
    moved: Vec<(String, String)>,
}

impl Library {
    fn valid(&self) -> bool {
        let groups: HashSet<_> = self.groups.iter().collect();
        let ids: HashSet<_> = self.order.iter().collect();
        let mut moved = HashSet::new();
        groups.len() == self.groups.len()
            && ids.len() == self.order.len()
            && self.groups.iter().chain(&self.order).all(|s| !s.is_empty())
            && self
                .moved
                .iter()
                .all(|(id, key)| ids.contains(id) && groups.contains(key) && moved.insert(id))
    }
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Selection {
    nodes: Vec<String>,
    claims: Vec<String>,
    direct: Option<String>,
    anchor: Option<String>,
}
impl Selection {
    fn valid(&self, sheet: &Sheet, placed: &HashSet<&String>) -> bool {
        let nodes: HashSet<_> = self.nodes.iter().collect();
        let claims: HashSet<_> = self.claims.iter().collect();
        nodes.len() == self.nodes.len()
            && nodes.is_subset(placed)
            && claims.len() == self.claims.len()
            && self
                .anchor
                .as_ref()
                .is_none_or(|s| !s.is_empty() && !placed.contains(s))
            && claims.iter().all(|s| !s.is_empty() && !placed.contains(*s))
            && sheet
                .selected
                .as_ref()
                .map_or(nodes.is_empty(), |s| nodes.contains(s))
            && sheet
                .mark
                .as_ref()
                .map_or(claims.is_empty(), |s| claims.contains(s))
            && self
                .direct
                .as_ref()
                .is_none_or(|id| Some(id) == sheet.selected.as_ref())
    }
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Board {
    positions: Vec<(String, Point)>,
    #[serde(default)]
    labels: Vec<(String, Point)>,
    bounds: Option<Bounds>,
    camera: Camera,
    #[serde(rename = "fitted")]
    _fitted: bool,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Bounds {
    left: f64,
    right: f64,
    top: f64,
    bottom: f64,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Point {
    x: f64,
    y: f64,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Camera {
    x: f64,
    y: f64,
    z: f64,
}

impl Sheet {
    fn valid(&self) -> bool {
        let placed: HashSet<_> = self.placed.iter().collect();
        let mut origins = HashSet::new();
        let all: HashSet<_> = self.placed.iter().chain(&self.hidden).collect();
        let positions: HashSet<_> = self.board.positions.iter().map(|(id, _)| id).collect();
        let camera = &self.board.camera;
        let valid_point = |x: f64, y: f64| x.abs() <= 1e8 && y.abs() <= 1e8;
        let mut labels = HashSet::new();
        self.version == 1
            && all.len() == self.placed.len() + self.hidden.len()
            && all.iter().all(|s| !s.is_empty())
            && positions.len() == self.board.positions.len()
            && placed.is_subset(&positions)
            && positions.is_subset(&all)
            && self.selected.as_ref().is_none_or(|s| placed.contains(s))
            && match &self.selection {
                Some(selection) => selection.valid(self, &placed),
                None => self
                    .mark
                    .as_ref()
                    .is_none_or(|s| !s.is_empty() && self.selected.is_some()),
            }
            && self
                .board
                .labels
                .iter()
                .all(|(id, p)| !id.is_empty() && labels.insert(id) && valid_point(p.x, p.y))
            && self.board.bounds.as_ref().is_none_or(|b| {
                b.left < b.right
                    && b.top < b.bottom
                    && valid_point(b.left, b.top)
                    && valid_point(b.right, b.bottom)
            })
            && self.folded.iter().all(|s| !s.is_empty())
            && self.library.valid()
            && self
                .expanded
                .iter()
                .chain(&self.companions)
                .all(|id| placed.contains(id) && origins.insert(id))
            && self
                .board
                .positions
                .iter()
                .all(|(_, p)| valid_point(p.x, p.y))
            && valid_point(camera.x, camera.y)
            && (0.04..=3.).contains(&camera.z)
    }
}
fn zoom(n: u64) -> bool {
    (50..=200).contains(&n) && n % 10 == 0
}

#[derive(Deserialize, Serialize, Default)]
#[serde(rename_all = "lowercase")]
enum Theme {
    #[default]
    System,
    Light,
    Dark,
}

#[derive(Deserialize, Serialize, Default)]
enum Font {
    #[default]
    #[serde(rename = "Noto Sans KR")]
    Noto,
    #[serde(rename = "Malgun Gothic")]
    Malgun,
    Gulim,
    #[serde(rename = "Segoe UI")]
    Segoe,
}

// These typed fields share settings.json with appZoom, which has a
// separate owner in development builds.
#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Appearance {
    theme: Theme,
    font: Font,
    size: u8,
    snap_distance: u8,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    tray: bool,
    #[serde(default = "snap_default", skip_serializing_if = "snap_enabled")]
    snapping: bool,
}

fn snap_default() -> bool { true }
fn snap_enabled(value: &bool) -> bool { *value }

impl Default for Appearance {
    fn default() -> Self {
        Self { theme: Theme::System, font: Font::Noto, size: 14, snap_distance: 12, tray: false, snapping: true }
    }
}

impl Appearance {
    fn valid(&self) -> bool {
        (8..=36).contains(&self.size) && self.size.is_multiple_of(2)
            && (1..=100).contains(&self.snap_distance)
    }
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct DocumentTheme {
    theme: String,
    palette: String,
    highlight: String,
    files: Vec<ThemeFile>,
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct ThemeFile {
    name: String,
    css: String,
}

impl DocumentTheme {
    fn valid(&self) -> bool {
        let selected = self.theme.as_str();
        (matches!(selected, "rulegraph" | "blue-topaz")
            || (1..=self.files.len()).any(|i| selected == format!("file-{i}")))
            && matches!(self.palette.as_str(), "indigo" | "teal" | "violet")
            && (self.highlight == "theme" || matches!(self.highlight.as_bytes(), [b'0'..=b'8']))
            && self.files.len() <= 32
            && self.files.iter().all(|f| {
                !f.name.trim().is_empty() && f.name.len() <= 1024
                    && !f.name.chars().any(char::is_control)
                    && !f.css.trim().is_empty() && !f.css.contains('\0')
            })
            && serde_json::to_vec(&self.files).is_ok_and(|v| v.len() <= 3 * 1024 * 1024)
    }
}

#[derive(Deserialize, Clone, Copy)]
#[serde(rename_all = "lowercase")]
pub enum WidthField {
    Panel,
    Document,
}

#[derive(Serialize, Deserialize, PartialEq, Eq, PartialOrd, Ord, Clone, Copy)]
enum Slot {
    Profile,
    Settings,
    Keybindings,
    Workspace,
    Favorites,
    Bookmarks,
    Visits,
    Canvases,
    Search,
}
use Slot::*;
const SLOTS: [Slot; 5] = [Profile, Settings, Keybindings, Workspace, Canvases];
impl Slot {
    fn name(self) -> &'static str {
        match self {
            Profile => ".profile.json",
            Settings => "settings.json",
            Keybindings => "keybindings.json",
            Workspace => "workspace.json",
            Favorites => "favorites.json",
            Bookmarks => "bookmarks.json",
            Visits => "visit-history.json",
            Canvases => "canvases.json",
            Search => "search-history.json",
        }
    }
    fn valid(self, text: &str, owner: &str) -> bool {
        if text.len() as u64 > MAX_FILE {
            return false;
        }
        let Ok(v) = serde_json::from_str::<Value>(text) else {
            return false;
        };
        match self {
            Profile => text == owner,
            Settings => {
                v.is_object()
                    && v["version"] == 1
                    && v.get("appearance").is_none_or(|a| {
                        serde_json::from_value::<Appearance>(a.clone()).is_ok_and(|a| a.valid())
                    })
                    && v.get("documentTheme").is_none_or(|t| {
                        serde_json::from_value::<DocumentTheme>(t.clone()).is_ok_and(|t| t.valid())
                    })
                    && v.get("appZoom")
                        .is_none_or(|p| p.as_u64().is_some_and(zoom))
            }
            Keybindings => v.is_array(), // F05 owns key syntax, defaults and conflict resolution.
            Workspace => navigation::valid_workspace(v),
            Visits => navigation::valid_visits(&v),
            Canvases => canvases::valid(v),
            Search => navigation::valid_search(&v),
            Favorites | Bookmarks => pins::valid_file(self, &v),
        }
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Change {
    Canvases(Value),
    Workspace(Value),
    #[serde(skip)]
    ReaderWidth(WidthField, Option<u32>),
    DocumentTheme(DocumentTheme),
    AppZoom(u16),
    Appearance(Appearance),
    Keybindings(Vec<Value>),
    Pins(Value),
    Visits(Value),
    Search(Value),
}

// The component path is native and fixed. Never recursively create a missing
// data root, or allow a junction on the way to the personal directory.
#[derive(Clone)]
struct Location {
    base: PathBuf,
    relative: PathBuf,
}
impl Location {
    fn dir(&self, create: bool) -> io::Result<Option<PathBuf>> {
        if self.base.canonicalize()? != self.base
            || storage::is_link(&fs::symlink_metadata(&self.base)?)
        {
            return Err(io::Error::other(RECOVERY));
        }
        let mut path = self.base.clone();
        for part in self.relative.iter() {
            path.push(part);
            if !path.try_exists()? {
                if !create {
                    return Ok(None);
                }
                fs::create_dir(&path)?;
            }
            let meta = fs::symlink_metadata(&path)?;
            if !meta.is_dir() || storage::is_link(&meta) || path.canonicalize()? != path {
                return Err(io::Error::other(RECOVERY));
            }
        }
        Ok(Some(path))
    }
}

pub(crate) fn identity(root: &Path) -> io::Result<String> {
    if root.canonicalize()? != root || !root.is_dir() {
        return Err(io::Error::other(RECOVERY));
    }
    #[cfg(windows)]
    let key = {
        use std::os::windows::{fs::OpenOptionsExt, io::AsRawHandle};
        use windows::Win32::{
            Foundation::HANDLE,
            Storage::FileSystem::{
                GetFileInformationByHandle, BY_HANDLE_FILE_INFORMATION, FILE_FLAG_BACKUP_SEMANTICS,
            },
        };
        let file = fs::OpenOptions::new()
            .access_mode(0)
            .custom_flags(FILE_FLAG_BACKUP_SEMANTICS.0)
            .open(root)?;
        let mut info = BY_HANDLE_FILE_INFORMATION::default();
        // SAFETY: file owns the directory handle and info is valid for the call.
        unsafe {
            GetFileInformationByHandle(HANDLE(file.as_raw_handle()), &mut info)?;
        }
        format!(
            "{}:{}:{}",
            info.dwVolumeSerialNumber, info.nFileIndexHigh, info.nFileIndexLow
        )
    };
    #[cfg(unix)]
    let key = {
        use std::os::unix::fs::MetadataExt;
        let m = root.metadata()?;
        format!("{}:{}", m.dev(), m.ino())
    };
    Ok(digest(&format!("{root:?}/{key}")))
}

pub struct Store {
    settings_only: bool,
    pins: pins::PinStore,
    // Project-scoped sequence. Recreating the same bytes does not make
    // older requests valid again.
    canvas_generation: u64,
    canvas_files_warning: bool,
    root: PathBuf,
    identity: String,
    owner: String,
    portable: Option<Location>,
    local: Location,
    on_pc: bool,
    files: Files,
    invalid: Vec<Slot>,
    notice: String,
    blocked: bool,
}
impl Store {
    pub fn development(root: &Path, data: &Path) -> Self {
        Self::open(root, None, data, false)
    }
    // F04 obtains the installed profile lock and supplies its existing machine directory.
    pub fn installed(root: &Path, id: Uuid, profile_dir: &Path) -> Self {
        Self::open(root, Some(id), profile_dir, false)
    }
    pub fn local_settings(root: &Path, base: &Path) -> Result<Self, String> {
        let _guard = storage::scan_guard(base).map_err(|_| RECOVERY)?;
        Ok(Self::open(root, None, base, true))
    }
    fn open(root: &Path, id: Option<Uuid>, base: &Path, settings_only: bool) -> Self {
        let key = identity(root).unwrap_or_default();
        // Bind a portable copy and its PC fallback to the same confirmed folder.
        // Q18 has no migration decision. Never claim a copy by path alone.
        let owner = id
            .map(|id| {
                json!({
                    "version":1, "profileId":id.to_string(), "directory":key
                })
                .to_string()
            })
            .unwrap_or_else(|| key.clone());
        let mut relative = PathBuf::from(if settings_only { "folder-settings" } else { "personal" });
        if id.is_none() {
            relative.push(&key);
        }
        let mut s = Self {
            settings_only,
            pins: pins::PinStore::new(id),
            canvas_generation: 0,
            canvas_files_warning: false,
            root: root.into(),
            identity: key,
            owner,
            portable: id.map(|_| Location {
                base: root.into(),
                relative: ".gamerules/personal".into(),
            }),
            local: Location {
                base: base.into(),
                relative,
            },
            on_pc: id.is_none(),
            files: Files::new(),
            invalid: vec![],
            notice: String::new(),
            blocked: false,
        };
        if let Err(reason) = s.load() {
            s.blocked = true;
            s.files.clear();
            s.notice = reason;
        } else if !settings_only {
            s.load_pins();
        }
        s
    }
    pub(crate) fn current(&self) -> Result<(), String> {
        if self.identity.is_empty() || identity(&self.root).map_err(|_| RECOVERY)? != self.identity
        {
            Err("데이터 폴더를 다시 확인해 주세요.".into())
        } else {
            Ok(())
        }
    }
    fn verify(&self, loc: &Location, portable: bool) -> Result<(), String> {
        self.current()?;
        if portable {
            exclusion::ensure(&self.root).map_err(|_| RECOVERY)?;
        }
        loc.dir(false).map_err(|_| RECOVERY)?.ok_or(RECOVERY)?;
        Ok(())
    }
    fn resume(&mut self, loc: &Location, portable: bool) -> Result<bool, String> {
        let Some(dir) = loc.dir(false).map_err(|_| RECOVERY)? else {
            return Ok(false);
        };
        if let Some(status) =
            transaction::recover(&dir, &self.owner, &|| self.verify(loc, portable))?
        {
            self.notice = if status {
                "저장됨"
            } else {
                "중단된 저장 복구됨"
            }
            .into();
        }
        let owner = optional(&dir, Profile.name(), MAX_FILE).map_err(|_| RECOVERY)?;
        if owner
            .as_ref()
            .is_some_and(|s| !Profile.valid(s, &self.owner))
        {
            return Err(OWNERSHIP.into());
        }
        let mut any = false;
        for key in [Workspace, Settings, Keybindings, Canvases] {
            if dir.join(key.name()).try_exists().map_err(|_| RECOVERY)? {
                any = true;
                break;
            }
        }
        if any && self.portable.is_some() && owner.is_none() {
            return Err(OWNERSHIP.into());
        }
        Ok(any)
    }
    fn read_files(&mut self, loc: &Location) -> Result<(), String> {
        let Some(dir) = loc.dir(false).map_err(|_| RECOVERY)? else {
            return Ok(());
        };
        for key in SLOTS {
            if self.settings_only && !matches!(key, Settings | Keybindings) { continue; }
            match optional(&dir, key.name(), MAX_FILE) {
                Ok(Some(text)) if key.valid(&text, &self.owner) => {
                    self.files.insert(key, text);
                }
                Ok(None) => (),
                _ if key == Profile => return Err(OWNERSHIP.into()),
                _ => self.invalid.push(key),
            }
        }
        Ok(())
    }
    fn fallback(&mut self, why: &str) {
        self.on_pc = true;
        let reason = if why == exclusion::UNWRITABLE {
            why.into()
        } else {
            format!("{why} · {PC}")
        };
        self.notice = format!("{} {reason}", self.notice).trim().into();
    }
    fn load(&mut self) -> Result<(), String> {
        self.current()?;
        let pc = self.local.clone();
        let Some(data) = self.portable.clone() else {
            self.resume(&pc, false)?;
            return self.read_files(&pc);
        };
        let has_pc = match pc.dir(false) {
            Ok(Some(_)) => self.resume(&pc, false)?,
            Ok(None) => false,
            Err(_) if pc.base.join(&pc.relative).is_file() => false,
            Err(_) => return Err(RECOVERY.into()),
        };
        let mut policy = exclusion::ensure(&self.root);
        let path = data.base.join(&data.relative);
        let has_data = if data.dir(false).is_err() {
            policy = Err(exclusion::UNWRITABLE.into());
            false
        } else if policy.is_err()
            && !path
                .join(Profile.name())
                .try_exists()
                .map_err(|_| RECOVERY)?
            && !path
                .join(".pending.json")
                .try_exists()
                .map_err(|_| RECOVERY)?
        {
            // An unowned, already tracked file isn't a migration source.
            false
        } else {
            self.resume(&data, true)?
        };
        if has_pc {
            self.on_pc = true;
            self.notice = match policy {
                Err(reason) => format!("{} {reason} · {PC}", self.notice),
                Ok(()) => format!("{} {PC}", self.notice),
            };
            return self.read_files(&pc);
        }
        if has_data {
            self.read_files(&data)?;
        }
        if let Err(reason) = policy {
            self.fallback(&reason);
        } else if writable(&data).is_err() {
            self.fallback(exclusion::UNWRITABLE);
        }
        Ok(())
    }
    fn value(&self, key: Slot) -> Value {
        self.files
            .get(&key)
            .and_then(|s| serde_json::from_str(s).ok())
            .unwrap_or_default()
    }
    // A lost IPC reply is ambiguous. Only attest bytes still present at the
    // active location, never an old view or a pending replacement.
    pub(crate) fn confirms(&self, key: &str) -> bool {
        if self.blocked || self.current().is_err() {
            return false;
        }
        let slot = match key {
            "appZoom" | "appearance" | "documentTheme" => Settings,
            "workspace" => Workspace,
            "keybindings" => Keybindings,
            _ => return self.confirms_profile(key),
        };
        let location = if self.on_pc {
            &self.local
        } else {
            self.portable.as_ref().unwrap()
        };
        self.matches_files(location, &self.files, &[slot])
    }

    fn matches_files(&self, location: &Location, files: &Files, slots: &[Slot]) -> bool {
        let Ok(Some(dir)) = location.dir(false) else {
            return false;
        };
        let matches = |slot: Slot| {
            files.get(&slot).is_some_and(|expected| {
                optional(&dir, slot.name(), MAX_FILE)
                    .is_ok_and(|actual| actual.as_ref() == Some(expected))
            })
        };
        matches!(transaction::pending(&dir), Ok(false))
            && (self.portable.is_none() || matches(Profile))
            && slots.iter().copied().all(matches)
            && matches!(transaction::pending(&dir), Ok(false))
    }

    fn notice(&self) -> String {
        let mut notice = self.notice.trim().to_owned();
        if self.canvas_files_warning {
            notice = format!("{notice} 캔버스는 저장됐지만 탐색기 파일 갱신에 실패했습니다.").trim().into();
        }
        if self.pins.visits_damaged {
            notice = format!("{notice} {RECOVERY} · visit-history.json").trim().into();
        }
        if self.pins.search_damaged {
            notice = format!("{notice} {RECOVERY} · search-history.json").trim().into();
        }
        if let Some(error) = &self.pins.error {
            notice = format!("{notice} {error}").trim().into();
        }
        if self.invalid.is_empty() {
            return notice;
        }
        let names = self
            .invalid
            .iter()
            .map(|k| k.name())
            .collect::<Vec<_>>()
            .join(", ");
        format!("{RECOVERY} · {names} {notice}")
    }
    fn canvas_revision(&self) -> Value {
        json!(self.files.get(&Canvases).map(|text| {
            format!("{}-{}", self.canvas_generation, digest(text))
        }))
    }
    pub fn view(&self) -> Value {
        let (workspace, widths) = navigation::split_workspace(self.value(Workspace));
        let settings = self.value(Settings);
        let mut value = json!({
            "workspace":workspace,
            "readerWidths":widths,
            "canvases":self.value(Canvases),
            "canvasRevision":self.canvas_revision(),
            "canvasesReadOnly":self.invalid.contains(&Canvases) || self.blocked,
            "keybindings":self.value(Keybindings),
            "documentTheme":settings.get("documentTheme").cloned().unwrap_or_else(|| json!({
                "theme":"rulegraph", "palette":"indigo", "highlight":"theme", "files":[]
            })),
            "appearance":settings.get("appearance").cloned()
                .unwrap_or_else(|| json!(Appearance::default())),
            "notice":self.notice(),
        });
        if self.settings_only {
            value["settingsOnly"] = json!(true);
            value["available"] = json!(false);
        }
        if self.portable.is_some() || self.settings_only {
            value["appZoom"] = json!(settings["appZoom"].as_u64().unwrap_or(100));
        }
        value
    }
    pub(crate) fn save_reader_width(&mut self, field: WidthField, value: Option<u32>) -> Result<Value, String> {
        self.save(Change::ReaderWidth(field, value))?;
        // The full view can include megabytes of theme CSS unrelated to sizing.
        Ok(self.value(Workspace)["readerWidths"].take())
    }
    pub(crate) fn can_import(&self, source: &Self) -> bool {
        self.settings_only == source.settings_only && self.identity != source.identity && !self.blocked && !source.blocked
            && self.portable.is_some() == source.portable.is_some()
            && (self.portable.is_some() || self.local.base == source.local.base)
            && [Settings, Keybindings].iter().all(|key|
                !self.invalid.contains(key) && !source.invalid.contains(key))
    }

    // Read the source without running recovery or creating missing files.
    fn check_source(&self) -> Result<(), String> {
        self.current()?;
        let loc = if self.on_pc { &self.local } else { self.portable.as_ref().unwrap() };
        let dir = loc.dir(false).map_err(|_| RECOVERY)?;
        if let Some(dir) = dir {
            if transaction::pending(&dir).map_err(|_| RECOVERY)? { return Err(RECOVERY.into()); }
            for key in [Profile, Settings, Keybindings] {
                if optional(&dir, key.name(), MAX_FILE).map_err(|_| RECOVERY)?.as_ref()
                    != self.files.get(&key) {
                    return Err("직전 폴더의 설정이 변경되었습니다.".into());
                }
            }
        } else if !self.files.is_empty() {
            return Err(RECOVERY.into());
        }
        Ok(())
    }

    pub(crate) fn import_from(&mut self, source: &Self) -> Result<(), String> {
        if !self.can_import(source) { return Err(RECOVERY.into()); }
        let _guard = self.settings_only.then(|| storage::scan_guard(&self.local.base))
            .transpose().map_err(|_| RECOVERY)?;
        source.check_source()?;
        let mut settings = self.value(Settings);
        if settings.is_null() { settings = json!({"version":1}); }
        let mut view = source.view();
        settings["appearance"] = view["appearance"].clone();
        settings["documentTheme"] = view["documentTheme"].take();
        if self.settings_only || self.portable.is_some() { settings["appZoom"] = view["appZoom"].clone(); }
        let keys = source.files.get(&Keybindings).cloned().unwrap_or_else(|| "[]".into());
        self.commit_changes(Files::from([(Settings,settings.to_string()),(Keybindings,keys)]), Some(source))?;
        Ok(())
    }

    pub fn save(&mut self, change: Change) -> Result<Value, String> {
        if self.settings_only && !matches!(&change,
            Change::Keybindings(_) | Change::Appearance(_) | Change::DocumentTheme(_) | Change::AppZoom(_)
        ) {
            return Err(WRITE_ERROR.into());
        }
        let _guard = self.settings_only.then(|| storage::scan_guard(&self.local.base))
            .transpose().map_err(|_| RECOVERY)?;
        self.current()?;
        let active = if self.on_pc {
            &self.local
        } else {
            self.portable.as_ref().unwrap()
        };
        let interrupted = match active.dir(false) {
            Ok(Some(dir)) => transaction::pending(&dir).map_err(|_| RECOVERY)?,
            _ => false,
        };
        if self.blocked || interrupted {
            self.files.clear();
            self.invalid.clear();
            self.notice.clear();
            self.on_pc = self.portable.is_none();
            if let Err(reason) = self.load() {
                self.blocked = true;
                self.files.clear();
                self.notice = reason.clone();
                return Err(reason);
            }
            self.blocked = false;
            if !self.settings_only { self.load_pins(); }
        }
        // Two installed sessions can open the same folder. Under the shared
        // lock, apply only this zoom edit to the latest valid settings. Never
        // treat deletion or damaged bytes as a new baseline.
        if self.settings_only && matches!(change, Change::AppZoom(_)) {
            let dir = self.local.dir(false).map_err(|_| RECOVERY)?;
            let latest = dir.as_ref()
                .map(|dir| optional(dir, Settings.name(), MAX_FILE))
                .transpose().map_err(|_| RECOVERY)?.flatten();
            match latest {
                Some(text) if Settings.valid(&text, &self.owner) => {
                    self.files.insert(Settings, text);
                }
                None if !self.files.contains_key(&Settings) => {}
                _ => return Err(RECOVERY.into()),
            }
        }
        let mut advance_canvas = false;
        let (key, value) = match change {
            Change::Canvases(mut v) => {
                let fields = v.as_object_mut().ok_or(WRITE_ERROR)?;
                let expected = fields.remove("ifMatch").unwrap_or(Value::Null);
                let check_only = match fields.remove("checkOnly") {
                    Some(Value::Bool(yes)) => yes,
                    None => false,
                    _ => return Err(WRITE_ERROR.into()),
                };
                // A project token outlives multiple updates of the same list.
                // A lost acknowledgement may retry the exact current contents.
                let revision = self.canvas_revision();
                let already_saved = v == self.value(Canvases);
                if expected != revision && !already_saved {
                    return Err("캔버스 목록이 변경되었습니다. 현재 작업을 유지합니다.".into());
                }
                // Reconcile a lost acknowledgement without applying the
                // earlier snapshot again in front of a newer queued edit.
                if check_only {
                    return Ok(json!({"canvasRevision":revision, "notice":self.notice()}));
                }
                // Identical retries still check the actual file in commit(),
                // but must not invalidate the last acknowledged revision.
                advance_canvas = !already_saved;
                (Canvases, v)
            }
            Change::Pins(v) => return self.save_pins(v),
            Change::Visits(v) => return self.save_visits(v),
            Change::Search(v) => return self.save_search(v),
            Change::Workspace(mut v) => {
                // The main sheet snapshot can predate a resize in another window.
                // Only the dedicated reader command can replace a saved width.
                if !v.is_object() || v.get("readerWidths").is_some() || !navigation::valid_workspace(v.clone()) {
                    return Err(RECOVERY.into());
                }
                if let Some(widths) = self.value(Workspace).get("readerWidths") {
                    v["readerWidths"] = widths.clone();
                }
                (Workspace, v)
            }
            Change::ReaderWidth(field, value) => {
                let mut v = self.value(Workspace);
                navigation::patch_width(&mut v, field, value)?;
                (Workspace, v)
            }
            Change::DocumentTheme(theme) => {
                if !theme.valid() {
                    return Err(WRITE_ERROR.into());
                }
                let mut v = self.value(Settings);
                if v.is_null() {
                    v = json!({"version":1});
                }
                v["documentTheme"] = json!(theme);
                (Settings, v)
            }
            Change::Appearance(appearance) => {
                if !appearance.valid() {
                    return Err(WRITE_ERROR.into());
                }
                let mut v = self.value(Settings);
                if v.is_null() {
                    v = json!({"version":1});
                }
                v["appearance"] = json!(appearance);
                (Settings, v)
            }
            Change::AppZoom(n) => {
                if (!self.settings_only && self.portable.is_none()) || !zoom(n.into()) {
                    return Err(WRITE_ERROR.into());
                }
                let mut v = self.value(Settings);
                if v.is_null() {
                    v = json!({"version":1});
                }
                v["appZoom"] = json!(n);
                (Settings, v)
            }
            Change::Keybindings(keys) => (Keybindings, json!(keys)),
        };
        let next = if key == Canvases && !advance_canvas {
            // Preserve both a previously accepted file's exact bytes and its
            // revision on an idempotent retry, including arbitrary JSON spacing.
            self.files.get(&key).cloned().ok_or(RECOVERY)?
        } else {
            value.to_string()
        };
        if self.invalid.contains(&key) {
            // Once the user has moved a damaged file aside, there is no
            // previous value to overwrite. A new external file stays protected.
            let loc = if self.on_pc {
                &self.local
            } else {
                self.portable.as_ref().unwrap()
            };
            let dir = loc.dir(false).map_err(|_| RECOVERY)?.ok_or(RECOVERY)?;
            if !dir.join(key.name()).try_exists().map_err(|_| RECOVERY)? {
                self.invalid.retain(|slot| *slot != key);
            }
        }
        if self.invalid.contains(&key) || !key.valid(&next, &self.owner) {
            return Err(RECOVERY.into());
        }
        let mut response = self.commit_changes(Files::from([(key, next)]), None)?;
        if key == Canvases {
            if advance_canvas { self.canvas_generation += 1; }
            response["canvasRevision"] = self.canvas_revision();
        }
        Ok(response)
    }

    fn commit_changes(&mut self, mut changes: Files, source: Option<&Self>) -> Result<Value, String> {
        self.current()?;
        if let Some(data) = self.portable.clone().filter(|_| !self.on_pc) {
            if let Err(reason) = exclusion::ensure(&self.root) {
                self.fallback(&reason);
            } else if writable(&data).is_err() {
                self.fallback(exclusion::UNWRITABLE);
            }
        }
        let portable = !self.on_pc;
        let loc = if portable {
            self.portable.as_ref().unwrap()
        } else {
            &self.local
        };
        let dir = loc.dir(true).map_err(|_| WRITE_ERROR)?.ok_or(WRITE_ERROR)?;
        let mut old = &self.files;
        let empty = Files::new();
        if self.on_pc
            && self.portable.is_some()
            && !dir
                .join(Profile.name())
                .try_exists()
                .map_err(|_| RECOVERY)?
        {
            // Publish the previously read valid values and the edit together.
            if !self.invalid.is_empty() {
                return Err(RECOVERY.into());
            }
            for (&slot, text) in &self.files {
                changes.entry(slot).or_insert_with(|| text.clone());
            }
            old = &empty;
        }
        if !old.contains_key(&Profile) && self.portable.is_some() {
            changes.insert(Profile, self.owner.clone());
        }
        if old.contains_key(&Profile)
            && optional(&dir, Profile.name(), MAX_FILE)
                .map_err(|_| RECOVERY)?
                .as_ref()
                != old.get(&Profile)
        {
            return Err(OWNERSHIP.into());
        }
        transaction::commit_checked(&dir, &self.owner, old, &changes,
            || self.verify(loc, portable),
            || source.map_or(Ok(()), Store::check_source),
        )?;
        let publish_canvases = changes.contains_key(&Canvases);
        self.files.extend(changes);
        // The committed collection is authoritative even if an exported
        // file is locked. Opening its folder retries the synchronization.
        if publish_canvases {
            self.canvas_files_warning = self.canvas_directory(None).is_err();
        }
        Ok(json!({"notice":self.notice()}))
    }
}

fn writable(loc: &Location) -> io::Result<()> {
    let dir = loc
        .dir(true)?
        .ok_or_else(|| io::Error::other(WRITE_ERROR))?;
    for key in SLOTS {
        let path = dir.join(key.name());
        if path.try_exists()? && fs::symlink_metadata(path)?.permissions().readonly() {
            return Err(io::Error::other(WRITE_ERROR));
        }
    }
    tempfile::tempfile_in(dir).map(drop)
}
