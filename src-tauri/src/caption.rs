//! Keep the native caption, hit testing, system menu and window controls.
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
        Graphics::Dwm::{DwmSetWindowAttribute, DWMWA_CAPTION_COLOR, DWMWA_TEXT_COLOR},
        UI::{
            Accessibility::{HCF_HIGHCONTRASTON, HIGHCONTRASTW},
            WindowsAndMessaging::{SystemParametersInfoW, SPI_GETHIGHCONTRAST},
        },
    };

    let Ok(hwnd) = window.hwnd() else { return };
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
    for (key, value) in [(DWMWA_CAPTION_COLOR, bg), (DWMWA_TEXT_COLOR, fg)] {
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
