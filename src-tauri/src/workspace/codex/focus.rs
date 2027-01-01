//! Activate the frontmost regular Codex window. No protocol URI or input.
use windows::{
    core::{BOOL, PWSTR},
    Win32::{
        Foundation::{CloseHandle, HWND, LPARAM},
        Graphics::Dwm::{DwmGetWindowAttribute, DWMWA_CLOAKED, DWM_CLOAKED_SHELL},
        Storage::Packaging::Appx::GetPackageFamilyName,
        System::Com::{
            CoCreateInstance, CoInitializeEx, CoUninitialize, CLSCTX_INPROC_SERVER,
            COINIT_MULTITHREADED,
        },
        System::Threading::{OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION},
        UI::{
            Shell::{IVirtualDesktopManager, VirtualDesktopManager},
            WindowsAndMessaging::*,
        },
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

unsafe fn cloak(hwnd: HWND) -> Option<u32> {
    let mut flags = 0u32;
    DwmGetWindowAttribute(
        hwnd,
        DWMWA_CLOAKED,
        std::ptr::from_mut(&mut flags).cast(),
        4,
    )
    .ok()?;
    Some(flags)
}

#[derive(Default)]
struct Candidates {
    target: Option<HWND>,
    other_desktop: bool,
    desktops: Option<IVirtualDesktopManager>,
}
impl Candidates {
    fn consider(&mut self, hwnd: HWND, flags: u32, current: Option<bool>) -> bool {
        // The shell cloaks otherwise ordinary windows on inactive virtual
        // desktops. App-hidden/owned surfaces must never become targets.
        if flags != 0 && flags != DWM_CLOAKED_SHELL {
            return false;
        }
        let local = current.unwrap_or(flags == 0);
        if local || self.target.is_none() {
            self.target = Some(hwnd);
            self.other_desktop = !local;
        }
        local
    }
}

unsafe extern "system" fn visit(hwnd: HWND, data: LPARAM) -> BOOL {
    if codex_window(hwnd) {
        let candidates = &mut *(data.0 as *mut Candidates);
        let current = candidates
            .desktops
            .as_ref()
            .and_then(|m| m.IsWindowOnCurrentVirtualDesktop(hwnd).ok())
            .map(|b| b.as_bool());
        if candidates.consider(hwnd, cloak(hwnd).unwrap_or_default(), current) {
            return BOOL(0);
        }
    }
    BOOL(1)
}

fn activated(foreground: bool, flags: Option<u32>) -> bool {
    foreground && flags == Some(0)
}

unsafe fn select_window() -> Result<(HWND, bool), String> {
    let mut candidates = Candidates {
        desktops: CoCreateInstance(&VirtualDesktopManager, None, CLSCTX_INPROC_SERVER).ok(),
        ..Default::default()
    };
    // EnumWindows is synchronous. Continue past other desktops until we
    // find a local window, preserving the first fallback in Z order.
    let result = EnumWindows(
        Some(visit),
        LPARAM(std::ptr::from_mut(&mut candidates) as isize),
    );
    match candidates.target {
        Some(hwnd) if codex_window(hwnd) => Ok((hwnd, candidates.other_desktop)),
        None if result.is_ok() => Err("Codex 창이 열려 있지 않습니다.".into()),
        _ => Err("Codex 창을 확인하지 못했습니다.".into()),
    }
}

pub(super) fn activate() -> Result<(), String> {
    // This runs on a blocking worker. Do not move windows between desktops
    // or synthesize desktop-switch shortcuts. The shell owns activation.
    unsafe {
        let initialized = CoInitializeEx(None, COINIT_MULTITHREADED).is_ok();
        let selected = select_window();
        if initialized {
            CoUninitialize();
        }
        let (target, other) = selected?;
        if IsIconic(target).as_bool() {
            let _ = ShowWindowAsync(target, SW_RESTORE);
        }
        let _ = SetForegroundWindow(target);
        // A virtual desktop transition can finish after SetForegroundWindow.
        for _ in 0..40 {
            if activated(
                GetForegroundWindow() == target && !IsIconic(target).as_bool(),
                cloak(target),
            ) {
                return Ok(());
            }
            std::thread::sleep(std::time::Duration::from_millis(25));
        }
        if other || cloak(target) == Some(DWM_CLOAKED_SHELL) {
            Err("Codex가 다른 가상 데스크톱에 있습니다. Win+Tab에서 전환하세요.".into())
        } else {
            Err("Windows에서 Codex 창으로 전환하지 못했습니다.".into())
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use windows::Win32::Graphics::Dwm::{
        DWM_CLOAKED_APP, DWM_CLOAKED_INHERITED, DWM_CLOAKED_SHELL,
    };

    #[test]
    fn prefer_local_codex_and_keep_the_first_shell_cloaked_fallback() {
        let mut candidates = Candidates::default();
        let h = |n: usize| HWND(n as *mut _);
        for flags in [
            DWM_CLOAKED_APP,
            DWM_CLOAKED_INHERITED,
            DWM_CLOAKED_APP | DWM_CLOAKED_SHELL,
        ] {
            assert!(!candidates.consider(h(1), flags, Some(false)));
        }
        assert_eq!(candidates.target, None);
        assert!(!candidates.consider(h(2), DWM_CLOAKED_SHELL, Some(false)));
        assert!(!candidates.consider(h(3), DWM_CLOAKED_SHELL, None));
        assert!(!candidates.consider(h(5), 0, Some(false)));
        assert_eq!(candidates.target, Some(h(2)));
        assert!(candidates.other_desktop);
        assert!(candidates.consider(h(4), 0, Some(true)));
        assert_eq!(candidates.target, Some(h(4)));
        assert!(!candidates.other_desktop);
    }

    #[test]
    fn foreground_success_requires_a_visible_window() {
        assert!(!activated(true, Some(DWM_CLOAKED_SHELL)));
        assert!(!activated(false, Some(0)));
        assert!(!activated(true, None));
        assert!(activated(true, Some(0)));
    }
}
