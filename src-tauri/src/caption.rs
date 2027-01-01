//! The WebView draws the controls. Windows still needs the matching non-client
//! rectangles, in physical pixels, for the system menu, dragging and Snap.
use crate::WebviewWindow;

// WebView2 reports physical pixels after applying both monitor DPI and app
// zoom. Distances from the right keep the caption buttons anchored on resize.
#[derive(serde::Deserialize)]
pub struct Layout {
    height: i32,
    buttons: [i32; 3],
    tools: Vec<[i32; 2]>,
}

impl Layout {
    fn hit_test(&self, width: i32, x: i32, y: i32) -> Option<i32> {
        if !(0..width).contains(&x) || !(0..self.height).contains(&y) {
            return None;
        }
        let right = width - x;
        let [close, maximize, minimize] = self.buttons;
        Some(if right <= close {
            20 // HTCLOSE
        } else if right <= maximize {
            9 // HTMAXBUTTON (also when maximized)
        } else if right <= minimize {
            8 // HTMINBUTTON
        } else if self.tools.iter().any(|&[a, b]| (a..b).contains(&x)) {
            1 // HTCLIENT: leave toolbar controls to the WebView
        } else {
            2 // HTCAPTION
        })
    }
}

#[tauri::command]
pub fn caption_layout(window: WebviewWindow, layout: Layout) -> Result<(), String> {
    let [a, b, c] = layout.buttons;
    if !(1..=1024).contains(&layout.height)
        || !(0 < a && a < b && b < c && c <= 4096)
        || layout.tools.len() > 64
        || layout.tools.iter().any(|&[left, right]| left < 0 || right <= left)
    {
        return Err("잘못된 상단바 영역입니다.".into());
    }
    #[cfg(all(windows, feature = "desktop", not(test)))]
    native::set_layout(window.hwnd().map_err(|e| e.to_string())?, layout, window);
    #[cfg(test)]
    let _ = window;
    Ok(())
}

#[tauri::command]
pub fn caption_action(window: WebviewWindow, action: &str) -> Result<bool, String> {
    let maximized = window.is_maximized().map_err(|e| e.to_string())?;
    match action {
        "state" => return Ok(maximized),
        #[cfg(all(windows, feature = "desktop", not(test)))]
        "activate" => native::activate(&window),
        "drag" => window.start_dragging(),
        "minimize" => window.minimize(),
        "toggle" if maximized => window.unmaximize(),
        "toggle" => window.maximize(),
        "close" if window.label().starts_with("reader-") => crate::workspace::reader::close_reader(&window),
        "close" => window.close(),
        #[cfg(all(windows, feature = "desktop", not(test)))]
        "menu" | "snap" | "leave" => native::pointer(&window, action),
        _ => return Err("지원하지 않는 창 동작입니다.".into()),
    }
    .map_err(|e| e.to_string())?;
    Ok(if action == "toggle" {
        !maximized
    } else {
        maximized
    })
}

#[cfg(all(windows, feature = "desktop", not(test)))]
mod native {
    use std::{collections::BTreeMap, sync::Mutex};
    use windows::Win32::{
        Foundation::{HWND, LPARAM, LRESULT, POINT, RECT, WPARAM},
        Graphics::Gdi::ScreenToClient,
        UI::{
            HiDpi::{GetDpiForWindow, GetSystemMetricsForDpi},
            Shell::{DefSubclassProc, RemoveWindowSubclass, SetWindowSubclass},
            WindowsAndMessaging::*,
        },
    };

    struct Caption {
        layout: super::Layout,
        view: super::WebviewWindow,
    }

    static LAYOUTS: Mutex<BTreeMap<isize, Caption>> = Mutex::new(BTreeMap::new());

    pub fn set_layout(hwnd: HWND, layout: super::Layout, view: super::WebviewWindow) {
        if let Ok(mut layouts) = LAYOUTS.lock() {
            layouts.insert(hwnd.0 as isize, Caption {layout, view});
        }
    }

    pub fn activate(view: &super::WebviewWindow) -> tauri::Result<()> {
        use windows::Win32::UI::Input::KeyboardAndMouse::{
            GetActiveWindow, IsWindowEnabled, SetActiveWindow,
        };
        let target = view.clone();
        view.run_on_main_thread(move || {
            let Ok(hwnd) = target.hwnd() else { return };
            // Only switch between live app windows on this GUI thread. Leave
            // other applications, modal dialogs and the input desktop alone.
            // Release the layout lock before synchronous activation messages.
            unsafe {
                let active = GetActiveWindow();
                if active == hwnd || active.0.is_null() || IsIconic(hwnd).as_bool()
                    || !IsWindowVisible(hwnd).as_bool() || !IsWindowEnabled(hwnd).as_bool()
                {
                    return;
                }
                let sibling = LAYOUTS.lock().is_ok_and(|layouts|
                    layouts.contains_key(&(active.0 as isize)));
                if sibling {
                    let _ = SetActiveWindow(hwnd);
                }
            }
        })
    }

