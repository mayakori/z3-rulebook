//! Console entry point. No shell evaluation or general path based execution.
#[path = "../api.rs"]
mod api;
#[cfg(windows)]
#[path = "../pipe.rs"]
pub mod pipe;
use api::{string, Res};
use serde_json::{json, Value as V};
use std::{
    fs,
    io::{self, Read},
    path::{Path, PathBuf},
    time::{Duration, Instant},
};
use uuid::Uuid;

fn main() {
    let result = run().unwrap_or_else(|e| api::error(&e));
    let code = result["exitCode"].as_i64().unwrap_or(0) as i32;
    println!("{result}");
    std::process::exit(code)
}
fn run() -> Res<V> {
    let argv: Vec<_> = std::env::args().skip(1).collect();
    let args: Vec<_> = argv.iter().map(String::as_str).collect();
    let request = match args.as_slice() {
        [] | ["--help"] | ["help"] | ["help", "--json"] => {
            let mut h = api::index();
            h["usage"] = json!([
                api::GUIDE_HELP,
                "gamerules help document.open --json",
                "gamerules sessions",
                "gamerules app.state --session <UUID>",
                "gamerules call --stdin"
            ]);
            return Ok(h);
        }
        ["help", "data"] | ["help", "data", "--json"] => {
            return Ok(json!({"v":2, "markdown":api::DATA_GUIDE}));
        }
        ["help", cmd] | ["help", cmd, "--json"] | [cmd, "--help"] => {
            return api::help(cmd).ok_or("UNSUPPORTED_COMMAND".into())
        }
        ["call", "--stdin"] => {
            let mut b = vec![];
            io::stdin()
                .take(api::MAX as u64 + 3)
                .read_to_end(&mut b)
                .map_err(|_| "INVALID_REQUEST")?;
            if b.last() == Some(&b'\n') {
                b.pop();
                if b.last() == Some(&b'\r') {
                    b.pop();
                }
            }
            api::decode(&b)?
        }
        _ => api::arguments(&args)?,
    };
    api::validate(&request)?;
    if request.to_string().len() > api::MAX {
        return Err("REQUEST_TOO_LARGE".into());
    }
    #[cfg(windows)]
    {
        let (tx, rx) = std::sync::mpsc::channel();
        let timeout = if api::starting(&request) { 210 } else { 45 };
        std::thread::spawn(move || {
            let _ = tx.send(dispatch(request));
        });
        rx.recv_timeout(Duration::from_secs(timeout))
            .map_err(|_| "TIMEOUT")?
    }
    #[cfg(not(windows))]
    Err("SESSION_UNAVAILABLE".into())
}
#[cfg(windows)]
fn sessions(dir: &Path) -> Vec<V> {
    fs::read_dir(dir)
        .into_iter()
        .flatten()
        .flatten()
        .filter_map(|f| {
            let name = f.file_name();
            let key = api::uuid(name.to_str()?.strip_suffix(".json")?).ok()?;
            let mut meta = pipe::metadata(dir, key).ok()?["meta"].clone();
            if !meta.is_object() {
                return None;
            }
            meta["sessionId"] = json!(key.to_string());
            Some(meta)
        })
        .collect()
}
#[cfg(windows)]
fn bound_session(dir: &Path, ticket: &str) -> Res<Option<V>> {
    let key = api::uuid(ticket)?;
    let id = match fs::read_to_string(dir.join(format!("bound-{key}"))) {
        Ok(id) => api::uuid(&id)?,
        Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(None),
        Err(_) => return Err("REQUEST_NOT_FOUND".into()),
    };
    let Ok(entry) = pipe::metadata(dir, id) else {
        return Ok(None);
    };
    if entry["meta"]["launch"] != ticket {
        return Err("TARGET_CHANGED".into());
    }
    let mut meta = entry["meta"].clone();
    meta["sessionId"] = json!(id.to_string());
    Ok(Some(meta))
}
#[cfg(windows)]
fn dispatch(mut q: V) -> Res<V> {
    let dir = pipe::directory()?;
    if q["command"] == "sessions" {
        return Ok(json!({"v":2,"exitCode":0,"sessions":sessions(&dir)}));
    }
    if q["command"] == "startup.get" {
        let key = api::uuid(string(&q["args"], "targetRequestId")?)?;
        let marker = dir.join(format!("launch-{key}"));
        let entry = fs::read_to_string(&marker).map_err(|_| "REQUEST_NOT_FOUND")?;
        let id = entry.lines().nth(1).ok_or("REQUEST_NOT_FOUND")?;
        let live = bound_session(&dir, id)?;
        if live.is_none()
            && marker
                .metadata()
                .ok()
                .and_then(|m| m.modified().ok()?.elapsed().ok())
                .is_none_or(|t| t.as_secs() > 200)
        {
            return Err("REQUEST_NOT_FOUND".into());
        }
        return Ok(
            json!({"v":2,"exitCode":0,"requestId":key.to_string(),"sessionId":live.as_ref().map(|m|&m["sessionId"]),"status":if live.is_some(){"connected"}else{"starting"}}),
        );
    }
    if q["command"] == "folder.open" && api::starting(&q) {
        let candidates: Vec<_> = sessions(&dir)
            .into_iter()
            .filter(|s| s["mode"] == "prod")
            .collect();
        if !candidates.is_empty() {
            let mut e = api::error("TARGET_REQUIRED");
            e["candidates"] = json!(candidates);
            return Ok(e);
        }
        q["command"] = json!("session.open");
        q["args"]["mode"] = json!("prod");
    }
    if api::starting(&q) {
        start(&dir, &mut q)?
    }
    let id = api::uuid(string(&q, "sessionId")?)?;
    pipe::exchange(&dir, id, &q)
}
#[cfg(windows)]
fn dev_tree(path: &str) -> Res<PathBuf> {
    let tree = Path::new(path)
        .canonicalize()
        .map_err(|_| "INVALID_REQUEST")?;
    let trusted = Path::new(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .unwrap()
        .canonicalize()
        .map_err(|_| "DENIED")?;
    if tree != trusted {
        let source = trusted.join(".git").join("worktrees");
        let found = fs::read_dir(source)
            .into_iter()
            .flatten()
            .flatten()
            .any(|p| {
                fs::read_to_string(p.path().join("gitdir"))
                    .ok()
                    .and_then(|s| Path::new(s.trim()).canonicalize().ok())
                    == Some(tree.join(".git"))
            });
        if !found {
            return Err("DENIED:unregistered worktree".into());
        }
    }
    if !tree.join("src-tauri/dev.mjs").is_file() {
        return Err("INVALID_REQUEST".into());
    }
    Ok(tree)
}
#[cfg(windows)]
fn start(dir: &Path, q: &mut V) -> Res<()> {
    use sha2::{Digest, Sha256};
    use std::{
        io::Write,
        os::windows::process::CommandExt,
        process::{Command, Stdio},
    };
    let standalone = q["command"] == "session.open";
    let args = if standalone {
        q["args"].clone()
    } else {
        q["args"]["actions"][0]["args"].clone()
    };
    api::check_args("session.open", &args)?;
    let mode = string(&args, "mode")?;
    let folder = Path::new(string(&args, "folder")?);
    if !folder.is_absolute() || !folder.is_dir() {
        return Err("INVALID_REQUEST:folder".into());
    }
    let key = api::uuid(string(q, "requestId")?)?;
    let mut cmd = match mode {
        "prod" if args.get("worktree").is_none() => {
            let parent = std::env::current_exe()
                .map_err(|_| "SESSION_UNAVAILABLE")?
                .parent()
                .unwrap()
                .to_owned();
            let exe = ["Rulegraph-Barebone.exe", "rulegraph-preview.exe"]
                .iter()
                .map(|p| parent.join(p))
                .find(|p| p.is_file())
                .ok_or("SESSION_UNAVAILABLE:missing desktop executable")?;
            Command::new(exe)
        }
        "dev" => {
            let root = dev_tree(string(&args, "worktree")?)?;
            let mut c = Command::new("node.exe");
            c.arg(root.join("src-tauri/dev.mjs")).current_dir(root);
            c
        }
        _ => return Err("INVALID_REQUEST:mode".into()),
    };
    let marker = dir.join(format!("launch-{key}"));
    let hash = format!("{:x}", Sha256::digest(q.to_string().as_bytes()));
    let nonce = Uuid::new_v4().to_string();
    let mut tmp = tempfile::NamedTempFile::new_in(dir).map_err(|_| "DENIED")?;
    writeln!(tmp, "{hash}\n{nonce}").map_err(|_| "DENIED")?;
    let (ticket, mut child) = if tmp.persist_noclobber(&marker).is_ok() {
        // Console pipes passed by an AI host may be inheritable even with
        // Stdio::null(). Do not let the long-lived desktop keep them open.
        use std::os::windows::io::AsRawHandle;
        use windows::Win32::Foundation::{
            SetHandleInformation, HANDLE, HANDLE_FLAGS, HANDLE_FLAG_INHERIT,
        };
        for h in [
            io::stdin().as_raw_handle(),
            io::stdout().as_raw_handle(),
            io::stderr().as_raw_handle(),
        ] {
            if !h.is_null() {
                // SAFETY: standard handles are borrowed, never closed here.
                unsafe {
                    let _ = SetHandleInformation(HANDLE(h), HANDLE_FLAG_INHERIT.0, HANDLE_FLAGS(0));
                }
            }
        }
        let child = cmd
            .env("RULEGRAPH_CLI_LAUNCH", &nonce)
            .env_remove("RULEGRAPH_RESTORE_TICKET")
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .creation_flags(0x08000000)
            .spawn()
            .map_err(|e| format!("EXECUTION_ERROR:{e}"))?;
        (nonce, Some(child))
    } else {
        let entry = fs::read_to_string(marker).map_err(|_| "REQUEST_NOT_FOUND")?;
        if entry.lines().next() != Some(&hash) {
            return Err("ID_REUSED".into());
        }
        (
            entry.lines().nth(1).ok_or("REQUEST_NOT_FOUND")?.to_owned(),
            None,
        )
    };
    let start = Instant::now();
    let id = loop {
        if let Some(meta) = bound_session(dir, &ticket)? {
            if meta["mode"] != mode {
                return Err("TARGET_CHANGED".into());
            }
            break meta["sessionId"].clone();
        }
        if child.is_none() {
            return Err("REQUEST_NOT_FOUND".into());
        }
        if child
            .as_mut()
            .unwrap()
            .try_wait()
            .map_err(|_| "EXECUTION_ERROR")?
            .is_some()
        {
            return Err(if mode == "dev" {
                "WORKTREE_IN_USE"
            } else {
                "SESSION_UNAVAILABLE"
            }
            .into());
        }
        if start.elapsed().as_secs() > if mode == "dev" { 180 } else { 30 } {
            return Err("TIMEOUT".into());
        }
        std::thread::sleep(Duration::from_millis(100))
    };
    let first = json!({"command":"folder.open","args":{"folder":folder}});
    if standalone {
        q["command"] = json!("plan.apply");
        q["args"] = json!({"actions":[first]})
    } else {
        q["args"]["actions"][0] = first
    }
    q["sessionId"] = id;
    q["project"] = V::Null;
    q["ifRevision"] = json!(0);
    Ok(())
}
