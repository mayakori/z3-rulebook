//! Installed restart state only. Each process owns one ephemeral run marker.
//! The only serialized operation is a short update to the local restart list.
use crate::storage;
use serde::{Deserialize, Serialize};
use std::{
    collections::HashSet,
    fs::{self, File, OpenOptions, TryLockError},
    io,
    path::{Path, PathBuf},
    sync::Mutex,
};
use uuid::Uuid;

type Result<T> = std::result::Result<T, String>;
fn error(e: impl std::fmt::Display) -> String {
    e.to_string()
}

#[derive(Clone, Serialize, Deserialize)]
pub struct FolderRef {
    pub path: PathBuf,
    identity: String,
}
impl FolderRef {
    pub fn capture(path: &Path) -> Result<Self> {
        let path = path.canonicalize().map_err(error)?;
        if !path.is_dir() {
            return Err("데이터 폴더가 아닙니다.".into());
        }
        Ok(Self {
            identity: identity(&path)?,
            path,
        })
    }

    // The folder may have changed while another scan was registering IDs.
    // Only pin the directory for this read. Other processes can still edit it.
    pub fn pin(&self) -> Result<File> {
        let mut options = OpenOptions::new();
        options.read(true);
        #[cfg(windows)]
        {
            use std::os::windows::fs::OpenOptionsExt;
            options.custom_flags(0x0200_0000).share_mode(0x1 | 0x2);
        }
        let pin = options.open(&self.path).map_err(error)?;
        self.validate()?;
        Ok(pin)
    }

    pub fn validate(&self) -> Result<()> {
        if self.path.is_absolute()
            && self.path.is_dir()
            && self.path.canonicalize().as_ref().ok() == Some(&self.path)
            && identity(&self.path).as_ref() == Ok(&self.identity)
        {
            return Ok(());
        }
        let label = self
            .path
            .file_name()
            .unwrap_or(self.path.as_os_str())
            .to_string_lossy();
        Err(format!(
            "{label} · 데이터 폴더가 없거나 바뀌었습니다. 폴더를 다시 선택하세요."
        ))
    }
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

#[derive(Serialize, Deserialize)]
struct Entry {
    key: String,
    folder: FolderRef,
}

#[derive(Default, Serialize, Deserialize)]
struct Snapshot {
    open: Vec<Entry>,
    pending: Vec<Entry>,
    last: Option<FolderRef>,
}

const FILE: &str = "sessions.json";

impl Snapshot {
    fn load(root: &Path) -> Result<Self> {
        let bytes = match storage::read(root, Path::new(FILE), 4 * 1024 * 1024) {
            Ok(bytes) => bytes,
            Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(Self::default()),
            Err(e) => return Err(error(e)),
        };
        serde_json::from_slice(&bytes).map_err(|_| "이전 세션 기록을 읽을 수 없습니다.".into())
    }

    fn save(&self, root: &Path) -> Result<()> {
        let mut temp = tempfile::NamedTempFile::new_in(root).map_err(error)?;
        serde_json::to_writer(&mut temp, self).map_err(error)?;
        temp.as_file().sync_all().map_err(error)?;
        temp.persist(root.join(FILE)).map_err(error)?;
        Ok(())
    }

    fn remove(&mut self, id: Uuid) -> Option<FolderRef> {
        let index = self.open.iter().position(|e| e.key == id.to_string())?;
        Some(self.open.remove(index).folder)
    }

    fn put(&mut self, id: Uuid, folder: &FolderRef) {
        self.remove(id);
        self.open.push(Entry {
            key: id.to_string(),
            folder: folder.clone(),
        });
    }
}

// These empty files belong to launches, never to a data folder. The OS
// releases the lock on a crash. Remove only stale, empty, UUID-named markers
// while holding the short restart-state guard.
fn active_runs(root: &Path) -> Result<HashSet<String>> {
    let mut active = HashSet::new();
    for file in fs::read_dir(root).map_err(error)? {
        let file = file.map_err(error)?;
        let name = file.file_name();
        let Some(key) = name.to_str().and_then(|s| s.strip_suffix(".running")) else {
            continue;
        };
        if !Uuid::parse_str(key).is_ok_and(|id| id.to_string() == key) {
            continue;
        }
        let meta = fs::symlink_metadata(file.path()).map_err(error)?;
        if !meta.is_file() || storage::is_link(&meta) || meta.len() != 0 {
            continue;
        }
        let handle = OpenOptions::new()
            .read(true)
            .write(true)
            .open(file.path())
            .map_err(error)?;
        match handle.try_lock() {
            Ok(()) => {
                drop(handle);
                fs::remove_file(file.path()).map_err(error)?;
            }
            Err(TryLockError::WouldBlock) => {
                active.insert(key.to_owned());
            }
            Err(e) => return Err(error(e)),
        }
    }
    Ok(active)
}

pub struct Session {
    pub id: Uuid,
    restored_child: bool,
    root: PathBuf,
    running: Mutex<Option<File>>,
}
pub struct Startup {
    pub session: Session,
    pub previous: Option<FolderRef>,
    pub children: Vec<String>,
}

impl Session {
    #[cfg(all(windows, feature = "desktop", not(test)))]
    pub(crate) fn alone(&self) -> Result<bool> {
        let _guard = storage::scan_guard(&self.root).map_err(error)?;
        Ok(active_runs(&self.root)?.iter().all(|id| *id == self.id.to_string()))
    }

