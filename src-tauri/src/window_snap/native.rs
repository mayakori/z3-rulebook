//! The caption subclass calls this on the HWND thread. No subclass data
//! pointers, file access, or SetWindowPos calls are needed during a drag.
use super::{initial_frame, offset, Drag, DragSlot, Rect, DISTANCE};
use std::{cell::RefCell, mem::size_of, ptr::from_mut, sync::atomic::Ordering};
use windows::{
    core::BOOL,
    Win32::{
        Foundation::{HWND, LPARAM, POINT, RECT, WPARAM},
        Graphics::{
            Dwm::{DwmGetWindowAttribute, DWMWA_CLOAKED, DWMWA_EXTENDED_FRAME_BOUNDS},
            Gdi::{EnumDisplayMonitors, GetMonitorInfoW, HDC, HMONITOR, MONITORINFO},
        },
        UI::{
            HiDpi::GetDpiForWindow,
            Input::KeyboardAndMouse::{GetKeyState, VK_LBUTTON, VK_MENU, VK_RBUTTON},
            WindowsAndMessaging::*,
        },
    },
};

fn bounds(r: RECT) -> Rect {
    [[r.left, r.right], [r.top, r.bottom]]
}

unsafe fn visible_frame(hwnd: HWND) -> Option<Rect> {
    let mut r = RECT::default();
    if DwmGetWindowAttribute(
        hwnd,
        DWMWA_EXTENDED_FRAME_BOUNDS,
        from_mut(&mut r).cast(),
        size_of::<RECT>() as u32,
    )
    .is_err()
    {
        GetWindowRect(hwnd, &mut r).ok()?;
    }
    (r.left < r.right && r.top < r.bottom).then(|| bounds(r))
}

unsafe extern "system" fn monitor(h: HMONITOR, _: HDC, _: *mut RECT, data: LPARAM) -> BOOL {
    let mut info = MONITORINFO {
        cbSize: size_of::<MONITORINFO>() as u32,
        ..Default::default()
    };
    if GetMonitorInfoW(h, &mut info).as_bool() {
        let work = &mut *(data.0 as *mut Vec<Rect>);
        work.push(bounds(info.rcWork));
    }
    BOOL(1)
}

struct Windows {
    owner: HWND,
    shell: HWND,
    frames: Vec<Rect>,
}

unsafe extern "system" fn window(hwnd: HWND, data: LPARAM) -> BOOL {
    let windows = &mut *(data.0 as *mut Windows);
    if hwnd == windows.owner
        || hwnd == windows.shell
        || !IsWindowVisible(hwnd).as_bool()
        || IsIconic(hwnd).as_bool()
        || GetWindowLongW(hwnd, GWL_EXSTYLE) as u32 & WS_EX_TOOLWINDOW.0 != 0
    {
        return BOOL(1);
    }
    let mut cloaked = 0u32;
    let _ = DwmGetWindowAttribute(
        hwnd,
        DWMWA_CLOAKED,
        from_mut(&mut cloaked).cast(),
        size_of::<u32>() as u32,
    );
    if cloaked == 0 {
        if let Some(frame) = visible_frame(hwnd) {
            windows.frames.push(frame);
        }
    }
    BOOL(1)
}

fn sides(w: WPARAM) -> [Option<usize>; 2] {
    let x = match w.0 as u32 {
        WMSZ_LEFT | WMSZ_TOPLEFT | WMSZ_BOTTOMLEFT => Some(0),
        WMSZ_RIGHT | WMSZ_TOPRIGHT | WMSZ_BOTTOMRIGHT => Some(1),
        _ => None,
    };
    let y = match w.0 as u32 {
        WMSZ_TOP | WMSZ_TOPLEFT | WMSZ_TOPRIGHT => Some(0),
        WMSZ_BOTTOM | WMSZ_BOTTOMLEFT | WMSZ_BOTTOMRIGHT => Some(1),
        _ => None,
    };
    [x, y]
}

struct Session {
    drag: Drag,
    origin: [i32; 2],
    start: Rect,
    insets: Rect,
    minimum: Option<[i32; 2]>,
    dpi: u32,
}

unsafe fn cursor() -> Option<[i32; 2]> {
    let mut point = POINT::default();
    GetCursorPos(&mut point).ok()?;
    Some([point.x, point.y])
}

