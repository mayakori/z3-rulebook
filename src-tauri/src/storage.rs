use std::{
    fs,
    io::{self, Read, Write},
    path::{Component, Path, PathBuf},
};
use tempfile::{NamedTempFile, TempPath};

pub const MAX_MD: u64 = 4 * 1024 * 1024;
pub const MAX_REPORT: u64 = 16 * 1024 * 1024;

// The guard is shared by processes opening the same canonical data folder.
// A kernel object leaves no lock files in the user's project on failure.
#[cfg(windows)]
pub fn scan_guard(root: &Path) -> io::Result<impl Drop> {
    use windows::{
        core::HSTRING,
        Win32::{
            Foundation::{CloseHandle, HANDLE, WAIT_ABANDONED, WAIT_OBJECT_0, WAIT_TIMEOUT},
            System::Threading::{CreateMutexW, ReleaseMutex, WaitForSingleObject},
        },
    };
    struct Guard(HANDLE);
    impl Drop for Guard {
        fn drop(&mut self) {
            // SAFETY: the synchronous scan owns this mutex on the current thread.
            unsafe {
                let _ = ReleaseMutex(self.0);
                let _ = CloseHandle(self.0);
            }
        }
    }
    let key = crate::catalog::digest(&root.to_string_lossy().to_lowercase());
    let name = HSTRING::from(format!(r"Local\Rulegraph-scan-{key}"));
    // SAFETY: name is live, the handle is private and is closed on every path.
    unsafe {
        let handle = CreateMutexW(None, false, &name)?;
        match WaitForSingleObject(handle, 30_000) {
            WAIT_OBJECT_0 | WAIT_ABANDONED => Ok(Guard(handle)),
            result => {
                let error = if result == WAIT_TIMEOUT {
                    io::Error::new(
                        io::ErrorKind::TimedOut,
                        "같은 폴더의 문서 등록이 진행 중입니다.",
                    )
                } else {
                    io::Error::last_os_error()
                };
                let _ = CloseHandle(handle);
                Err(error)
            }
        }
    }
}

#[cfg(not(windows))]
pub fn scan_guard(root: &Path) -> io::Result<fs::File> {
    let directory = fs::File::open(root)?;
    directory.lock()?;
    Ok(directory)
}

pub fn is_link(m: &fs::Metadata) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        m.file_attributes() & 0x400 != 0
    }
    #[cfg(not(windows))]
    {
        m.is_symlink()
    }
}

pub fn checked_path(root: &Path, relative: &Path) -> io::Result<PathBuf> {
    let blocked = || {
        io::Error::new(
            io::ErrorKind::PermissionDenied,
            "선택한 폴더 밖의 경로나 링크는 열 수 없습니다.",
        )
    };
    if relative.as_os_str().is_empty() || relative.to_string_lossy().contains(':') {
        return Err(blocked());
    }
    let mut path = root.to_path_buf();
    if is_link(&fs::symlink_metadata(root)?) {
        return Err(blocked());
    }
    for item in relative.components() {
        let Component::Normal(name) = item else {
            return Err(blocked());
        };
        path.push(name);
        if is_link(&fs::symlink_metadata(&path)?) {
            return Err(blocked());
        }
    }
    if !path.canonicalize()?.starts_with(root) {
        return Err(blocked());
    }
    Ok(path)
}

fn open(root: &Path, relative: &Path, guard: bool) -> io::Result<fs::File> {
    let p = checked_path(root, relative)?;
    if !fs::symlink_metadata(&p)?.is_file() {
        return Err(io::Error::other("일반 파일만 읽을 수 있습니다."));
    }
    let mut opts = fs::OpenOptions::new();
    opts.read(true);
    #[cfg(windows)]
    {
        use std::os::windows::fs::OpenOptionsExt;
        opts.custom_flags(0x0020_0000); // FILE_FLAG_OPEN_REPARSE_POINT
        if guard {
            opts.share_mode(0x1 | 0x4);
        } // no concurrent in-place writer
    }
    let f = opts.open(p)?;
    let m = f.metadata()?;
    if is_link(&m) || !m.is_file() {
        return Err(io::Error::other("파일 종류가 변경되었습니다."));
    }
    if guard && m.permissions().readonly() {
        return Err(io::Error::other("파일이 읽기 전용입니다."));
    }
    Ok(f)
}

fn contents(f: &fs::File, limit: u64) -> io::Result<Vec<u8>> {
    let mut bytes = Vec::new();
    f.take(limit + 1).read_to_end(&mut bytes)?;
    if bytes.len() as u64 > limit {
        return Err(io::Error::other("파일 크기 제한을 초과했습니다."));
    }
    Ok(bytes)
}

pub fn read(root: &Path, relative: &Path, limit: u64) -> io::Result<Vec<u8>> {
    contents(&open(root, relative, false)?, limit)
}