    unsafe fn region(hwnd: HWND, mut point: POINT) -> Option<i32> {
        let mut rect = RECT::default();
        let dpi = GetDpiForWindow(hwnd);
        if !ScreenToClient(hwnd, &mut point).as_bool() || GetClientRect(hwnd, &mut rect).is_err() {
            return None;
        }
        // Tao owns the shadow, the top resize strip and all four corners.
        if !IsZoomed(hwnd).as_bool() && point.y <= GetSystemMetricsForDpi(SM_CYFRAME, dpi) {
            return None;
        }
        LAYOUTS.lock().ok()?.get(&(hwnd.0 as isize))?.layout.hit_test(rect.right, point.x, point.y)
    }

    unsafe extern "system" fn subclass(
        hwnd: HWND,
        msg: u32,
        w: WPARAM,
        l: LPARAM,
        id: usize,
        _: usize,
    ) -> LRESULT {
        // The existing subclass is idempotent across page loads and focus changes.
        // Only a corrected WM_MOVING/WM_SIZING consumes the message.
        if crate::window_snap::native::handle(hwnd, msg, w, l) {
            return LRESULT(1);
        }
        if msg == WM_NCHITTEST {
            let point = POINT {
                x: l.0 as i16 as i32,
                y: (l.0 >> 16) as i16 as i32,
            };
            if let Some(code) = region(hwnd, point) {
                return LRESULT(code as isize);
            }
        } else if matches!(msg, WM_NCLBUTTONDOWN | WM_NCLBUTTONDBLCLK | WM_NCRBUTTONDOWN)
            && w.0 == HTCAPTION as usize
        {
            // Windows can start a non-client drag without a WebView pointerdown.
            // Release the layout lock before dispatching back into the WebView.
            let view = LAYOUTS.lock().ok().and_then(|layouts|
                layouts.get(&(hwnd.0 as isize)).map(|caption| caption.view.clone()));
            if let Some(view) = view {
                let _ = view.eval("window.dispatchEvent(new Event('rulegraph-caption-press'))");
            }
        } else if msg == WM_NCDESTROY {
            if let Ok(mut layouts) = LAYOUTS.lock() {
                layouts.remove(&(hwnd.0 as isize));
            }
            let _ = RemoveWindowSubclass(hwnd, Some(subclass), id);
        }
        DefSubclassProc(hwnd, msg, w, l)
    }

    pub fn install(hwnd: HWND) {
        // SAFETY: page load runs on the HWND thread. The procedure holds no
        // application pointers. Re-installing the same pair on reload is idempotent.
        if !unsafe { SetWindowSubclass(hwnd, Some(subclass), 15, 0) }.as_bool() {
            eprintln!("창의 스냅 영역을 등록할 수 없습니다.");
        }
    }

    pub fn pointer(window: &super::WebviewWindow, action: &str) -> tauri::Result<()> {
        let hwnd = window.hwnd()?;
        // WebView2 is a child HWND. Forward non-client hover and menu messages
        // to the frame only for an actual pointer over the corresponding region.
        // SAFETY: all messages carry values, never pointers or caller-supplied coordinates.
        unsafe {
            if action == "leave" {
                let _ = PostMessageW(Some(hwnd), WM_NCMOUSELEAVE, WPARAM(0), LPARAM(0));
                return Ok(());
            }
            let mut point = POINT::default();
            if GetCursorPos(&mut point).is_ok() {
                let code = region(hwnd, point);
                let (message, hit) = match action {
                    "snap" if code == Some(HTMAXBUTTON as i32) => (WM_NCMOUSEMOVE, HTMAXBUTTON),
                    "menu" if code == Some(HTCAPTION as i32) => (WM_NCRBUTTONUP, HTCAPTION),
                    _ => return Ok(()),
                };
                let pos = (point.x & 0xffff) | (point.y << 16);
                let _ = PostMessageW(Some(hwnd), message, WPARAM(hit as _), LPARAM(pos as _));
            }
        }
        Ok(())
    }
}

const PAPER: [u32; 2] = [0xffffff, 0x20232c];
const INK: [u32; 2] = [0x1d263b, 0xeff2ff];

