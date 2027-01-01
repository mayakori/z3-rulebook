//! Activate the frontmost regular Codex window. No protocol URI or input.
use windows::{
    core::{BOOL, PWSTR},
    Win32::{
        Foundation::{CloseHandle, HWND, LPARAM},
        Graphics::Dwm::{DwmGetWindowAttribute, DWMWA_CLOAKED},
        Storage::Packaging::Appx::GetPackageFamilyName,
        System::Threading::{OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION},
        UI::WindowsAndMessaging::*,
    },
};

unsafe fn codex_window(hwnd: HWND) -> bool {
    if !IsWindowVisible(hwnd).as_bool()
        || GetWindow(hwnd, GW_OWNER).is_ok()
        || GetWindowLongW(hwnd, GWL_EXSTYLE) as u32 & (WS_EX_TOOLWINDOW.0 | WS_EX_NOACTIVATE.0) != 0
        || GetWindowTextLengthW(hwnd) == 0
    {
        return false;
    }
    let mut cloaked = 0u32;
    let _ = DwmGetWindowAttribute(
        hwnd,
        DWMWA_CLOAKED,
        std::ptr::from_mut(&mut cloaked).cast(),
        4,
    );
    if cloaked != 0 {
        return false;
    }
    let mut pid = 0;
    GetWindowThreadProcessId(hwnd, Some(&mut pid));
    let Ok(process) = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid) else {
        return false;
    };
    let mut name = [0u16; 128];
    let mut len = name.len() as u32;
    let result = GetPackageFamilyName(process, &mut len, Some(PWSTR(name.as_mut_ptr())));
    let _ = CloseHandle(process);
    result.is_ok()
        && (1..=name.len() as u32).contains(&len)
        && super::is_codex_package(&String::from_utf16_lossy(&name[..len as usize - 1]))
}

unsafe extern "system" fn visit(hwnd: HWND, data: LPARAM) -> BOOL {
    if codex_window(hwnd) {
        *(data.0 as *mut HWND) = hwnd;
        return BOOL(0);
    }
    BOOL(1)
}

pub(super) fn activate() -> Result<(), String> {
    let mut target = HWND::default();
    // EnumWindows is synchronous. Returning FALSE stops at the first match.
    unsafe {
        let _ = EnumWindows(
            Some(visit),
            LPARAM(std::ptr::from_mut(&mut target) as isize),
        );
        if target.0.is_null() || !codex_window(target) {
            return Err("Codex 창이 열려 있지 않습니다.".into());
        }
        if IsIconic(target).as_bool() {
            let _ = ShowWindowAsync(target, SW_RESTORE);
        }
        if SetForegroundWindow(target).as_bool() || GetForegroundWindow() == target {
            Ok(())
        } else {
            Err("Windows에서 Codex 창으로 전환하지 못했습니다.".into())
        }
    }
}
