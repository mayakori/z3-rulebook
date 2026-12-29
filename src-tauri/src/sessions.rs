//! Installed restart state only. A shared handle counts running applications.
//! The only serialized operation is a short update to the local restart list.
use crate::storage;
use serde::{Deserialize, Serialize};
use std::{
    fs::{self, File, OpenOptions, TryLockError},
    io,
    path::{Path, PathBuf},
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
        self.last = None;
        self.open.push(Entry {
            key: id.to_string(),
            folder: folder.clone(),
        });
    }
}

pub struct Session {
    pub id: Uuid,
    root: PathBuf,
    _running: File,
}
pub struct Startup {
    pub session: Session,
    pub previous: Option<FolderRef>,
    pub children: Vec<String>,
}

impl Session {
    pub fn start(base: &Path, ticket: Option<&str>) -> Result<Startup> {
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
        let mut options = OpenOptions::new();
        options.read(true).write(true).create(true);
        #[cfg(windows)]
        {
            use std::os::windows::fs::OpenOptionsExt;
            options.custom_flags(0x0020_0000); // FILE_FLAG_OPEN_REPARSE_POINT
        }
        let running = options.open(root.join("running.lock")).map_err(error)?;
        if storage::is_link(&running.metadata().map_err(error)?) {
            return Err("실행 확인 파일이 링크입니다.".into());
        }
        // Nobody else holds a shared handle on a cold start. Conversion and
        // snapshot updates are atomic with respect to other launches.
        let first = match running.try_lock() {
            Ok(()) => {
                running.unlock().map_err(error)?;
                true
            }
            Err(TryLockError::WouldBlock) => false,
            Err(e) => return Err(error(e)),
        };
        running.lock_shared().map_err(error)?;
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
        } else if first {
            // Do not deduplicate. Two former processes may share one source.
            let mut prior = std::mem::take(&mut snapshot.open)
                .into_iter()
                .chain(std::mem::take(&mut snapshot.pending))
                .map(|e| e.folder)
                .chain(snapshot.last.take());
            let previous = prior.next();
            for folder in prior {
                let key = Uuid::new_v4().to_string();
                children.push(key.clone());
                snapshot.pending.push(Entry { key, folder });
            }
            previous
        } else {
            None
        };
        if let Some(folder) = &previous {
            snapshot.put(id, folder);
            snapshot.save(&root)?;
        }
        Ok(Startup {
            session: Self {
                id,
                root,
                _running: running,
            },
            previous,
            children,
        })
    }

    fn update(&self, change: impl FnOnce(&mut Snapshot) -> bool) -> Result<()> {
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
            true
        })
    }

    pub fn forget(&self) -> Result<()> {
        self.update(|s| s.remove(self.id).is_some())
    }

    pub fn finish(&self) -> Result<()> {
        self.update(|s| {
            let Some(folder) = s.remove(self.id) else {
                return false;
            };
            if s.open.is_empty() && s.pending.is_empty() {
                s.last = Some(folder);
            }
            true
        })
    }
}

#[cfg(all(windows, feature = "desktop", not(test)))]
pub struct StartupScript(pub String);

#[cfg(all(windows, feature = "desktop", not(test)))]
pub fn bootstrap(workspace: &crate::Workspace) -> (Option<Session>, StartupScript) {
    use std::{env, process::Command};
    const TICKET: &str = "RULEGRAPH_RESTORE_TICKET";
    let ticket = env::var(TICKET).ok();
    env::remove_var(TICKET);
    let start = env::var_os("LOCALAPPDATA")
        .ok_or_else(|| "로컬 저장 위치를 찾을 수 없습니다.".to_string())
        .and_then(|root| Session::start(&Path::new(&root).join("GameRules"), ticket.as_deref()));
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
                    env::current_exe().and_then(|exe| Command::new(exe).env(TICKET, key).spawn())
                {
                    errors.push(format!("추가 창을 복원할 수 없습니다. {e}"));
                }
            }
            if let Some(folder) = previous {
                let scope = env::var_os("RULEGRAPH_CI_DATA_ROOT");
                match workspace.select_installed(folder, scope.as_deref(), &session) {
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
        )),
    )
}