    /// Only the launcher should take focus while the restored WebViews start together.
    /// Reader and settings windows opened later still respond to user actions.
    pub(crate) fn initial_focus(&self, label: &str) -> bool {
        !self.restored_child || label != "main"
    }

    pub(crate) fn local_root(&self) -> &Path {
        &self.root
    }

    pub fn start(base: &Path, ticket: Option<&str>) -> Result<Startup> {
        Self::start_mode(base, ticket, true)
    }
    pub(crate) fn start_mode(base: &Path, ticket: Option<&str>, restore: bool) -> Result<Startup> {
        if !base.is_absolute() {
            return Err("로컬 저장 위치를 확인하세요.".into());
        }
        match fs::create_dir(base) {
            Ok(()) => {}
            Err(e) if e.kind() == io::ErrorKind::AlreadyExists => {}
            Err(e) => return Err(error(e)),
        }
        if storage::is_link(&fs::symlink_metadata(base).map_err(error)?) {
            return Err("세션 기록 위치가 링크입니다.".into());
        }
        let root = base.canonicalize().map_err(error)?;
        let _guard = storage::scan_guard(&root).map_err(error)?;
        let first = active_runs(&root)?.is_empty();
        let id = Uuid::new_v4();
        let mut snapshot = Snapshot::load(&root)?;
        let mut children = Vec::new();
        let previous = if let Some(ticket) = ticket {
            let index = snapshot
                .pending
                .iter()
                .position(|e| e.key == ticket && Uuid::parse_str(ticket).is_ok())
                .ok_or("만료된 복원 요청입니다.")?;
            Some(snapshot.pending.remove(index).folder)
        } else if first && restore {
            // Do not deduplicate. Two former processes may share one source.
            let mut prior = std::mem::take(&mut snapshot.open)
                .into_iter()
                .chain(std::mem::take(&mut snapshot.pending))
                .map(|e| e.folder);
            // A still-open window takes precedence. Retain the last good
            // close until a pending restoration actually opens its folder.
            let previous = prior.next().or_else(|| snapshot.last.take());
            for folder in prior {
                let key = Uuid::new_v4().to_string();
                children.push(key.clone());
                snapshot.pending.push(Entry { key, folder });
            }
            previous
        } else {
            None
        };
        let running = File::create_new(root.join(format!("{id}.running"))).map_err(error)?;
        running.try_lock().map_err(error)?;
        if let Some(folder) = &previous {
            snapshot.put(id, folder);
            snapshot.save(&root)?;
        }
        Ok(Startup {
            session: Self {
                id,
                restored_child: ticket.is_some(),
                root,
                running: Mutex::new(Some(running)),
            },
            previous,
            children,
        })
    }

    fn update(&self, change: impl FnOnce(&mut Snapshot) -> bool) -> Result<()> {
        let handle = self.running.lock().map_err(error)?;
        if handle.is_none() {
            return Err("이미 닫은 앱입니다.".into());
        }
        let _guard = storage::scan_guard(&self.root).map_err(error)?;
        let mut snapshot = Snapshot::load(&self.root)?;
        if change(&mut snapshot) {
            snapshot.save(&self.root)?;
        }
        Ok(())
    }

    pub fn selected(&self, folder: &FolderRef) -> Result<()> {
        folder.validate()?;
        self.update(|s| {
            s.put(self.id, folder);
            s.last = None;
            true
        })
    }

    pub fn forget(&self) -> Result<()> {
        self.update(|s| s.remove(self.id).is_some())
    }

