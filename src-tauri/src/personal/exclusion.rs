//! Only query the repository. The sole edit is the selected folder's ignore file.
use super::{transaction::publish, *};
use std::{
    io::{Read, Write},
    process::{Command, Output},
};

const RULE: &str = "/.gamerules/personal/";
const UNKNOWN: &str = "Git 제외 또는 추적 상태를 확인할 수 없습니다.";
const CONFLICT: &str = "개인 경로의 Git 제외 규칙이 충돌합니다.";
pub(super) const UNWRITABLE: &str = "이 폴더에 쓸 수 없어 개인 설정과 기록을 이 PC에 저장합니다.";

fn git(root: &Path, args: &[&str]) -> Result<Output, String> {
    let exe = if cfg!(windows) { "git.exe" } else { "git" };
    let git = std::env::split_paths(&std::env::var_os("PATH").unwrap_or_default())
        .filter(|p| p.is_absolute())
        .map(|dir| dir.join(exe))
        .find(|p| p.is_file())
        .ok_or(UNKNOWN)?;
    let mut cmd = Command::new(git);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x08000000);
    }
    for (k, _) in std::env::vars_os() {
        if k.to_string_lossy().to_ascii_uppercase().starts_with("GIT_") {
            cmd.env_remove(k);
        }
    }
    cmd.current_dir(root)
        .env("GIT_OPTIONAL_LOCKS", "0")
        .env("GIT_TERMINAL_PROMPT", "0")
        .args([
            "-c",
            "core.fsmonitor=false",
            "-c",
            "core.untrackedCache=false",
        ])
        .args(args)
        .output()
        .map_err(|_| UNKNOWN.to_string())
}

fn repository(root: &Path) -> Result<bool, String> {
    for parent in root.ancestors() {
        match fs::symlink_metadata(parent.join(".git")) {
            Ok(_) => return Ok(true),
            Err(e) if e.kind() == io::ErrorKind::NotFound => (),
            Err(_) => return Err(UNKNOWN.into()),
        }
    }
    Ok(false)
}

fn ignored(root: &Path) -> Result<bool, String> {
    // Check the directory itself: a wildcard covering one JSON file is insufficient.
    let rule = git(
        root,
        &[
            "check-ignore",
            "--no-index",
            "-v",
            "--",
            ".gamerules/personal/",
        ],
    )?;
    match rule.status.code() {
        Some(1) if rule.stdout.is_empty() && rule.stderr.is_empty() => Ok(false),
        Some(0) if rule.stderr.is_empty() => {
            let text = String::from_utf8_lossy(&rule.stdout);
            let pattern = text
                .split_once('\t')
                .and_then(|(s, _)| s.rsplit_once(':'))
                .ok_or(UNKNOWN)?
                .1;
            if pattern.starts_with('!') {
                return Err(CONFLICT.into());
            }
            Ok(true)
        }
        _ => Err(UNKNOWN.into()),
    }
}

// Never take an existing ignore file out of service, even momentarily.
// Open it without truncation and verify the same handle before appending.
fn append(root: &Path, before: &str, addition: &str) -> io::Result<()> {
    let path = storage::checked_path(root, Path::new(".gitignore"))?;
    let mut options = fs::OpenOptions::new();
    options.read(true).append(true);
    #[cfg(windows)]
    {
        use std::os::windows::fs::OpenOptionsExt;
        use windows::Win32::Storage::FileSystem::{FILE_FLAG_OPEN_REPARSE_POINT, FILE_SHARE_READ};
        options
            .share_mode(FILE_SHARE_READ.0)
            .custom_flags(FILE_FLAG_OPEN_REPARSE_POINT.0);
    }
    let mut file = options.open(&path)?;
    let meta = file.metadata()?;
    if !meta.is_file() || storage::is_link(&meta) || meta.permissions().readonly() {
        return Err(io::Error::other(UNWRITABLE));
    }
    #[cfg(windows)]
    {
        use std::os::windows::io::AsRawHandle;
        use windows::Win32::{
            Foundation::HANDLE,
            Storage::FileSystem::{GetFileInformationByHandle, BY_HANDLE_FILE_INFORMATION},
        };
        let mut info = BY_HANDLE_FILE_INFORMATION::default();
        // SAFETY: file owns this live handle throughout the metadata query.
        unsafe {
            GetFileInformationByHandle(HANDLE(file.as_raw_handle()), &mut info)?;
        }
        if info.nNumberOfLinks != 1 {
            return Err(io::Error::other(UNWRITABLE));
        }
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        file.try_lock()?;
        let current = path.symlink_metadata()?;
        if meta.nlink() != 1 || current.ino() != meta.ino() || current.dev() != meta.dev() {
            return Err(io::Error::other(UNWRITABLE));
        }
    }
    let mut bytes = Vec::new();
    (&file).take(storage::MAX_MD + 1).read_to_end(&mut bytes)?;
    if bytes != before.as_bytes() {
        return Err(io::Error::other(CONFLICT));
    }
    #[cfg(test)]
    transaction::stop("ignore");
    file.write_all(addition.as_bytes())?;
    file.sync_all()
}