// The only write in the reader. The caller must first verify both versions of
// the frontmatter. Write an adjacent temp file, never truncate the user's file.
pub fn register(root: &Path, relative: &Path, before: &[u8], after: &[u8]) -> io::Result<()> {
    let target = checked_path(root, relative)?;
    let mut pending = NamedTempFile::new_in(
        target
            .parent()
            .ok_or_else(|| io::Error::other("잘못된 경로"))?,
    )?;
    pending.write_all(after)?;
    pending.as_file().sync_all()?;
    let original = open(root, relative, true)?;
    if contents(&original, MAX_MD)? != before {
        return Err(io::Error::other(
            "원본이 변경되었습니다. 새로고침해 주세요.",
        ));
    }
    pending
        .as_file()
        .set_permissions(original.metadata()?.permissions())?;
    drop(original);
    install(root, relative, before, pending, || {})
}

// Stage the actual file at the instant of the rename. Check those bytes,
// then publish only if no other writer has taken the original path.
fn install(
    root: &Path,
    relative: &Path,
    before: &[u8],
    pending: NamedTempFile,
    after_move: impl FnOnce(),
) -> io::Result<()> {
    let target = checked_path(root, relative)?;
    // If a launcher dies between the two moves, retain the complete original
    // name as well as its bytes. The backup directory sits beside the document.
    let dir = target.with_file_name(format!(".rulegraph-id-{}.bak", uuid::Uuid::new_v4()));
    let backup = dir.join(
        target
            .file_name()
            .ok_or_else(|| io::Error::other("잘못된 파일명"))?,
    );
    fs::create_dir(&dir)?;
    if let Err(e) = fs::rename(&target, &backup) {
        let _ = fs::remove_dir(&dir);
        return Err(e);
    }
    let staged = backup
        .strip_prefix(root)
        .expect("backup inside selected root");
    let result = (|| {
        after_move();
        let guarded = open(root, staged, true)?;
        if contents(&guarded, MAX_MD)? != before {
            return Err(io::Error::other("ID 저장 중 원본이 변경되었습니다."));
        }
        pending.persist_noclobber(&target).map_err(|e| e.error)?;
        drop(guarded);
        Ok(())
    })();
    let outcome = match result {
        Ok(()) => fs::remove_file(&backup).map_err(|e| {
            io::Error::other(format!(
                "ID 저장 후 원본 백업 유지 · {} · {e}",
                backup.display()
            ))
        }),
        Err(reason) => {
            let mut previous = TempPath::try_from_path(&backup)?;
            previous.disable_cleanup(true);
            // Never delete a concurrently saved document, even on rollback.
            match previous.persist_noclobber(&target) {
                Ok(()) => Err(reason),
                Err(_) => Err(io::Error::other(format!(
                    "다른 저장과 충돌했습니다. 원본 백업 · {}",
                    backup.display()
                ))),
            }
        }
    };
    // Only an empty staging directory may be removed. A conflicting original
    // or any other file left behind must survive for manual recovery.
    let _ = fs::remove_dir(&dir);
    outcome
}

#[test]
fn concurrent_edits_at_publication_are_never_overwritten() {
    let temp = tempfile::tempdir().unwrap();
    let root = temp.path().canonicalize().unwrap();
    let rel = Path::new("doc.md");
    let path = root.join(rel);
    fs::write(&path, "외부 편집자가 교체").unwrap();
    let pending = NamedTempFile::new_in(&root).unwrap();
    assert!(install(&root, rel, b"before", pending, || {}).is_err());
    assert_eq!(fs::read_to_string(&path).unwrap(), "외부 편집자가 교체");
    fs::write(&path, b"before").unwrap();
    let pending = NamedTempFile::new_in(&root).unwrap();
    assert!(install(&root, rel, b"before", pending, || fs::write(
        &path,
        "다른 ID가 있는 원본"
    )
    .unwrap())
    .is_err());
    assert_eq!(fs::read_to_string(&path).unwrap(), "다른 ID가 있는 원본");
    assert!(fs::read_dir(root)
        .unwrap()
        .flatten()
        .any(|e| fs::read(e.path().join(rel)).is_ok_and(|bytes| bytes == b"before")));
}

#[test]
fn interrupted_registration_preserves_the_original_path_and_never_indexes_the_backup() {
    let temp = tempfile::tempdir().unwrap();
    let root = temp.path().canonicalize().unwrap();
    let rel = Path::new("설비/원본.md");
    fs::create_dir(root.join("설비")).unwrap();
    let original = "---\n종류: 노드\n이름: 발전기\n---\n보존할 본문".as_bytes();
    fs::write(root.join(rel), original).unwrap();
    let pending = NamedTempFile::new_in(&root).unwrap();
    let stopped = std::panic::catch_unwind(|| {
        let _ = install(&root, rel, original, pending, || {
            panic!("simulated interruption")
        });
    });
    assert!(stopped.is_err());
    let catalog = crate::catalog::Catalog::read(&root).unwrap();
    assert!(catalog.docs.is_empty());
    assert_eq!(catalog.warnings.len(), 1);
    let dir = fs::read_dir(root.join("설비"))
        .unwrap()
        .next()
        .unwrap()
        .unwrap()
        .path();
    assert_eq!(fs::read(dir.join("원본.md")).unwrap(), original);
}