    pub fn finish(&self) -> Result<()> {
        let mut handle = self.running.lock().map_err(error)?;
        if handle.is_none() {
            return Ok(());
        }
        let _guard = storage::scan_guard(&self.root).map_err(error)?;
        let mut snapshot = Snapshot::load(&self.root)?;
        if let Some(folder) = snapshot.remove(self.id) {
            let live = active_runs(&self.root)?;
            snapshot.open.retain(|entry| live.contains(&entry.key));
            snapshot.last = Some(folder);
            snapshot.save(&self.root)?;
        }
        drop(handle.take());
        let _ = fs::remove_file(self.root.join(format!("{}.running", self.id)));
        Ok(())
    }
}

#[cfg(all(windows, feature = "desktop", not(test)))]
pub struct StartupScript(pub String, pub Uuid);

#[cfg(all(windows, feature = "desktop", not(test)))]
pub fn portable_data() -> Option<PathBuf> {
    static BASE: std::sync::OnceLock<Option<PathBuf>> = std::sync::OnceLock::new();
    BASE.get_or_init(|| {
        let exe = std::env::current_exe().ok()?;
        exe.with_file_name("portable.flag")
            .is_file()
            .then(|| exe.with_file_name("Data"))
    })
    .clone()
}

#[cfg(all(windows, feature = "desktop", not(test)))]
fn session_root() -> Result<PathBuf> {
    if let Some(path) = portable_data() {
        for dir in [path.clone(), path.join("WebView2"), path.join("GameRules")] {
            match fs::create_dir(&dir) {
                Ok(()) => {}
                Err(e) if e.kind() == io::ErrorKind::AlreadyExists => {}
                Err(_) => return Err("쓰기 가능한 폴더로 포터블 앱을 옮겨 주세요.".into()),
            }
            let metadata = fs::symlink_metadata(&dir).map_err(error)?;
            if !metadata.is_dir() || storage::is_link(&metadata) {
                return Err("포터블 설정에는 일반 폴더만 사용할 수 있습니다.".into());
            }
        }
        return Ok(path.join("GameRules"));
    }
    std::env::var_os("LOCALAPPDATA")
        .map(|root| PathBuf::from(root).join("GameRules"))
        .ok_or_else(|| "로컬 저장 위치를 찾을 수 없습니다.".to_string())
}

#[cfg(all(windows, feature = "desktop", not(test)))]
pub fn bootstrap(workspace: &crate::Workspace) -> (Option<Session>, StartupScript) {
    use std::{env, process::Command};
    const TICKET: &str = "RULEGRAPH_RESTORE_TICKET";
    let ticket = env::var(TICKET).ok();
    env::remove_var(TICKET);
    let mut args = env::args_os().skip(1);
    let explicit = args.next().as_deref() == Some(std::ffi::OsStr::new("--open-folder"));
    let root = session_root().unwrap_or_else(|reason| {
        rfd::MessageDialog::new()
            .set_title("Z3 Rulebook")
            .set_description(reason)
            .set_level(rfd::MessageLevel::Error)
            .show();
        std::process::exit(1);
    });
    let start = {
        if explicit || env::var_os("RULEGRAPH_CLI_LAUNCH").is_some() {
            Session::start_mode(&root, None, false)
        } else {
            Session::start(&root, ticket.as_deref())
        }
    };
    let mut opened = false;
    let mut errors = Vec::new();
    let session = match start {
        Ok(Startup {
            session,
            previous,
            children,
        }) => {
            // Child requests can claim only entries selected by the first
            // launcher, never a path from an argument or browser storage.
            for key in children {
                if let Err(e) =
                    env::current_exe().and_then(|exe| Command::new(exe).env(TICKET, &key).spawn())
                {
                    errors.push(format!("추가 창을 복원할 수 없습니다. {e}"));
                    if let Err(reason) = session.update(|s| {
                        s.pending.retain(|entry| entry.key != key);
                        true
                    }) {
                        errors.push(reason);
                    }
                }
            }
            let target = if explicit {
                let path = args.next().map(PathBuf::from).unwrap_or_default();
                if !path.is_absolute() || args.next().is_some() {
                    errors.push("열 폴더 하나의 전체 경로를 지정해 주세요.".into());
                    None
                } else {
                    FolderRef::capture(&path)
                        .map_err(|e| errors.push(format!("{}: {e}", path.display())))
                        .ok()
                }
            } else {
                previous
            };
            if let Some(folder) = target {
                let scope = env::var_os("RULEGRAPH_CI_DATA_ROOT");
                match workspace.select_installed(folder, scope.as_deref(), Some(&session)) {
                    Ok(_) => opened = true,
                    Err(reason) => {
                        errors.push(reason);
                        if let Err(e) = session.forget() {
                            errors.push(e);
                        }
                    }
                }
            }
            Some(session)
        }
        Err(reason) => {
            errors.push(format!("세션을 복원할 수 없습니다. {reason}"));
            None
        }
    };
    let id = session.as_ref().map(|s| s.id).unwrap_or_else(Uuid::new_v4);
    let result = serde_json::json!({ "opened": opened, "error": errors.join(" ") });
    (
        session,
        StartupScript(format!(
            "window.__RULEGRAPH_SESSION_ID__ = '{id}'; window.__RULEGRAPH_RESTORE__ = {result};"
        ), id),
    )
}