fn colors(dark: bool, high_contrast: bool) -> [u32; 2] {
    if high_contrast {
        return [u32::MAX; 2]; // DWMWA_COLOR_DEFAULT
    }
    let i = usize::from(dark);
    // CSS uses RRGGBB. Windows COLORREF uses 00BBGGRR.
    [PAPER[i], INK[i]].map(|rgb| rgb.swap_bytes() >> 8)
}

#[cfg(all(windows, feature = "desktop", not(test)))]
pub fn sync(window: &tauri::Window, theme: Option<tauri::Theme>) {
    use windows::Win32::{
        Graphics::Dwm::{
            DwmSetWindowAttribute, DWMWA_BORDER_COLOR, DWMWA_CAPTION_COLOR, DWMWA_COLOR_DEFAULT,
            DWMWA_COLOR_NONE, DWMWA_TEXT_COLOR,
        },
        UI::{
            Accessibility::{HCF_HIGHCONTRASTON, HIGHCONTRASTW},
            WindowsAndMessaging::{SystemParametersInfoW, SPI_GETHIGHCONTRAST},
        },
    };

    let Ok(hwnd) = window.hwnd() else { return };
    native::install(hwnd);
    let theme = theme.or_else(|| window.theme().ok());
    let mut hc = HIGHCONTRASTW {
        cbSize: std::mem::size_of::<HIGHCONTRASTW>() as u32,
        ..Default::default()
    };
    // SAFETY: SPI_GETHIGHCONTRAST writes into a live, correctly sized HIGHCONTRASTW.
    let queried = unsafe {
        SystemParametersInfoW(
            SPI_GETHIGHCONTRAST,
            hc.cbSize,
            Some(std::ptr::from_mut(&mut hc).cast()),
            Default::default(),
        )
    };
    let system = queried.is_err() || theme.is_none() || hc.dwFlags.contains(HCF_HIGHCONTRASTON);
    let [bg, fg] = colors(theme == Some(tauri::Theme::Dark), system);
    // The WebView paints one subtle frame. Keep Windows from adding an
    // accent-colored outline around it, except when system colors take priority.
    let border = if system { DWMWA_COLOR_DEFAULT } else { DWMWA_COLOR_NONE };
    for (key, value) in [
        (DWMWA_BORDER_COLOR, border),
        (DWMWA_CAPTION_COLOR, bg),
        (DWMWA_TEXT_COLOR, fg),
    ] {
        // SAFETY: these attributes each take one COLORREF by pointer. The HWND
        // belongs to this Tauri window. Unsupported systems keep their own frame.
        let result = unsafe {
            DwmSetWindowAttribute(
                hwnd,
                key,
                std::ptr::from_ref(&value).cast(),
                std::mem::size_of_val(&value) as u32,
            )
        };
        if result.is_err() {
            break;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn f15_physical_hit_rects_follow_dpi_and_stop_at_the_client() {
        for (dpi, zoom) in [96, 120, 144, 192].into_iter()
            .flat_map(|dpi| [50, 100, 110, 200].map(move |zoom| (dpi, zoom))) {
            let px = |n| (n * dpi * zoom + 4800) / 9600;
            let layout = Layout {
                height: px(41),
                buttons: [px(44), px(88), px(132)],
                tools: vec![[px(210), px(300)]],
            };
            let hit = |x, y| layout.hit_test(px(920), x, y);
            for (distance, code) in [(132, 8), (88, 9), (44, 20)] {
                let left = px(920) - px(distance);
                assert_eq!(hit(left, px(20)), Some(code));
                assert_eq!(hit(px(920) - px(distance - 44) - 1, px(41) - 1), Some(code));
                assert_eq!(hit(left, px(41)), None);
            }
            assert_eq!(hit(px(920) - px(132) - 1, px(20)), Some(2));
            assert_eq!(hit(px(210), px(20)), Some(1));
            assert_eq!(hit(px(300), px(20)), Some(2));
            assert_eq!(hit(px(852), px(41)), None);
            assert_eq!(hit(-1, px(16)), None);
            assert_eq!(hit(px(920), px(16)), None);
            assert_eq!(hit(px(850), -1), None);
        }
    }

    #[test]
    fn native_colors_follow_design_tokens_and_reset_in_high_contrast() {
        let sheet = include_str!("../../src/styles.css");
        for (token, [light, dark]) in [("paper", PAPER), ("ink", INK)] {
            assert!(sheet.contains(&format!("--{token}: light-dark(#{light:06x}, #{dark:06x})")));
        }
        assert_eq!(colors(false, false), [0xffffff, 0x3b261d]);
        assert_eq!(colors(true, false), [0x2c2320, 0xfff2ef]);
        assert_eq!(colors(true, true), [u32::MAX; 2]);
        assert_eq!(colors(false, true), [u32::MAX; 2]);
    }
}
