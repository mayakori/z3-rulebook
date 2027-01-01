use super::*;
use crate::{pipe, AppHandle, WebviewWindow};
use std::{collections::HashSet, sync::mpsc};
use tauri::Manager;

struct Pending {
    label: String,
    request: Option<V>,
    tx: mpsc::Sender<V>,
}
#[derive(Default)]
pub struct Bridge {
    pending: Mutex<HashMap<String, Pending>>,
    ready: Mutex<HashSet<String>>,
}

#[tauri::command]
pub fn control_take(window: WebviewWindow, token: String) -> Res<V> {
    window
        .state::<Bridge>()
        .pending
        .lock()
        .map_err(|_| "BUSY")?
        .get_mut(&token)
        .filter(|p| p.label == window.label())
        .and_then(|p| p.request.take())
        .ok_or("DENIED".into())
}
#[tauri::command]
pub fn control_reply(window: WebviewWindow, token: String, payload: V) -> Res<()> {
    let bridge = window.state::<Bridge>();
    let map = bridge.pending.lock().map_err(|_| "BUSY")?;
    let reply = map
        .get(&token)
        .filter(|p| p.request.is_none() && p.label == window.label())
        .ok_or("DENIED")?;
    reply
        .tx
        .send(payload)
        .map_err(|_| "APPLY_UNCONFIRMED".into())
}
#[tauri::command]
pub fn control_ready(window: WebviewWindow) -> Res<()> {
    let bridge = window.state::<Bridge>();
    let mut ready = bridge.ready.lock().map_err(|_| "BUSY")?;
    if window.label() != "main" {
        ready.insert(window.label().into());
        return Ok(());
    }
    if ready.contains("main") {
        return Ok(());
    }
    let (id, mode) = if let Some(dev) = window.try_state::<crate::dev::Profile>() {
        (dev.session_id, "dev")
    } else {
        (
            window
                .try_state::<crate::sessions::StartupScript>()
                .ok_or("SESSION_UNAVAILABLE")?
                .1,
            "prod",
        )
    };
    let base = pipe::directory()?;
    let launch = std::env::var("RULEGRAPH_CLI_LAUNCH")
        .ok()
        .filter(|s| api::uuid(s).is_ok());
    let meta = json!({"mode":mode,"title":window.title().unwrap_or_default(),"launch":launch});
    let server = pipe::Server::bind(&base, id, meta.clone()).map_err(|e| e.to_string())?;
    let svc = Service::new(id, base, meta);
    let app = window.app_handle().clone();
    std::thread::spawn(move || {
        server.listen(move |q| svc.handle(&app.state::<Workspace>(), &app, q))
    });
    ready.insert("main".into());
    Ok(())
}
pub fn forget(app: &AppHandle, label: &str) {
    if let Some(bridge) = app.try_state::<Bridge>() {
        if let Ok(mut guard) = bridge.ready.lock() {
            guard.remove(label);
        }
    }
    if label == "main" {
        let id = app
            .try_state::<crate::sessions::StartupScript>()
            .map(|s| s.1)
            .or_else(|| app.try_state::<crate::dev::Profile>().map(|s| s.session_id));
        if let (Some(id), Ok(path)) = (id, pipe::directory()) {
            let _ = std::fs::remove_file(path.join(format!("{id}.json")));
        }
    }
}
fn web(win: &WebviewWindow, request: V) -> Res<V> {
    let bridge = win.state::<Bridge>();
    let token = now_id();
    let (tx, rx) = mpsc::channel();
    bridge.pending.lock().map_err(|_| "BUSY")?.insert(
        token.clone(),
        Pending {
            label: win.label().into(),
            request: Some(request),
            tx,
        },
    );
    // Only a locally generated UUID enters the static invocation. All arguments
    // travel as serialized data via a single-use, window-bound command.
    let sent = win.eval(format!("window.__rulegraphDispatch?.('{token}')"));
    let reply = if sent.is_ok() {
        rx.recv_timeout(Duration::from_secs(8)).ok()
    } else {
        None
    };
    bridge.pending.lock().map_err(|_| "BUSY")?.remove(&token);
    let mut reply = reply.ok_or("APPLY_UNCONFIRMED:no reply from window")?;
    if let Some(e) = reply["error"].as_str() {
        return Err(bound(e));
    }
    Ok(reply["result"].take())
}
// WebView2 normally puts keyboard focus on a child HWND. Observe the
// target's GUI thread, not the foreground window of another desktop.
pub(crate) fn focused(w: &WebviewWindow) -> bool {
    use windows::Win32::UI::WindowsAndMessaging::{
        GetGUIThreadInfo, GetWindowThreadProcessId, IsChild, GUITHREADINFO,
    };
    let Ok(h) = w.hwnd() else { return false };
    let mut info = GUITHREADINFO {
        cbSize: std::mem::size_of::<GUITHREADINFO>() as u32,
        ..Default::default()
    };
    unsafe {
        let tid = GetWindowThreadProcessId(h, None);
        tid != 0
            && GetGUIThreadInfo(tid, &mut info).is_ok()
            && info.hwndActive == h
            && (info.hwndFocus == h || IsChild(h, info.hwndFocus).as_bool())
    }
}
impl Ui for AppHandle {
    fn open(&self, ws: &Workspace, path: &Path, expected: Option<&str>) -> Res<String> {
        let scope = std::env::var_os("RULEGRAPH_CI_DATA_ROOT");
        let root = Workspace::scoped_root(path.to_owned(), scope.as_deref())?;
        let target = crate::sessions::FolderRef::capture(&root)?;
        let mut guard = ws.current.lock().map_err(|_| "BUSY")?;
        if guard.as_ref().map(|f| f.id.as_str()) != expected {
            return Err("TARGET_CHANGED".into());
        }
        if ws.draft_owner(None).is_some() {
            return Err("BUSY:세부 문서 편집을 먼저 마쳐 주세요.".into());
        }
        let mut folder = Folder::open(target.path.clone(), Some(target.clone()))?;
        if let Some(profile) = self.try_state::<crate::dev::Profile>() {
            folder.personal = Some(crate::personal::Store::development(
                &target.path,
                profile.appdata(),
            ));
        }
        if let Some(session) = self.try_state::<crate::sessions::Session>() {
            session.selected(&target)?;
            if folder.personal.is_none() {
                folder.local_canvases = Some(crate::personal::Store::development(
                    &target.path,
                    session.local_root(),
                ));
            }
        }
        let id = folder.id.clone();
        *guard = Some(folder);
        Ok(id)
    }
    fn call(&self, command: &str, args: &V, project: Option<&str>) -> Res<V> {
        let label = args["windowId"].as_str().unwrap_or("main");
        let w = self.get_webview_window(label).ok_or("TARGET_CHANGED")?;
        let bad = |_| "APPLY_UNCONFIRMED".to_owned();
        if command.starts_with("window.") {
            if label != "main" && label != "settings"
                && self.state::<Workspace>().binding(label)?.project != project.unwrap_or_default()
            {
                return Err("TARGET_CHANGED".into());
            }
            match command {
                "window.close" => {
                    w.close().map_err(bad)?;
                    return Ok(json!({"windowId":label,"closeRequested":true}));
                }
                "window.minimize" => w.minimize().map_err(bad)?,
                "window.restore" => w.unminimize().map_err(bad)?,
                "window.focus" => w.set_focus().map_err(bad)?,
                _ => return Err("UNSUPPORTED_COMMAND".into()),
            }
            return Ok(
                json!({"windowId":label,"focused":focused(&w),"minimized":w.is_minimized().map_err(bad)?}),
            );
        }
        let mut receipt = web(&w, json!({"command":command,"args":args,"project":project}))?;
        if command == "state" {
            let mut windows: Vec<_> = self.webview_windows().into_keys().collect();
            windows.sort();
            receipt["windows"] = json!(windows);
        }
        if command == "document.open" {
            let id = string(&receipt, "windowId")?.to_owned();
            let reader = self
                .get_webview_window(&id)
                .ok_or("APPLY_UNCONFIRMED:reader missing")?;
            let binding = self.state::<Workspace>().binding(&id)?;
            if binding.id != args["documentId"] || binding.project != project.unwrap_or_default() {
                return Err("TARGET_CHANGED".into());
            }
            let start = Instant::now();
            while !self
                .state::<Bridge>()
                .ready
                .lock()
                .map_err(|_| "BUSY")?
                .contains(&id)
            {
                if start.elapsed() > Duration::from_secs(8) {
                    return Err("APPLY_UNCONFIRMED:reader not ready".into());
                }
                std::thread::sleep(Duration::from_millis(30))
            }
            reader
                .set_focus()
                .map_err(|_| "APPLY_UNCONFIRMED:focus request failed")?;
            receipt = web(
                &reader,
                json!({"command":"locate","args":args,"project":project}),
            )?;
            if receipt["documentId"] != args["documentId"]
                || receipt["line"] != args["line"]
                || args.get("line").is_some() && receipt["highlighted"] != true
            {
                return Err("APPLY_UNCONFIRMED:position missing".into());
            }
            let check = Instant::now();
            while !focused(&reader) {
                if check.elapsed() > Duration::from_millis(900) {
                    return Err("APPLY_UNCONFIRMED:reader focus not observed".into());
                }
                std::thread::sleep(Duration::from_millis(25))
            }
            receipt["windowId"] = json!(id);
            receipt["focused"] = json!(true);
            receipt["applied"] = json!(true);
        }
        Ok(receipt)
    }
}
