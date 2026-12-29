//! Local Windows byte pipes. A discovery file is only a hint. Verify both
//! endpoint processes and the logon before sending any application data.
use crate::api::{self, Res, MAX};
use serde_json::{json, Value as V};
use std::{
    fs::{self, File, OpenOptions},
    io::{self, BufRead, BufReader, Read, Write},
    os::windows::{
        fs::OpenOptionsExt,
        io::{AsRawHandle, FromRawHandle},
    },
    path::{Path, PathBuf},
};
use uuid::Uuid;
use windows::{
    core::HSTRING,
    Win32::{
        Foundation::{CloseHandle, ERROR_PIPE_CONNECTED, HANDLE},
        Security::{GetTokenInformation, TokenStatistics, TOKEN_QUERY, TOKEN_STATISTICS},
        Storage::FileSystem::{
            FILE_FLAG_FIRST_PIPE_INSTANCE, PIPE_ACCESS_DUPLEX, SECURITY_IDENTIFICATION,
            SECURITY_SQOS_PRESENT,
        },
        System::{Pipes::*, Threading::*},
    },
};
pub fn directory() -> Res<PathBuf> {
    let mut p = PathBuf::from(std::env::var_os("LOCALAPPDATA").ok_or("SESSION_UNAVAILABLE")?);
    if !p.is_absolute() {
        return Err("SESSION_UNAVAILABLE".into());
    }
    for component in ["GameRules", "control-v2"] {
        p.push(component);
        if !p.exists() {
            let _ = fs::create_dir(&p);
        }
        if !p.is_dir()
            || fs::symlink_metadata(&p).map_or(true, |m| {
                use std::os::windows::fs::MetadataExt;
                m.file_attributes() & 0x400 != 0
            })
        {
            return Err("DENIED".into());
        }
    }
    p.canonicalize().map_err(|_| "DENIED".into())
}
fn pipe(id: Uuid) -> String {
    format!(r"\\.\pipe\Rulegraph.v2.{id}")
}
fn process(pid: u32) -> io::Result<(u64, u64)> {
    struct Owned(HANDLE);
    impl Drop for Owned {
        fn drop(&mut self) {
            unsafe {
                let _ = CloseHandle(self.0);
            }
        }
    }
    // SAFETY: all out pointers refer to initialized, correctly sized storage.
    unsafe {
        let p = Owned(OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid)?);
        let mut token = HANDLE::default();
        OpenProcessToken(p.0, TOKEN_QUERY, &mut token)?;
        let token = Owned(token);
        let mut info = TOKEN_STATISTICS::default();
        let mut written = 0;
        GetTokenInformation(
            token.0,
            TokenStatistics,
            Some(std::ptr::from_mut(&mut info).cast()),
            std::mem::size_of_val(&info) as u32,
            &mut written,
        )?;
        let luid = info.AuthenticationId;
        let (mut start, mut end, mut kernel, mut user) = Default::default();
        GetProcessTimes(p.0, &mut start, &mut end, &mut kernel, &mut user)?;
        Ok((
            (luid.HighPart as u64) << 32 | luid.LowPart as u64,
            (start.dwHighDateTime as u64) << 32 | start.dwLowDateTime as u64,
        ))
    }
}
fn peer(f: &File, server: bool) -> io::Result<(u32, u64)> {
    let mut pid = 0;
    let handle = HANDLE(f.as_raw_handle());
    unsafe {
        if server {
            GetNamedPipeServerProcessId(handle, &mut pid)?
        } else {
            GetNamedPipeClientProcessId(handle, &mut pid)?
        }
    }
    let (login, start) = process(pid)?;
    if login != process(std::process::id())?.0 {
        return Err(io::ErrorKind::PermissionDenied.into());
    }
    Ok((pid, start))
}
fn send(f: &File, v: &V) -> io::Result<()> {
    let mut bytes = serde_json::to_vec(v)?;
    if bytes.len() > MAX {
        return Err(io::ErrorKind::InvalidData.into());
    }
    bytes.push(b'\n');
    (&*f).write_all(&bytes)
}
fn receive(f: &File) -> io::Result<V> {
    let mut buf = vec![];
    BufReader::new(f.take(MAX as u64 + 2)).read_until(b'\n', &mut buf)?;
    if buf.pop() != Some(b'\n') {
        return Err(io::ErrorKind::UnexpectedEof.into());
    }
    api::decode(&buf).map_err(|_| io::ErrorKind::InvalidData.into())
}
pub fn metadata(dir: &Path, id: Uuid) -> io::Result<V> {
    let mut bytes = vec![];
    File::open(dir.join(format!("{id}.json")))?
        .take(8193)
        .read_to_end(&mut bytes)?;
    let info: V = serde_json::from_slice(&bytes)?;
    let pid = info["pid"].as_u64().ok_or(io::ErrorKind::InvalidData)? as u32;
    let (login, start) = process(pid)?;
    if info["sessionId"] != id.to_string()
        || info["start"] != start
        || login != process(std::process::id())?.0
    {
        return Err(io::ErrorKind::PermissionDenied.into());
    }
    Ok(info)
}
pub fn exchange(dir: &Path, id: Uuid, request: &V) -> Res<V> {
    let info = metadata(dir, id).map_err(|_| "SESSION_UNAVAILABLE")?;
    let f = OpenOptions::new()
        .read(true)
        .write(true)
        .security_qos_flags(SECURITY_SQOS_PRESENT.0 | SECURITY_IDENTIFICATION.0)
        .open(pipe(id))
        .map_err(|_| "SESSION_UNAVAILABLE")?;
    let (pid, start) = peer(&f, true).map_err(|_| "SESSION_UNAVAILABLE")?;
    if info["pid"] != pid || info["start"] != start {
        return Err("SESSION_UNAVAILABLE".into());
    }
    send(&f, request).map_err(|_| "DISCONNECTED")?;
    let v = receive(&f).map_err(|_| "DISCONNECTED")?;
    if v["sessionId"] != id.to_string() || v["requestId"] != request["requestId"] {
        return Err("TARGET_CHANGED".into());
    }
    Ok(v)
}
pub struct Server {
    file: File,
    id: Uuid,
    path: PathBuf,
}
impl Drop for Server {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.path);
    }
}
fn create(id: Uuid, first: bool) -> io::Result<File> {
    let mut flags = PIPE_ACCESS_DUPLEX;
    if first {
        flags |= FILE_FLAG_FIRST_PIPE_INSTANCE;
    }
    unsafe {
        let h = CreateNamedPipeW(
            &HSTRING::from(pipe(id)),
            flags,
            PIPE_REJECT_REMOTE_CLIENTS,
            32,
            MAX as u32 + 2,
            MAX as u32 + 2,
            1000,
            None,
        );
        if h.is_invalid() {
            return Err(io::Error::last_os_error());
        }
        Ok(File::from_raw_handle(h.0))
    }
}
impl Server {
    pub fn bind(dir: &Path, id: Uuid, mut meta: V) -> io::Result<Self> {
        let file = create(id, true)?;
        let path = dir.join(format!("{id}.json"));
        let pid = std::process::id();
        if let Some(nonce) = meta["launch"].as_str() {
            let ticket = api::uuid(nonce).map_err(|_| io::ErrorKind::InvalidData)?;
            // A Rust rebuild inherits the dev launcher's environment. Only
            // the first process may respond to this launch, even after exit.
            let mut claim = tempfile::NamedTempFile::new_in(dir)?;
            claim.write_all(id.to_string().as_bytes())?;
            claim.as_file().sync_all()?;
            if let Err(e) = claim.persist_noclobber(dir.join(format!("bound-{ticket}"))) {
                if e.error.kind() != io::ErrorKind::AlreadyExists {
                    return Err(e.error);
                }
                meta["launch"] = V::Null;
            }
        }
        let mut tmp = tempfile::NamedTempFile::new_in(dir)?;
        serde_json::to_writer(
            &mut tmp,
            &json!({"sessionId":id.to_string(),"pid":pid,"start":process(pid)?.1,"meta":meta}),
        )?;
        tmp.persist_noclobber(&path).map_err(|e| e.error)?;
        Ok(Self { file, id, path })
    }
    fn accept(&mut self) -> io::Result<File> {
        unsafe {
            if let Err(err) = ConnectNamedPipe(HANDLE(self.file.as_raw_handle()), None) {
                if err.code() != ERROR_PIPE_CONNECTED.to_hresult() {
                    return Err(err.into());
                }
            }
        }
        Ok(std::mem::replace(&mut self.file, create(self.id, false)?))
    }
    fn serve(f: File, handle: impl FnOnce(V) -> V) -> io::Result<()> {
        peer(&f, false)?;
        let req = receive(&f)?;
        send(&f, &handle(req))
    }
    #[cfg(test)]
    pub fn once(mut self, handle: impl FnOnce(V) -> V) -> io::Result<()> {
        Self::serve(self.accept()?, handle)
    }
    pub fn listen(mut self, handle: impl Fn(V) -> V + Send + Sync + 'static) {
        let callback = std::sync::Arc::new(handle);
        while let Ok(f) = self.accept() {
            let request = callback.clone();
            std::thread::spawn(move || {
                let _ = Self::serve(f, move |v| request(v));
            });
        }
    }
}
