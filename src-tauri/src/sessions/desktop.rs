//! Windows process boundary. Only the private launcher knows a profile ID.
//! Neither a URL nor a folder supplied by a webview can start a process.
use super::*;
use crate::{workspace, WebviewWindow, Workspace};
use serde_json::{json, Value};
use std::{
    env,
    process::Command,
    thread::sleep,
    time::{Duration, Instant},
};
use tauri::Manager;
use windows::{
    core::HSTRING,
    Win32::{
        Foundation::{HANDLE, HWND, LPARAM, WPARAM},
        UI::WindowsAndMessaging::{
            GetGUIThreadInfo, GetPropW, GetWindowThreadProcessId, IsIconic, PostMessageW,
            SetForegroundWindow, SetPropW, ShowWindowAsync, GUITHREADINFO, SW_RESTORE, SW_SHOW,
            WM_CLOSE,
        },
    },
};

const REQUEST: &str = "RULEGRAPH_OPEN_PROFILE";
const ERRORS: &str = "restore-errors.json";

fn marker(instance: &str) -> HSTRING {
    HSTRING::from(format!("Rulegraph-{instance}"))
}

pub(super) fn checked_window(owner: &Owner) -> Result<HWND> {
    let hwnd = HWND(owner.hwnd as _);
    let mut pid = 0;
    // SAFETY: never act on a reused HWND or PID. Each main window publishes
    // a fresh property for this run, including the ID-less start window.
    unsafe {
        GetWindowThreadProcessId(hwnd, Some(&mut pid));
        if pid == 0
            || pid != owner.pid
            || !valid_id(&owner.instance)
            || GetPropW(hwnd, &marker(&owner.instance)).0 != hwnd.0
        {
            return Err(BUSY.into());
        }
    }
    Ok(hwnd)
}

fn activate(dir: &Path) -> Result<bool> {
    let Some(owner) = wait_owner(dir)? else {
        return Ok(false);
    };
    let hwnd = checked_window(&owner)?;
    // SAFETY: checked_window verified the live owner and its window.
    unsafe {
        let mode = if IsIconic(hwnd).as_bool() {
            SW_RESTORE
        } else {
            SW_SHOW
        };
        if !ShowWindowAsync(hwnd, mode).as_bool() {
            return Err("세션 창을 표시하지 못했습니다.".into());
        }
        if !SetForegroundWindow(hwnd).as_bool() {
            // Windows may decline foreground transfer. Do not synthesize
            // input. Check whether SW_SHOW/RESTORE activated the target.
            let thread = GetWindowThreadProcessId(hwnd, None);
            let mut info = GUITHREADINFO {
                cbSize: std::mem::size_of::<GUITHREADINFO>() as u32,
                ..Default::default()
            };
            let started = Instant::now();
            while thread == 0
                || GetGUIThreadInfo(thread, &mut info).is_err()
                || info.hwndActive != hwnd
                || IsIconic(hwnd).as_bool()
            {
                if started.elapsed() >= Duration::from_secs(2) {
                    return Err(
                        "세션 창을 앞으로 가져오지 못했습니다. 작업 표시줄에서 선택하세요.".into(),
                    );
                }
                sleep(Duration::from_millis(30));
            }
        }
    }
    Ok(true)
}

