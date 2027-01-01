#![cfg_attr(target_os = "windows", windows_subsystem = "windows")]

#[cfg(any(test, all(windows, feature = "desktop")))]
mod caption;
mod catalog;
#[cfg(any(test, all(windows, feature = "desktop")))]
mod ci_webview;
pub mod api;
#[cfg(windows)]
pub mod pipe;
mod dev;
mod markdown;
mod personal;
mod report;
mod sessions;
mod storage;
mod window_snap;
#[cfg(all(windows, feature = "desktop", not(test)))]
mod tray;
#[cfg(all(windows, feature = "desktop", not(test)))]
mod updates;
mod workspace;
#[cfg(all(windows, not(test), feature = "desktop"))]
use workspace::control::desktop;
use workspace::Workspace;

use std::sync::Mutex;
#[cfg(not(test))]
use std::sync::atomic::Ordering;
#[cfg(test)]
use tauri::WebviewWindowBuilder;
#[cfg(not(test))]
use tauri::{AppHandle, WebviewWindow};
use tauri::{Manager, PhysicalPosition, PhysicalSize, WebviewUrl};

// The actual IPC handler is compiled against the mock runtime in every unit test.
#[cfg(test)]
type AppHandle = tauri::AppHandle<tauri::test::MockRuntime>;
#[cfg(test)]
type WebviewWindow = tauri::WebviewWindow<tauri::test::MockRuntime>;

// Only these local documents may be opened. The frontend cannot supply a URL, title or window label.
const DOCUMENTS: &[(&str, &str)] = &[
    ("c", "출력 상한"),
    ("m", "증기 공급 조건"),
    ("b", "강화 효과"),
    ("d", "석유 공급 조건"),
    ("def-t", "증기터빈 정의"),
    ("def-o", "석유 발전기 정의"),
    ("def-s", "증기 정의"),
    ("def-f", "석유 정의"),
    ("def-u", "출력 강화 정의"),
];

fn document_title(id: &str) -> Option<&'static str> {
    DOCUMENTS
        .iter()
        .find_map(|&(key, title)| (key == id).then_some(title))
}

fn restore(win: &WebviewWindow) -> tauri::Result<()> {
    if win.is_minimized()? {
        win.unminimize()?;
    }
    win.show()
}

#[derive(Clone, Copy, Debug, PartialEq)]
struct Bounds {
    x: i32,
    y: i32,
    width: u32,
    height: u32,
}

// Size the three-pane workspace once, before it becomes visible. The
// builder and work area are both in logical units, independent of Windows DPI.
fn main_size(percent: u16, work: Option<(f64, f64)>) -> (f64, f64) {
    let zoom = f64::from(percent) / 100.;
    let width = (1440. * zoom).max(1216.);
    let height = (900. * zoom).max(746.);
    match work {
        Some((w, h)) => (
            width.min((w * 0.92).floor().max(680.)).min(w),
            height.min((h * 0.92).floor().max(510.)).min(h),
        ),
        None => (width, height),
    }
}

fn split(area: Bounds) -> [Bounds; 2] {
    let gap = 8;
    let width = area.width.saturating_sub(3 * gap) / 2;
    let left = Bounds {
        x: area.x + gap as i32,
        y: area.y + gap as i32,
        width,
        height: area.height.saturating_sub(2 * gap),
    };
    [
        left,
        Bounds {
            x: left.x + (width + gap) as i32,
            ..left
        },
    ]
}

// Screen positions and the monitor work area include the non-client frame, set_size does not.
fn move_into(win: &WebviewWindow, slot: Bounds) -> tauri::Result<()> {
    restore(win)?;
    if win.is_maximized()? {
        win.unmaximize()?;
    }
    win.set_position(PhysicalPosition::new(slot.x, slot.y))?;
    let outer = win.outer_size()?;
    let inner = win.inner_size()?;
    win.set_size(PhysicalSize::new(
        slot.width
            .saturating_sub(outer.width.saturating_sub(inner.width))
            .max(1),
        slot.height
            .saturating_sub(outer.height.saturating_sub(inner.height))
            .max(1),
    ))?;
    win.set_position(PhysicalPosition::new(slot.x, slot.y))
}

