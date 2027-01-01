use crate::{sessions, WebviewWindow};
use semver::Version;
use serde::Deserialize;
use serde_json::{json, Value};
use std::{path::Path, sync::Mutex, time::Duration};
use tauri::Manager;
use tauri_plugin_updater::{Update, UpdaterExt};

const REPO: &str = "mayakori/z3-rulebook";
const CHECK_ERROR: &str =
    "공개 릴리스 정보를 확인하지 못했습니다. 연결 상태를 확인하고 다시 시도하세요.";

#[derive(Default)]
pub struct Pending(Mutex<Option<(Update, Vec<u8>)>>);

fn installed(window: &WebviewWindow) -> bool {
    if window.label() != "main"
        || !cfg!(feature = "custom-protocol")
        || sessions::portable_data().is_some()
        || window.try_state::<sessions::Session>().is_none()
    {
        return false;
    }
    let Ok(dir) = windows_registry::CURRENT_USER
        .open(r"Software\Microsoft\Windows\CurrentVersion\Uninstall\Z3 Rulebook")
        .and_then(|key| key.get_string("InstallLocation"))
    else {
        return false;
    };
    let dir = Path::new(dir.trim_matches('"'));
    dir.is_absolute()
        && dir.join("uninstall.exe").is_file()
        && std::env::current_exe().is_ok_and(|exe| exe == dir.join("rulegraph-preview.exe"))
}

#[tauri::command]
pub fn update_info(window: WebviewWindow) -> Value {
    json!({"installed": installed(&window), "version": env!("CARGO_PKG_VERSION")})
}

#[derive(Deserialize)]
struct Release {
    tag_name: String,
    prerelease: bool,
    draft: bool,
}

async fn lookup(window: &WebviewWindow, beta: bool) -> Result<Option<Update>, String> {
    if !installed(window) {
        return Err("설치판에서만 업데이트할 수 있습니다.".into());
    }
    let releases: Vec<Release> = reqwest::Client::new()
        .get(format!(
            "https://api.github.com/repos/{REPO}/releases?per_page=100"
        ))
        .header("User-Agent", "Z3-Rulebook-Updater")
        .timeout(Duration::from_secs(15))
        .send()
        .await
        .and_then(|r| r.error_for_status())
        .map_err(|_| CHECK_ERROR)?
        .json()
        .await
        .map_err(|_| CHECK_ERROR)?;
    let next = releases
        .into_iter()
        .filter(|r| !r.draft && (beta || !r.prerelease))
        .filter_map(|r| Version::parse(r.tag_name.strip_prefix('v')?).ok())
        .filter(|v| {
            v.build.is_empty()
                && (v.pre.is_empty() || (beta && v.pre.as_str().starts_with("beta.")))
        })
        .max();
    let Some(next) = next else { return Ok(None) };
    if next <= window.package_info().version {
        return Ok(None);
    }
    let base = format!("https://github.com/{REPO}/releases/download/v{next}");
    let endpoint = format!("{base}/latest.json")
        .parse()
        .map_err(|_| CHECK_ERROR)?;
    let update = window
        .app_handle()
        .updater_builder()
        .endpoints(vec![endpoint])
        .map_err(|_| CHECK_ERROR)?
        .timeout(Duration::from_secs(60))
        .build()
        .map_err(|_| CHECK_ERROR)?
        .check()
        .await
        .map_err(|_| CHECK_ERROR)?
        .ok_or(CHECK_ERROR)?;
    if update.version != next.to_string()
        || update.download_url.as_str()
            != format!("{base}/Z3-Rulebook-{next}-windows-x64-setup.exe")
    {
        return Err("버전과 설치 파일이 일치하지 않습니다.".into());
    }
    Ok(Some(update))
}

#[tauri::command]
pub async fn update_check(window: WebviewWindow, beta: bool) -> Result<Value, String> {
    Ok(lookup(&window, beta).await?.map_or(
        Value::Null,
        |u| json!({"version":u.version,"notes":u.body,"signature":u.signature}),
    ))
}

#[tauri::command]
pub async fn update_prepare(
    window: WebviewWindow,
    beta: bool,
    version: String,
    signature: String,
) -> Result<(), String> {
    if !installed(&window) {
        return Err("설치판에서만 업데이트할 수 있습니다.".into());
    }
    let session = window.state::<sessions::Session>();
    if !session.alone()? {
        return Err("다른 설치판 창을 종료한 뒤 다시 시도하세요.".into());
    }
    let update = lookup(&window, beta)
        .await?
        .filter(|u| u.version == version && u.signature == signature)
        .ok_or("후보가 변경됐습니다. 업데이트를 다시 확인하세요.")?;
    let bytes = update
        .download(|_, _| {}, || {})
        .await
        .map_err(|_| "설치 파일 다운로드 또는 서명 검증에 실패했습니다.")?;
    if !session.alone()? {
        return Err("다른 설치판 창이 열려 있습니다.".into());
    }
    *window
        .state::<Pending>()
        .0
        .lock()
        .map_err(|_| CHECK_ERROR)? = Some((update, bytes));
    Ok(())
}

#[tauri::command]
pub fn update_cancel(window: WebviewWindow) -> Result<(), String> {
    if window.label() != "main" {
        return Err("메인 창에서만 취소할 수 있습니다.".into());
    }
    window
        .state::<Pending>()
        .0
        .lock()
        .map_err(|_| CHECK_ERROR)?
        .take();
    Ok(())
}

// Installation exits the process on Windows. Only run after the normal close
// flow has flushed edits and released the last installed session.
pub fn on_exit(app: &tauri::AppHandle) {
    let Some((update, bytes)) = app
        .state::<Pending>()
        .0
        .lock()
        .ok()
        .and_then(|mut p| p.take())
    else {
        return;
    };
    let current = tauri::async_runtime::block_on(async {
        reqwest::Client::new()
            .get(format!(
                "https://api.github.com/repos/{REPO}/releases/tags/v{}",
                update.version
            ))
            .timeout(Duration::from_secs(8))
            .header("User-Agent", "Z3-Rulebook-Updater")
            .send()
            .await
            .and_then(|r| r.error_for_status())
            .is_ok()
    });
    let result = app
        .try_state::<sessions::Session>()
        .ok_or("세션을 확인할 수 없습니다.".to_owned())
        .and_then(|s| s.alone())
        .and_then(|alone| {
            if !current {
                return Err("릴리스 공개 상태를 확인할 수 없어 업데이트를 취소했습니다.".into());
            }
            if !alone {
                return Err("다른 설치판 창이 열려 있어 업데이트를 취소했습니다.".into());
            }
            update
                .install(bytes)
                .map_err(|_| "설치 프로그램을 시작하지 못했습니다.".to_owned())
        });
    if let Err(error) = result {
        rfd::MessageDialog::new()
            .set_title("Z3 Rulebook")
            .set_description(error)
            .show();
    }
}