fn display(path: &Path) -> String {
    let name = path.to_string_lossy();
    if let Some(rest) = name.strip_prefix(r"\\?\UNC\") {
        return format!(r"\\{rest}");
    }
    name.strip_prefix(r"\\?\").unwrap_or(&name).to_string()
}

impl Store {
    // The child claims its own file lock before loading the folder. Report
    // success only after its real window is registered, not on process spawn.
    fn launch(&self, id: &str) -> Result<()> {
        if !valid_id(id) {
            return Err("등록된 세션을 확인하세요.".into());
        }
        let dir = self.0.join("profiles").join(id);
        if locked(&dir)? && activate(&dir)? {
            return Ok(());
        }
        let ticket = Uuid::new_v4();
        let reply = format!("{ticket}.reply");
        let mut child = Command::new(env::current_exe().map_err(error)?)
            .env(REQUEST, format!("{id}/{ticket}"))
            .spawn()
            .map_err(error)?;
        let start = Instant::now();
        loop {
            let exited = child.try_wait().map_err(error)?.is_some();
            if self.0.join(&reply).try_exists().map_err(error)? {
                let result = load(&self.0, &reply);
                let _ = fs::remove_file(self.0.join(&reply));
                return result?;
            }
            if exited || start.elapsed() >= Duration::from_secs(30) {
                return Err("세션 창이 시작되지 않았습니다.".into());
            }
            sleep(Duration::from_millis(35));
        }
    }

    fn restore(&self, ids: Vec<String>) -> Result<Option<Start>> {
        let reg = self.read()?;
        let mut failures = vec![];
        for id in ids {
            if let Err(reason) = self.launch(&id) {
                let name = reg
                    .profiles
                    .iter()
                    .find(|p| p.profile_id == id)
                    .map(|p| p.name.as_str())
                    .unwrap_or(&id);
                failures.push(if reason.starts_with(name) {
                    reason
                } else {
                    format!("{name} · {reason}")
                });
            }
        }
        if failures.is_empty() {
            return Ok(None);
        }
        let _guard = self.gate()?;
        publish(&self.0.join(ERRORS), &failures)?;
        self.blank().map(Some)
    }
}

pub struct Startup {
    pub lease: Lease,
    pub reply: Option<PathBuf>,
}

fn prepare(workspace: &Workspace) -> Result<Option<Startup>> {
    let local = env::var_os("LOCALAPPDATA").ok_or("로컬 앱 데이터 위치를 확인하세요.")?;
    let store = Store::new(PathBuf::from(local).join("GameRules"))?;
    let (lease, reply) = if let Ok(request) = env::var(REQUEST) {
        env::remove_var(REQUEST);
        let (id, ticket) = request
            .split_once('/')
            .filter(|(id, t)| valid_id(id) && valid_id(t))
            .ok_or("세션 요청을 확인하세요.")?;
        let path = store.0.join(format!("{ticket}.reply"));
        let worker = || -> Result<Option<Lease>> {
            loop {
                match store.acquire(id)? {
                    Open::Existing(dir) => {
                        if activate(&dir)? {
                            return Ok(None);
                        }
                    }
                    Open::New(lease) => {
                        let p = lease.profile.as_ref().unwrap();
                        workspace.select_scoped(
                            p.folder.clone(),
                            env::var_os("RULEGRAPH_CI_DATA_ROOT").as_deref(),
                        )?;
                        return Ok(Some(lease));
                    }
                }
            }
        };
        match worker() {
            Ok(Some(lease)) => (lease, Some(path)),
            result => {
                publish(&path, &result.map(|_| ()))?;
                return Ok(None);
            }
        }
    } else {
        loop {
            let start = match store.startup()? {
                Start::Restore(ids, _restoring) => match store.restore(ids)? {
                    Some(screen) => screen,
                    None => return Ok(None),
                },
                start => start,
            };
            match start {
                Start::Existing(dir) => {
                    if activate(&dir)? {
                        return Ok(None);
                    }
                }
                Start::Blank(lease) => break (lease, None),
                Start::Restore(..) => unreachable!(),
            }
        }
    };
    // Before Tauri creates any WebView2 environment, including reader windows.
    env::set_var("WEBVIEW2_USER_DATA_FOLDER", display(&lease.webview));
    env::set_var("GAMERULES_DATA_DIR", display(&lease.dir));
    Ok(Some(Startup { lease, reply }))
}

pub fn bootstrap(workspace: &Workspace) -> Option<Startup> {
    match prepare(workspace) {
        Ok(state) => state,
        Err(reason) => {
            rfd::MessageDialog::new()
                .set_title("Rulegraph")
                .set_description(reason)
                .set_level(rfd::MessageLevel::Error)
                .show();
            None
        }
    }
}

pub fn ready(window: &WebviewWindow) -> Result<()> {
    let lease = window.state::<Lease>();
    window.set_title(&lease.title()).map_err(error)?;
    let hwnd = window.hwnd().map_err(error)?;
    // SAFETY: this process owns the window, and the value is an opaque tag.
    unsafe { SetPropW(hwnd, &marker(&lease.instance), Some(HANDLE(hwnd.0))) }.map_err(error)?;
    lease.ready(hwnd.0 as usize)
}

pub fn respond(reply: Option<PathBuf>, result: &Result<()>) -> Result<()> {
    if let Some(path) = reply {
        publish(&path, result)?;
    }
    Ok(())
}

pub fn init(lease: &Lease) -> String {
    let config = match &lease.profile {
        Some(profile) => json!({"role":"session","name":profile.name}),
        None => json!({"role":"start"}),
    };
    format!("window.__RULEGRAPH_INSTALLED__ = {config};")
}

fn local(window: &WebviewWindow, start_only: bool) -> Result<tauri::State<'_, Lease>> {
    window
        .try_state::<Lease>()
        .filter(|lease| window.label() == "main" && (!start_only || lease.profile.is_none()))
        .ok_or_else(|| "설치판 메인 윈도우에서만 사용할 수 있습니다.".into())
}

