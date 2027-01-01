//! The Wry runtime can log a creation error after the window builder returned.
//! Give the isolated driver a single sanitized failure marker for this run.

use std::path::Path;

pub(crate) fn record(dir: &Path, target: &str, message: &str) {
    if target != "tauri_runtime_wry" || !message.starts_with("failed to create webview:") {
        return;
    }
    let hresult = message
        .split_once("HRESULT(")
        .and_then(|(_, rest)| rest.split_once(')'))
        .map(|(code, _)| code)
        .filter(|code| {
            code.len() == 10
                && code.starts_with("0x")
                && code[2..].bytes().all(|b| b.is_ascii_hexdigit())
        });
    let data = serde_json::json!({"pid": std::process::id(), "hresult": hresult});
    if let Ok(mut tmp) = tempfile::NamedTempFile::new_in(dir) {
        if serde_json::to_writer(&mut tmp, &data).is_ok() {
            let _ = tmp.persist_noclobber(dir.join("webview-error.json"));
        }
    }
}

#[cfg(all(windows, not(test), feature = "desktop"))]
pub(crate) fn install() {
    use std::env;
    use std::path::PathBuf;

    struct Sink(PathBuf);
    impl log::Log for Sink {
        fn enabled(&self, meta: &log::Metadata<'_>) -> bool {
            meta.level() == log::Level::Error && meta.target() == "tauri_runtime_wry"
        }
        fn log(&self, entry: &log::Record<'_>) {
            if self.enabled(entry.metadata()) {
                record(&self.0, entry.target(), &entry.args().to_string());
            }
        }
        fn flush(&self) {}
    }

    let Some(dir) = env::var_os("RULEGRAPH_CI_WEBVIEW_LOG").map(PathBuf::from) else {
        return;
    };
    if env::var_os("RULEGRAPH_CI_DATA_ROOT").is_none()
        || !dir.is_absolute()
        || !dir.components().any(|part| part.as_os_str() == ".harness")
        || !dir.is_dir()
    {
        return;
    }
    if log::set_boxed_logger(Box::new(Sink(dir))).is_ok() {
        log::set_max_level(log::LevelFilter::Error);
    }
}
