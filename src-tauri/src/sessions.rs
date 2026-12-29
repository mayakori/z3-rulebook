//! Installed edition only. The registry is a single atomic snapshot. Open files
//! determine liveness, including the interval before the first HWND is ready.
use crate::storage;
use serde::{Deserialize, Serialize};
use std::{
    fs::{self, File, OpenOptions},
    io,
    path::{Path, PathBuf},
};
use uuid::Uuid;

const BUSY: &str = "PROFILE_IN_USE · 프로필 잠금은 있지만 창을 확인할 수 없습니다.";

#[cfg(all(windows, feature = "desktop", not(test)))]
pub mod desktop;

type Result<T> = std::result::Result<T, String>;
fn error(e: impl std::fmt::Display) -> String {
    e.to_string()
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Profile {
    pub profile_id: String,
    pub folder: PathBuf,
    pub name: String,
    identity: String,
}

impl Profile {
    pub fn validate_folder(&self, folder: &Path) -> Result<()> {
        if self.folder == folder
            && folder.is_dir()
            && identity(folder).as_ref() == Ok(&self.identity)
        {
            Ok(())
        } else {
            Err(format!("{} · 데이터 폴더를 확인할 수 없습니다. 저장된 세션 열기에서 폴더를 다시 선택하세요.", self.name))
        }
    }
}

#[derive(Default, Serialize, Deserialize)]
pub struct Registry {
    pub profiles: Vec<Profile>,
    pub restore: Vec<String>,
    #[serde(default)]
    pub recent: Vec<String>,
    #[serde(default)]
    closing: bool,
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Owner {
    pub pid: u32,
    pub hwnd: usize,
    pub instance: String,
    pub session_id: Option<String>,
}

#[derive(Clone)]
pub struct Store(PathBuf);

pub struct Lease {
    store: Store,
    _lock: File,
    instance: String,
    pub dir: PathBuf,
    pub webview: PathBuf,
    pub profile: Option<Profile>,
    pub session_id: Option<String>,
}

pub enum Start {
    Restore(Vec<String>, File),
    Blank(Lease),
    Existing(PathBuf),
}

pub enum Open {
    New(Lease),
    Existing(PathBuf),
}

fn directory(path: &Path) -> Result<()> {
    if let Err(e) = fs::create_dir(path) {
        if e.kind() != io::ErrorKind::AlreadyExists {
            return Err(error(e));
        }
    }
    let metadata = fs::symlink_metadata(path).map_err(error)?;
    if !metadata.is_dir() || storage::is_link(&metadata) {
        return Err(format!("프로필 경로를 확인하세요. {}", path.display()));
    }
    Ok(())
}

fn options() -> OpenOptions {
    let mut options = OpenOptions::new();
    options.read(true).write(true).create(true);
    #[cfg(windows)]
    {
        use std::os::windows::fs::OpenOptionsExt;
        options.custom_flags(0x0020_0000); // FILE_FLAG_OPEN_REPARSE_POINT
    }
    options
}

fn exclusive(path: &Path) -> Result<Option<File>> {
    let mut opts = options();
    #[cfg(windows)]
    {
        use std::os::windows::fs::OpenOptionsExt;
        opts.share_mode(0);
    }
    let file = match opts.open(path) {
        #[cfg(windows)]
        Err(e) if e.raw_os_error() == Some(32) => return Ok(None),
        result => result.map_err(error)?,
    };
    if storage::is_link(&file.metadata().map_err(error)?) {
        return Err("잠금 파일이 링크입니다.".into());
    }
    #[cfg(not(windows))]
    match file.try_lock() {
        Ok(()) => {}
        Err(std::fs::TryLockError::WouldBlock) => return Ok(None),
        Err(e) => return Err(error(e)),
    }
    Ok(Some(file))
}

fn publish(path: &Path, value: &impl Serialize) -> Result<()> {
    let mut temp = tempfile::NamedTempFile::new_in(path.parent().unwrap()).map_err(error)?;
    serde_json::to_writer(&mut temp, value).map_err(error)?;
    temp.as_file().sync_all().map_err(error)?;
    temp.persist(path).map_err(error)?;
    Ok(())
}

fn load<T: serde::de::DeserializeOwned>(dir: &Path, name: &str) -> Result<T> {
    let bytes = storage::read(dir, Path::new(name), 16 * 1024 * 1024).map_err(error)?;
    serde_json::from_slice(&bytes).map_err(error)
}

fn valid_id(id: &str) -> bool {
    Uuid::parse_str(id).is_ok_and(|uuid| uuid.to_string() == id)
}

// The volume and file index identify the directory through junctions, short
// paths and other aliases. A copy at another location has a different index.
#[cfg(windows)]
fn identity(folder: &Path) -> Result<String> {
    use std::os::windows::{fs::OpenOptionsExt, io::AsRawHandle};
    use windows::Win32::{
        Foundation::HANDLE,
        Storage::FileSystem::{GetFileInformationByHandle, BY_HANDLE_FILE_INFORMATION},
    };
    let file = OpenOptions::new()
        .access_mode(0)
        .custom_flags(0x0200_0000)
        .open(folder)
        .map_err(error)?; // FILE_FLAG_BACKUP_SEMANTICS
    let mut info = BY_HANDLE_FILE_INFORMATION::default();
    // SAFETY: file owns a live directory handle for the duration of this call.
    unsafe { GetFileInformationByHandle(HANDLE(file.as_raw_handle()), &mut info) }
        .map_err(error)?;
    if info.nFileIndexHigh == 0 && info.nFileIndexLow == 0 {
        return Err("데이터 폴더 식별자를 확인할 수 없습니다.".into());
    }
    Ok(format!(
        "{:08x}-{:08x}{:08x}",
        info.dwVolumeSerialNumber, info.nFileIndexHigh, info.nFileIndexLow
    ))
}

#[cfg(unix)]
fn identity(folder: &Path) -> Result<String> {
    use std::os::unix::fs::MetadataExt;
    let meta = folder.metadata().map_err(error)?;
    Ok(format!("{}-{}", meta.dev(), meta.ino()))
}

fn folder_name(name: &str) -> Result<&str> {
    let stem = name
        .split('.')
        .next()
        .unwrap_or_default()
        .trim()
        .to_ascii_uppercase();
    if name.is_empty()
        || name.trim() != name
        || name.ends_with('.')
        || name.chars().count() > 120
        || name
            .chars()
            .any(|c| c.is_control() || r#"\/:*?"<>|"#.contains(c))
        || matches!(
            stem.as_str(),
            "NUL" | "CON" | "PRN" | "AUX" | "CONIN$" | "CONOUT$"
        )
        || ["COM", "LPT"].iter().any(|p| {
            stem.strip_prefix(p)
                .is_some_and(|n| n.chars().count() == 1 && "0123456789¹²³".contains(n))
        })
    {
        return Err("새 폴더에 사용할 이름을 입력하세요.".into());
    }
    Ok(name)
}

impl Store {
    pub fn new(root: PathBuf) -> Result<Self> {
        if !root.is_absolute() {
            return Err("로컬 프로필 위치를 확인하세요.".into());
        }
        directory(&root)?;
        let root = root.canonicalize().map_err(error)?;
        directory(&root.join("profiles"))?;
        Ok(Self(root))
    }

    fn gate(&self) -> Result<File> {
        let file = options()
            .open(self.0.join("registry.lock"))
            .map_err(error)?;
        file.lock().map_err(error)?;
        Ok(file)
    }

    pub fn read(&self) -> Result<Registry> {
        if !self.0.join("registry.json").try_exists().map_err(error)? {
            return Ok(Registry::default());
        }
        let data: Registry = load(&self.0, "registry.json")
            .map_err(|e| format!("프로필 등록 목록을 읽을 수 없습니다. {e}"))?;
        let mut ids = std::collections::HashSet::new();
        if data.profiles.iter().any(|p| {
            !valid_id(&p.profile_id) || !p.folder.is_absolute() || !ids.insert(&p.profile_id)
        }) {
            return Err("프로필 등록 목록을 확인하세요.".into());
        }
        Ok(data)
    }

    fn save(&self, reg: &Registry) -> Result<()> {
        publish(&self.0.join("registry.json"), reg)
    }

    pub fn register(&self, path: &Path) -> Result<Profile> {
        let folder = path.canonicalize().map_err(error)?;
        if !folder.is_dir() {
            return Err("데이터 폴더가 아닙니다.".into());
        }
        let key = identity(&folder)?;
        let _guard = self.gate()?;
        let mut reg = self.read()?;
        if let Some(existing) = reg.profiles.iter_mut().find(|p| p.identity == key) {
            if existing.folder != folder && !locked(&self.dir(Some(existing)))? {
                // Only an explicit native picker selection may repair a missing
                // path, and only for this same physical directory.
                existing.folder = folder;
                let profile = existing.clone();
                self.save(&reg)?;
                return Ok(profile);
            }
            return Ok(existing.clone());
        }
        let profile = Profile {
            profile_id: Uuid::new_v4().to_string(),
            name: folder
                .file_name()
                .unwrap_or(folder.as_os_str())
                .to_string_lossy()
                .into_owned(),
            folder,
            identity: key,
        };
        reg.profiles.push(profile.clone());
        self.save(&reg)?;
        Ok(profile)
    }

    pub fn create(&self, selected: Option<&Path>, name: &str) -> Result<Option<Profile>> {
        let Some(parent) = selected else {
            return Ok(None);
        };
        let folder = parent
            .canonicalize()
            .map_err(error)?
            .join(folder_name(name)?);
        fs::create_dir(&folder).map_err(error)?;
        self.register(&folder).map(Some)
    }

    fn dir(&self, profile: Option<&Profile>) -> PathBuf {
        match profile {
            None => self.0.join("start"),
            Some(p) => self.0.join("profiles").join(&p.profile_id),
        }
    }

    fn claim(&self, profile: Option<Profile>) -> Result<Open> {
        let dir = self.dir(profile.as_ref());
        directory(&dir)?;
        let Some(lock) = exclusive(&dir.join("profile.lock"))? else {
            return Ok(Open::Existing(dir));
        };
        let status = dir.join("owner.json");
        if status.try_exists().map_err(error)? {
            fs::remove_file(status).map_err(error)?;
        }
        let webview = dir.join("webview");
        directory(&webview)?;
        directory(&dir.join("cache"))?;
        Ok(Open::New(Lease {
            store: self.clone(),
            _lock: lock,
            instance: Uuid::new_v4().to_string(),
            session_id: profile.as_ref().map(|_| Uuid::new_v4().to_string()),
            webview,
            dir,
            profile,
        }))
    }

    pub fn acquire(&self, id: &str) -> Result<Open> {
        let profile = self
            .read()?
            .profiles
            .into_iter()
            .find(|p| p.profile_id == id)
            .ok_or_else(|| format!("등록된 세션을 찾을 수 없습니다. {id}"))?;
        profile.validate_folder(&profile.folder)?;
        let _guard = self.gate()?;
        let reg = self.read()?;
        self.check_closing(&reg)?;
        self.claim(Some(profile))
    }

    pub fn remember(&self, id: &str) -> Result<()> {
        let _guard = self.gate()?;
        let mut reg = self.read()?;
        if !reg.profiles.iter().any(|p| p.profile_id == id) {
            return Err("등록된 프로필이 아닙니다.".into());
        }
        reg.recent.retain(|item| item != id);
        reg.recent.insert(0, id.to_string());
        self.save(&reg)
    }

    // Ignore stale ownership records after an abrupt exit. A lock *without*
    // an owner is still exclusive, but is never a target for window messages.
    fn live(&self, reg: &Registry) -> Vec<(String, Owner)> {
        let mut alive = Vec::new();
        for profile in &reg.profiles {
            let dir = self.dir(Some(profile));
            // A broken peer must not veto a healthy profile. Its own claim
            // will surface the error. Quit-all separately checks every lock.
            if let Ok(Some(owner)) = owner(&dir) {
                alive.push((profile.profile_id.clone(), owner));
            }
        }
        alive
    }

    fn check_closing(&self, reg: &Registry) -> Result<()> {
        if reg.closing && (!self.live(reg).is_empty() || owner(&self.dir(None))?.is_some()) {
            return Err("앱 전체 종료가 진행 중입니다.".into());
        }
        Ok(())
    }

    pub fn startup(&self) -> Result<Start> {
        let _guard = self.gate()?;
        let mut reg = self.read()?;
        self.check_closing(&reg)?;
        if reg.closing {
            reg.closing = false;
            self.save(&reg)?;
        }
        let start = self.dir(None);
        if locked(&start)? {
            return Ok(Start::Existing(start));
        }
        if !reg.restore.is_empty() && self.live(&reg).is_empty() {
            if let Some(guard) = exclusive(&self.0.join("restore.lock"))? {
                return Ok(Start::Restore(reg.restore, guard));
            }
        }
        self.blank()
    }

    fn blank(&self) -> Result<Start> {
        match self.claim(None)? {
            Open::New(lease) => Ok(Start::Blank(lease)),
            Open::Existing(dir) => Ok(Start::Existing(dir)),
        }
    }

    pub fn quit_all(&self) -> Result<Vec<Owner>> {
        let _guard = self.gate()?;
        let mut reg = self.read()?;
        // Do not freeze a partial snapshot or close the initiator while
        // another profile is still starting without a verifiable window.
        let _restore = exclusive(&self.0.join("restore.lock"))?
            .ok_or("세션을 복원하는 중입니다. 잠시 후 다시 시도하세요.")?;
        for dir in reg
            .profiles
            .iter()
            .map(|p| self.dir(Some(p)))
            .chain([self.dir(None)])
        {
            if locked(&dir)? && owner(&dir)?.is_none() {
                return Err(BUSY.into());
            }
        }
        let (ids, mut owners): (Vec<_>, Vec<_>) = self.live(&reg).into_iter().unzip();
        if let Some(start) = owner(&self.dir(None))? {
            owners.push(start);
        }
        #[cfg(all(windows, feature = "desktop", not(test)))]
        for target in &owners {
            desktop::checked_window(target)?;
        }
        if !ids.is_empty() {
            reg.restore = ids;
        }
        reg.closing = true;
        self.save(&reg)?;
        Ok(owners)
    }
}

fn locked(dir: &Path) -> Result<bool> {
    let path = dir.join("profile.lock");
    match fs::symlink_metadata(&path) {
        Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(false),
        // A real directory cannot be an open exclusive lock file. Leave
        // the damaged path intact: claiming this profile will still fail.
        Ok(meta) if meta.is_dir() && !storage::is_link(&meta) => return Ok(false),
        Err(e) => return Err(error(e)),
        _ => {}
    }
    directory(dir)?;
    Ok(exclusive(&path)?.is_none())
}

fn owner(dir: &Path) -> Result<Option<Owner>> {
    if !locked(dir)? || !dir.join("owner.json").try_exists().map_err(error)? {
        return Ok(None);
    }
    load(dir, "owner.json").map(Some)
}

// Never wait while holding registry.lock. A releasing process can lose its
// HWND before Windows releases the exclusive file handle.
pub fn wait_owner(dir: &Path) -> Result<Option<Owner>> {
    use std::time::{Duration, Instant};
    let start = Instant::now();
    loop {
        if let Some(target) = owner(dir)? {
            return Ok(Some(target));
        }
        if !locked(dir)? {
            return Ok(None);
        }
        if start.elapsed() >= Duration::from_secs(10) {
            return Err(BUSY.into());
        }
        std::thread::sleep(Duration::from_millis(40));
    }
}

impl Lease {
    pub fn title(&self) -> String {
        let name = self
            .profile
            .as_ref()
            .map_or("세션 열기", |p| p.name.as_str());
        format!("{name} — Rulegraph")
    }

    pub fn rename(&self, name: &str) -> Result<()> {
        let name = name.trim();
        if name.is_empty() || name.chars().count() > 120 || name.chars().any(char::is_control) {
            return Err("세션 이름은 1~120자로 입력하세요.".into());
        }
        let id = &self
            .profile
            .as_ref()
            .ok_or("작업 세션이 아닙니다.")?
            .profile_id;
        let _guard = self.store.gate()?;
        let mut reg = self.store.read()?;
        let profile = reg
            .profiles
            .iter_mut()
            .find(|p| &p.profile_id == id)
            .ok_or("등록된 프로필이 아닙니다.")?;
        profile.name = name.to_owned();
        self.store.save(&reg)
    }

    pub fn ready(&self, hwnd: usize) -> Result<()> {
        let _guard = self.store.gate()?;
        let mut reg = self.store.read()?;
        self.store.check_closing(&reg)?;
        let owner = Owner {
            pid: std::process::id(),
            hwnd,
            instance: self.instance.clone(),
            session_id: self.session_id.clone(),
        };
        publish(&self.dir.join("owner.json"), &owner)?;
        if self.profile.is_some() {
            reg.closing = false;
            reg.restore = self
                .store
                .live(&reg)
                .into_iter()
                .map(|(id, _)| id)
                .collect();
            self.store.save(&reg)?;
        }
        Ok(())
    }

    pub fn finish(&self) -> Result<()> {
        let _guard = self.store.gate()?;
        let mut reg = self.store.read()?;
        if let Some(profile) = &self.profile {
            if !reg.closing {
                reg.restore = self
                    .store
                    .live(&reg)
                    .into_iter()
                    .map(|(id, _)| id)
                    .filter(|id| *id != profile.profile_id)
                    .collect();
                if reg.restore.is_empty() {
                    reg.restore.push(profile.profile_id.clone());
                }
                self.store.save(&reg)?;
            }
        }
        fs::remove_file(self.dir.join("owner.json")).map_err(error)
    }
}