pub(super) fn ensure(root: &Path) -> Result<(), String> {
    // An ancestor's ignore rules do not cross a nested repository boundary.
    let mut dir = root.to_owned();
    for component in [".gamerules", "personal"] {
        dir.push(component);
        match fs::symlink_metadata(&dir) {
            Err(e) if e.kind() == io::ErrorKind::NotFound => break,
            Ok(m) if m.is_dir() && !storage::is_link(&m) => (),
            _ => return Err(UNWRITABLE.into()),
        }
        match fs::symlink_metadata(dir.join(".git")) {
            Err(e) if e.kind() == io::ErrorKind::NotFound => (),
            _ => return Err("개인 경로에 별도 Git 저장소가 있어 제외할 수 없습니다.".into()),
        }
    }
    let repo = repository(root)?;
    if repo {
        let index = git(root, &["ls-files", "-z", "--", ".gamerules/personal"])?;
        if !index.status.success() || !index.stderr.is_empty() {
            return Err(UNKNOWN.into());
        }
        if let Some(file) = index.stdout.split(|b| *b == 0).find(|s| !s.is_empty()) {
            return Err(format!(
                "Git이 {} 경로를 이미 추적합니다. 기존 추적은 유지됩니다.",
                String::from_utf8_lossy(file)
            ));
        }
        if ignored(root)? {
            return Ok(());
        }
    }
    let old = optional(root, ".gitignore", storage::MAX_MD).map_err(|_| UNWRITABLE)?;
    let text = old.as_deref().unwrap_or("");
    let mut already = false;
    for line in text
        .trim_start_matches('\u{feff}')
        .lines()
        .map(str::trim_end)
    {
        let pattern = line.trim_start_matches('/').trim_end_matches('/');
        if matches!(pattern, ".gamerules/personal" | ".gamerules") {
            already = true;
        }
        if let Some(include) = line.strip_prefix('!') {
            if include.contains(".gamerules")
                || include.contains("personal")
                || include.trim_matches('/') == "*"
            {
                return Err(CONFLICT.into());
            }
        }
    }
    if already {
        return if repo { Err(CONFLICT.into()) } else { Ok(()) };
    }
    let newline = if text.contains("\r\n") { "\r\n" } else { "\n" };
    let mut next = text.to_owned();
    if !next.is_empty() && !next.ends_with('\n') {
        next.push_str(newline);
    }
    next.push_str(RULE);
    next.push_str(newline);
    if old.is_some() {
        append(root, text, &next[text.len()..]).map_err(|_| UNWRITABLE)?;
    } else {
        publish(root, ".gitignore", &next).map_err(|_| UNWRITABLE)?;
    }
    if optional(root, ".gitignore", storage::MAX_MD)
        .map_err(|_| UNKNOWN)?
        .as_deref()
        != Some(&next)
    {
        return Err(CONFLICT.into());
    }
    if repo && !ignored(root)? {
        return Err(UNKNOWN.into());
    }
    Ok(())
}