#[tauri::command]
pub fn session_list(window: WebviewWindow) -> Result<Value> {
    let lease = local(&window, true)?;
    let store = &lease.store;
    let _guard = store.gate()?;
    let mut reg = store.read()?;
    reg.profiles.sort_by_key(|p| {
        reg.recent
            .iter()
            .position(|id| id == &p.profile_id)
            .unwrap_or(usize::MAX)
    });
    let profiles: Vec<_> = reg
        .profiles
        .iter()
        .map(|p| json!({"profileId": p.profile_id, "name": p.name, "folder": display(&p.folder)}))
        .collect();
    let failures: Vec<String> = if store.0.join(ERRORS).try_exists().map_err(error)? {
        let list = load(&store.0, ERRORS)?;
        fs::remove_file(store.0.join(ERRORS)).map_err(error)?;
        list
    } else {
        vec![]
    };
    let restoring = exclusive(&store.0.join("restore.lock"))?.is_none();
    Ok(json!({"profiles":profiles,"failures":failures,"restoring":restoring}))
}

#[tauri::command]
pub fn rename_session(window: WebviewWindow, name: String) -> Result<()> {
    local(&window, false)?.rename(&name)?;
    window
        .set_title(&format!("{} — Rulegraph", name.trim()))
        .map_err(error)
}

#[tauri::command]
pub fn show_start(window: WebviewWindow) -> Result<()> {
    let lease = local(&window, false)?;
    if lease.profile.is_none() {
        return Err("이미 시작 화면입니다.".into());
    }
    Command::new(env::current_exe().map_err(error)?)
        .env_remove(REQUEST)
        .spawn()
        .map_err(error)?;
    Ok(())
}

async fn choose(window: WebviewWindow, id: Option<String>, name: Option<String>) -> Result<()> {
    let store = local(&window, true)?.store.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let id = if let Some(id) = id {
            id
        } else {
            if let Some(name) = &name {
                folder_name(name)?;
            }
            let scope = env::var_os("RULEGRAPH_CI_DATA_ROOT");
            let selected = workspace::pick_folder(scope.clone())?;
            let Some(path) = selected else { return Ok(()) };
            if let Some(scope) = scope {
                let root = Path::new(&scope).canonicalize().map_err(error)?;
                let selected = path.canonicalize().map_err(error)?;
                if (name.is_some() && selected != root)
                    || (name.is_none() && selected.parent() != Some(root.as_path()))
                {
                    return Err("실앱 검사는 전용 예제 복사본만 열 수 있습니다.".into());
                }
            }
            match name {
                Some(name) => store.create(Some(&path), &name)?.unwrap().profile_id,
                None => store.register(&path)?.profile_id,
            }
        };
        store.launch(&id)?;
        store.remember(&id)?;
        window.close().map_err(error)
    })
    .await
    .map_err(error)?
}

#[tauri::command]
pub async fn open_session(window: WebviewWindow, profile_id: Option<String>) -> Result<()> {
    choose(window, profile_id, None).await
}

#[tauri::command]
pub async fn create_session(window: WebviewWindow, name: String) -> Result<()> {
    choose(window, None, Some(name)).await
}

#[tauri::command]
pub fn quit_all(window: WebviewWindow) -> Result<()> {
    let lease = local(&window, false)?;
    let mut owners = lease.store.quit_all()?;
    owners.sort_by_key(|o| o.pid == std::process::id());
    let windows = owners
        .iter()
        .map(checked_window)
        .collect::<Result<Vec<_>>>()?;
    for hwnd in windows {
        // SAFETY: only main windows from this locked installed registry. A
        // normal close runs the same save/reader cleanup as pressing ×.
        unsafe { PostMessageW(Some(hwnd), WM_CLOSE, WPARAM(0), LPARAM(0)) }.map_err(error)?;
    }
    Ok(())
}