fn compare_windows(source: &WebviewWindow, target: &WebviewWindow) -> tauri::Result<()> {
    if let Some(monitor) = source.current_monitor()? {
        let area = monitor.work_area();
        let [left, right] = split(Bounds {
            x: area.position.x,
            y: area.position.y,
            width: area.size.width,
            height: area.size.height,
        });
        move_into(source, left)?;
        move_into(target, right)?;
        source.set_focus()?;
    }
    Ok(())
}

fn detail_window(
    app: &AppHandle,
    source: &WebviewWindow,
    id: &str,
    title: &str,
) -> tauri::Result<WebviewWindow> {
    let label = format!("detail-{id}");
    if let Some(existing) = app.get_webview_window(&label) {
        return Ok(existing);
    }

    // No parent/owner. Each document has its own top-level OS window and taskbar entry.
    let win = dev::window(
        app,
        label,
        WebviewUrl::App("detail.html".into()),
        &format!("{title} — Z3 Rulebook"),
    )
    .zoom_hotkeys_enabled(false)
    .inner_size(858., 665.)
    .min_inner_size(360., 290.)
    .resizable(true)
    .skip_taskbar(false)
    .visible(false)
    .prevent_overflow()
    .build()?;
    if let Some(monitor) = source.current_monitor()? {
        let area = monitor.work_area();
        let size = win.outer_size()?;
        let offset = ((app.webview_windows().len().saturating_sub(2) % 6) * 30) as u32;
        let dx = area.size.width.saturating_sub(size.width);
        let dy = area.size.height.saturating_sub(size.height);
        win.set_position(PhysicalPosition::new(
            area.position.x + (dx / 3 + offset).min(dx) as i32,
            area.position.y + (dy / 3 + offset).min(dy) as i32,
        ))?;
    }
    Ok(win)
}

fn show_document(window: &WebviewWindow, id: &str, compare: bool) -> Result<WebviewWindow, String> {
    let title = document_title(id).ok_or("등록되지 않은 명제입니다.")?;
    if compare {
        let source = window
            .label()
            .strip_prefix("detail-")
            .filter(|key| document_title(key).is_some())
            .ok_or("설명 창에서 비교할 수 있습니다.")?;
        if source == id {
            return Err("비교할 다른 명제를 선택하세요.".into());
        }
    }
    static OPENING: Mutex<()> = Mutex::new(());
    let _guard = OPENING.lock().map_err(|_| "창을 열 수 없습니다.")?;
    let detail =
        detail_window(window.app_handle(), window, id, title).map_err(|e| e.to_string())?;
    restore(&detail).map_err(|e| e.to_string())?;
    if compare {
        compare_windows(window, &detail).map_err(|e| e.to_string())?;
    }
    detail.set_focus().map_err(|e| e.to_string())?;
    Ok(detail)
}

// WebView2 creation must run outside the synchronous IPC handler on Windows.
#[tauri::command]
async fn open_detail(window: WebviewWindow, id: String, compare: bool) -> Result<(), String> {
    show_document(&window, &id, compare).map(|_| ())
}

// The shared frontend handles Ctrl+wheel. Disable the native duplicate zoom.
// Each view applies the shared preference to its own WebView, never another HWND.
#[tauri::command]
fn set_app_zoom(window: WebviewWindow, percent: u16, persist: Option<bool>) -> Result<bool, String> {
    if !(50..=200).contains(&percent) || percent % 10 != 0 {
        return Err("앱 배율은 50%에서 200%까지 10% 단위로 조절할 수 있습니다.".into());
    }
    window
        .set_zoom(f64::from(percent) / 100.0)
        .map_err(|e| e.to_string())?;
    if window.label() == "main" {
        window.state::<Workspace>().app_zoom.store(percent, std::sync::atomic::Ordering::Release);
    }
    // A failed write must not roll back a successfully applied WebView zoom.
    Ok(persist != Some(true) || save_dev_zoom(window, percent).is_ok())
}

