//! One tray per process. Only restore windows hidden by this session.
use crate::{AppHandle, WebviewWindow};
use std::sync::Mutex;
use tauri::{
    menu::{Menu, MenuEvent, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    Manager,
};

pub const ID: &str = "rulegraph-session";

#[derive(Default)]
pub struct Hidden(Mutex<Vec<String>>);

pub fn hide(app: &AppHandle) {
    let state = app.state::<Hidden>();
    let mut hidden = state.0.lock().unwrap();
    // Hiding a window can activate the next one. Snapshot the active root
    // before hiding anything, including when WebView2 owns keyboard focus.
    let windows = app.webview_windows();
    let focused = windows.iter()
        .find(|(_, window)| crate::workspace::control::desktop::focused(window))
        .map(|(label, _)| label.clone());
    for (label, window) in windows {
        if window.is_visible().unwrap_or(false) {
            if window.hide().is_ok() {
                if focused.as_ref() == Some(&label) {
                    hidden.insert(0, label);
                } else {
                    hidden.push(label);
                }
            }
        }
    }
}

fn open(app: &AppHandle) {
    let labels = std::mem::take(&mut *app.state::<Hidden>().0.lock().unwrap());
    let mut focus = None;
    for label in labels {
        if let Some(window) = app.get_webview_window(&label) {
            if window.show().is_ok() {
                focus.get_or_insert(window);
            }
        }
    }
    if let Some(window) = focus.or_else(|| app.get_webview_window("main")) {
        let _ = crate::restore(&window);
        let _ = window.set_focus();
    }
}

pub fn menu(app: &AppHandle, event: MenuEvent) {
    match event.id().as_ref() {
        "tray-open" => open(app),
        "tray-hide" => hide(app),
        "tray-quit" => {
            open(app);
            if let Some(main) = app.get_webview_window("main") {
                let _ = main.eval("window.dispatchEvent(new Event('workspace-close'))");
            }
        }
        _ => {}
    }
}

pub fn configure(window: &WebviewWindow, enabled: bool, folder: &str) -> Result<(), String> {
    let app = window.app_handle();
    if !enabled {
        if !app.state::<Hidden>().0.lock().unwrap().is_empty() {
            open(app);
        }
        app.remove_tray_by_id(ID);
        return Ok(());
    }
    let title = format!("Z3 Rulebook — {folder}");
    let item = |id, label| MenuItem::with_id(app, id, label, true, None::<&str>);
    let setup = || -> tauri::Result<()> {
        let show = item("tray-open", format!("열기 · {}", folder.replace('&', "&&")))?;
        let hide = item("tray-hide", "이 세션 숨기기".to_string())?;
        let quit = item("tray-quit", "이 세션 종료".to_string())?;
        let menu = Menu::with_items(app, &[&show, &hide, &quit])?;
        if let Some(icon) = app.tray_by_id(ID) {
            icon.set_tooltip(Some(title))?;
            icon.set_menu(Some(menu))?;
        } else {
            let mut builder = TrayIconBuilder::with_id(ID)
                .menu(&menu)
                .tooltip(title)
                .show_menu_on_left_click(false)
                .on_tray_icon_event(|icon, event| {
                    if matches!(
                        event,
                        TrayIconEvent::Click {
                            button: MouseButton::Left,
                            button_state: MouseButtonState::Up,
                            ..
                        }
                    ) {
                        open(icon.app_handle());
                    }
                });
            if let Some(image) = app.default_window_icon() {
                builder = builder.icon(image.clone());
            }
            builder.build(app)?;
        }
        Ok(())
    };
    setup().map_err(|e| e.to_string())
}