unsafe fn begin(hwnd: HWND, proposal: Option<Rect>) -> Option<Session> {
    // Keyboard moves from the system menu have no pointer delta to track.
    if GetKeyState(VK_LBUTTON.0 as i32) >= 0 && GetKeyState(VK_RBUTTON.0 as i32) >= 0 {
        return None;
    }
    let origin = cursor()?;
    let mut outer = RECT::default();
    GetWindowRect(hwnd, &mut outer).ok()?;
    let (start, insets) = initial_frame(bounds(outer), visible_frame(hwnd)?, proposal);
    // Ask Tao for this HWND's physical tracking limits, including its frame.
    // This synchronous send can re-enter the subclass. Never hold a TLS
    // borrow while calling Win32.
    let mut limits = MINMAXINFO::default();
    SendMessageW(
        hwnd,
        WM_GETMINMAXINFO,
        None,
        Some(LPARAM(from_mut(&mut limits) as isize)),
    );
    let size = limits.ptMinTrackSize;
    let minimum = (size.x > 0 && size.y > 0).then(|| {
        std::array::from_fn(|i| ([size.x, size.y][i] + insets[i][1] - insets[i][0]).max(1))
    });
    let mut work = Vec::<Rect>::new();
    let mut windows = Windows {
        owner: hwnd,
        shell: GetShellWindow(),
        frames: Vec::new(),
    };
    // Both enumerators finish synchronously while the callback arguments live.
    if !EnumDisplayMonitors(
        None,
        None,
        Some(monitor),
        LPARAM(from_mut(&mut work) as isize),
    )
    .as_bool()
        || work.is_empty()
    {
        return None;
    }
    EnumWindows(Some(window), LPARAM(from_mut(&mut windows) as isize)).ok()?;
    Some(Session {
        origin,
        start,
        insets,
        minimum,
        dpi: GetDpiForWindow(hwnd),
        drag: Drag::new(&work, &windows.frames, DISTANCE.load(Ordering::Relaxed)),
    })
}

thread_local! {
    // Windows runs one modal move/size loop per GUI thread.
    static ACTIVE: RefCell<DragSlot<HWND, Session>> = const { RefCell::new(DragSlot::new()) };
}

unsafe fn restart(hwnd: HWND, proposal: Option<Rect>) {
    let generation = ACTIVE.with_borrow_mut(|slot| slot.reserve(hwnd));
    let session = super::ENABLED.load(Ordering::Relaxed).then(|| begin(hwnd, proposal)).flatten();
    ACTIVE.with_borrow_mut(|slot| slot.install(generation, session));
}

/// SAFETY: called by the frame subclass with the original Win32 parameters.
/// WM_MOVING and WM_SIZING supply a writable RECT for this callback only.
pub(crate) unsafe fn handle(hwnd: HWND, msg: u32, w: WPARAM, l: LPARAM) -> bool {
    match msg {
        WM_ENTERSIZEMOVE => {
            restart(hwnd, None);
            return false;
        }
        WM_EXITSIZEMOVE | WM_NCDESTROY | WM_CANCELMODE => {
            ACTIVE.with_borrow_mut(|slot| slot.cancel(hwnd));
            return false;
        }
        WM_MOVING | WM_SIZING if l.0 != 0 => {}
        _ => return false,
    }
    let dpi = GetDpiForWindow(hwnd);
    let Some(previous) = ACTIVE.with_borrow(|slot| {
        slot.session
            .as_ref()
            .filter(|_| slot.owner == Some(hwnd))
            .map(|s| s.dpi)
    }) else {
        return false;
    };
    let proposal = l.0 as *mut RECT;
    let outer = bounds(*proposal);
    if previous != dpi {
        // Let Tao finish the DPI transition. Never restore the former size.
        restart(hwnd, Some(outer));
        return false;
    }
    let alt = GetKeyState(VK_MENU.0 as i32) < 0;
    let pointer = cursor();
    let corrected = ACTIVE.with_borrow_mut(|slot| {
        let s = slot.session.as_mut().filter(|_| slot.owner == Some(hwnd))?;
        let raw = offset(outer, s.insets, 1);
        let frame = if msg == WM_MOVING {
            let point = pointer?;
            if (0..2).any(|i| raw[i][1] - raw[i][0] != s.start[i][1] - s.start[i][0]) {
                // A maximized or system-snapped window may first be restored.
                s.origin = point;
                s.start = raw;
                s.drag.held = [None; 2];
                return None;
            }
            s.drag.moving(s.start, s.origin, point, alt)
        } else if !alt {
            s.drag.sizing(raw, sides(w), s.minimum?)
        } else {
            return None;
        };
        Some(offset(frame, s.insets, -1))
    });
    if let Some([[left, right], [top, bottom]]) = corrected.filter(|r| *r != outer) {
        *proposal = RECT {
            left,
            top,
            right,
            bottom,
        };
        return true;
    }
    false
}