#[tauri::command]
fn save_dev_zoom(window: WebviewWindow, percent: u16) -> Result<(), String> {
    if window.label() != "main" || !(50..=200).contains(&percent) || percent % 10 != 0 {
        return Err("INVALID_REQUEST".into());
    }
    window
        .try_state::<dev::Profile>()
        .ok_or("DEV_UNAVAILABLE")?
        .save_zoom(percent)
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn dev_zoom(window: WebviewWindow) -> Option<u16> {
    window.try_state::<dev::Profile>()?.zoom()
}

#[tauri::command]
fn ai_data_guide() -> &'static str {
    api::DATA_GUIDE
}

#[cfg(not(test))]
fn main() {
    #[cfg(all(windows, feature = "desktop"))]
    ci_webview::install();
    let arg = std::env::args_os().nth(1);
    let compare = arg.as_deref() == Some(std::ffi::OsStr::new("--compare"));
    let preview = cfg!(feature = "preview-start")
        || compare
        || arg.as_deref() == Some(std::ffi::OsStr::new("--preview"));
    let workspace = Workspace::default();
    let builder = tauri::Builder::default();
    #[cfg(windows)]
    let builder = if cfg!(feature = "custom-protocol") && !preview {
        let (session, script) = sessions::bootstrap(&workspace);
        let builder = builder.manage(script);
        if let Some(session) = session {
            builder.manage(session)
        } else {
            builder
        }
    } else {
        builder
    };
    #[cfg(windows)]
    let builder = builder.on_page_load(|webview, payload| {
        if webview.label() == "main" && payload.event() == tauri::webview::PageLoadEvent::Started {
            webview.state::<Workspace>().flush_before_close.store(false, Ordering::Release);
        }
        caption::sync(&webview.window(), None);
    });
    builder
        .manage(workspace)
        .manage(updates::Pending::default())
        .plugin(tauri_plugin_updater::Builder::new()
            .pubkey(include_str!("../updater.pub").trim()).build())
        .manage(tray::Hidden::default())
        .on_menu_event(tray::menu)
        .manage(desktop::Bridge::default())
        .invoke_handler(tauri::generate_handler![
            updates::update_info,
            updates::update_check,
            updates::update_prepare,
            updates::update_cancel,
            desktop::control_ready,
            desktop::control_take,
            desktop::control_reply,
            open_detail,
            caption::caption_action,
            window_snap::set_snap_distance,
            window_snap::set_window_behavior,
            caption::caption_layout,
            workspace::codex::codex_focus,
            workspace::codex::codex_status,
            workspace::codex::codex_connect,
            workspace::codex::codex_send,
            workspace::settings_window,
            workspace::workspace_close,
            set_app_zoom,
            save_dev_zoom,
            dev_zoom,
            ai_data_guide,
            workspace::choose_folder,
            workspace::save_personal,
            workspace::import_settings,
            workspace::open_canvas_folder,
            workspace::refresh_folder,
            workspace::open_article,
            workspace::navigation::navigate_article,
            workspace::navigation::return_to_origin,
            workspace::body::save_article_body,
            workspace::notes::edit_article_note,
            workspace::deletion::preview_article_delete,
            workspace::deletion::delete_article_note,
            workspace::body::travel_article_body,
            workspace::body::release_article_edit,
            workspace::body::set_article_editing,
            workspace::reader::article_embed,
            workspace::reader::article_image,
            workspace::reader::save_reader_width,
            workspace::reader::finish_article_edit,
            workspace::navigation::palette_window,
            workspace::read_article
        ])
        .on_window_event(move |w, event| {
            #[cfg(windows)]
            let explicit_close = matches!(event, tauri::WindowEvent::CloseRequested { .. })
                && w.label().starts_with("reader-")
                && w.state::<Workspace>().take_explicit_close(w.label());
            #[cfg(windows)]
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                use workspace::CloseStep;
                let tray = w.label() == "main" && w.app_handle().tray_by_id(tray::ID).is_some();
                match w.state::<Workspace>().close_step(w.label(), tray) {
                    CloseStep::Hide => {
                        api.prevent_close();
                        tray::hide(w.app_handle());
                        return;
                    }
                    CloseStep::Edit(label, resume_main) => {
                        api.prevent_close();
                        if resume_main {
                            if let Some(main) = w.get_webview_window("main") {
                                let _ = main.eval("window.dispatchEvent(new CustomEvent('workspace-close-failed',{detail:'세부 문서 편집을 확인해 주세요.'}))");
                            }
                        }
                        workspace::reader::request_close(w.app_handle(), w.label(), &label);
                        return;
                    }
                    CloseStep::Flush => {
                        if let Some(main) = w.get_webview_window("main") {
                            if main.eval("window.dispatchEvent(new Event('workspace-close'))").is_ok() {
                                api.prevent_close();
                                return;
                            }
                        }
                    }
                    CloseStep::Proceed => {}
                }
            }
            #[cfg(windows)]
            match event {
                tauri::WindowEvent::CloseRequested { api, .. } if w.label() == "main" => {
                    let workspace = w.state::<Workspace>();
                    if let Some(session) = w.try_state::<sessions::Session>() {
                        if let Err(reason) = session.finish() {
                            api.prevent_close();
                            workspace.flush_before_close.store(true, Ordering::Release);
                            if let Some(main) = w.get_webview_window("main") {
                                let msg = serde_json::json!(format!("세션 종료 기록을 저장하지 못했습니다. {reason}"));
                                let _ = main.eval(format!("window.dispatchEvent(new CustomEvent('workspace-close-failed',{{detail:{msg}}}))"));
                            }
                        }
                    }
                }
                tauri::WindowEvent::CloseRequested { .. } if w.label().starts_with("reader-") => {
                    if explicit_close || w.is_focused().unwrap_or(false)
                        || w.get_webview_window(w.label()).as_ref().is_some_and(desktop::focused)
                    {
                        let _ = workspace::navigation::restore_origin(w.app_handle(), w.label());
                    }
                }
                tauri::WindowEvent::ThemeChanged(theme) => caption::sync(w, Some(*theme)),
                tauri::WindowEvent::Focused(true) => caption::sync(w, None),
                _ => {}
            }
            if matches!(event, tauri::WindowEvent::Destroyed) {
                desktop::forget(w.app_handle(),w.label());
                if w.label().starts_with("reader-") {
                    workspace::navigation::release_origin(w.app_handle(), w.label());
                } else if w.label() == "settings" {
                    if let Some(main) = w.get_webview_window("main") {
                        let _ = main.eval("window.dispatchEvent(new Event('settings-closed'))");
                    }
                } else if !preview && w.label() == "main" {
                    for (label, other) in w.app_handle().webview_windows() {
                        if label.starts_with("reader-") || label == "settings" {
                            let _ = other.close();
                        }
                    }
                }
            }
        })
        .setup(move |app| {
            if !cfg!(feature = "custom-protocol") {
                let config = app.config();
                let port = config
                    .build
                    .dev_url
                    .as_ref()
                    .and_then(|url| url.port())
                    .ok_or("Z3 Rulebook 개발 실행기를 사용하세요.")?;
                app.manage(dev::Profile::load(&config.identifier, port)?);
            }
            let zoom = app.try_state::<dev::Profile>().and_then(|dev| dev.zoom())
                .or_else(|| app.state::<Workspace>().startup_zoom())
                .unwrap_or(100);
            // Tauri centers a window without an explicit position on the primary monitor.
            let work = app.primary_monitor().ok().flatten().map(|screen| {
                let area = screen.work_area().size.to_logical::<f64>(screen.scale_factor());
                (area.width, area.height)
            });
            let (width, height) = main_size(zoom, work);
            let dashboard = dev::window(
                app,
                "main",
                WebviewUrl::App(
                    if preview {
                        "index.html"
                    } else {
                        "workspace.html"
                    }
                    .into(),
                ),
                if preview {
                    "Z3 Rulebook — 발전 설비"
                } else {
                    "Z3 Rulebook"
                },
            )
            .zoom_hotkeys_enabled(false)
            .inner_size(width, height)
            .min_inner_size(width.min(680.), height.min(510.))
            .center()
            .prevent_overflow()
            .build()?;
            // This optional demo opens the same windows as the two UI commands.
            if compare {
                let power = show_document(&dashboard, "c", false)?;
                show_document(&power, "b", true)?;
            }
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("Z3 Rulebook startup failed")
        .run(|app, event| {
            if matches!(event, tauri::RunEvent::Exit) {
                updates::on_exit(app);
            }
        });
}

#[cfg(test)]
mod ipc_tests;

#[cfg(test)]
mod control_tests;

#[cfg(test)]
mod folder_tests;

#[cfg(test)]
mod f04_tests;
#[cfg(test)]
mod f07_tests;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn documents_have_fixed_unique_ids() {
        let unique: std::collections::HashSet<_> = DOCUMENTS.iter().map(|x| x.0).collect();
        assert_eq!(unique.len(), DOCUMENTS.len());
        assert_eq!(document_title("def-f"), Some("석유 정의"));
        assert_eq!(document_title("c"), Some("출력 상한"));
        for invalid in ["", "main", "../detail.html", "https://example.com"] {
            assert!(document_title(invalid).is_none());
        }
    }

    #[test]
    fn main_window_scales_once_inside_the_logical_work_area() {
        assert_eq!(main_size(100,None),(1440.,900.));
        assert_eq!(main_size(50,None),(1216.,746.));
        assert_eq!(main_size(150,Some((3200.,1800.))),(2160.,1350.));
        assert_eq!(main_size(200,Some((2560.,1392.))),(2355.,1280.));
        let dpi=1.5;
        assert_eq!(main_size(200,Some((2560./dpi,1392./dpi))),(1570.,853.));
        assert_eq!(main_size(200,Some((1080.,1872.))),(993.,1722.));
        assert_eq!(main_size(100,Some((700.,530.))),(680.,510.));
        assert_eq!(main_size(200,Some((640.,480.))),(640.,480.));
    }

    #[test]
    fn main_window_uses_restored_folder_zoom_before_the_webview_loads() {
        let tmp=tempfile::tempdir().unwrap();
        let base=tmp.path().join("profile");
        let root=tmp.path().join("data");
        std::fs::create_dir(&root).unwrap();
        let session=sessions::Session::start(&base,None).unwrap().session;
        let target=sessions::FolderRef::capture(&root).unwrap();
        let mut settings=personal::Store::local_settings(&target.path,session.local_root()).unwrap();
        settings.save(personal::Change::AppZoom(160)).unwrap();
        let ws=Workspace::default();
        assert_eq!(ws.startup_zoom(),None);
        ws.select_installed(target,None,Some(&session)).unwrap();
        assert_eq!(ws.startup_zoom(),Some(160));
    }

    #[test]
    fn pair_fits_work_area_on_secondary_monitor() {
        let [a, b] = split(Bounds {
            x: -1920,
            y: -40,
            width: 1920,
            height: 1035,
        });
        assert!(a.x >= -1920 && a.y >= -40);
        assert!(a.x + a.width as i32 <= b.x);
        assert!(b.x + b.width as i32 <= 0);
        assert!(b.y + b.height as i32 <= 995);
        assert_eq!((a.width, a.height), (b.width, b.height));
    }
}
