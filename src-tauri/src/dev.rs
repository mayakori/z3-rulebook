//! Worktree-scoped state. Project files always come from the user's folder picker.
use crate::storage;
use std::{
    fs, io,
    path::{Path, PathBuf},
};
use tauri::{Manager, Runtime, WebviewUrl, WebviewWindowBuilder};

pub struct Profile {
    /// Validated launcher root for F03. No installed registry in dev.
    pub data_dir: PathBuf,
    pub session_id: uuid::Uuid,
    webview: PathBuf,
    title: String,
}

fn invalid() -> io::Error {
    io::Error::other("INVALID_DEV_PATH: 이 워크트리에서 src-tauri/dev.cmd로 실행하세요.")
}

// Reject missing, empty, redirected or foreign roots before any WebView is created.
fn checked(expected: &Path, actual: &Path) -> io::Result<PathBuf> {
    if !actual.is_absolute()
        || !expected.is_dir()
        || storage::is_link(&fs::symlink_metadata(expected)?)
        || actual.canonicalize()? != expected
    {
        return Err(invalid());
    }
    Ok(actual.to_owned())
}

impl Profile {
    #[cfg(not(test))]
    pub fn load(identifier: &str, port: u16) -> io::Result<Self> {
        use std::env;
        let project = Path::new(env!("CARGO_MANIFEST_DIR"))
            .parent()
            .ok_or_else(invalid)?;
        let webview = env::var_os("WEBVIEW2_USER_DATA_FOLDER").ok_or_else(invalid)?;
        let data = match env::var_os("GAMERULES_DATA_DIR") {
            Some(p) => PathBuf::from(p),
            // A Rust rebuild may have been started by the previous launcher.
            // Even then, accept only this checkout's existing WebView profile.
            None if identifier == "local.gamerules.rulegraph.preview" => {
                let work = project.canonicalize()?.join(".harness/dev");
                checked(&work.join("webview"), Path::new(&webview))?;
                let path = work.join("appdata");
                if !path.try_exists()? {
                    fs::create_dir(&path)?;
                }
                checked(&path, &path)?;
                if !path.join("config").try_exists()? {
                    fs::create_dir(path.join("config"))?;
                }
                path
            }
            None => return Err(invalid()),
        };
        let title = env::var("GAMERULES_DEV_TITLE").unwrap_or_else(|_| {
            format!(
                "{} · {port}",
                project.file_name().unwrap_or_default().to_string_lossy()
            )
        });
        Self::new(project, &data, Path::new(&webview), title)
    }

    fn new(project: &Path, data: &Path, webview: &Path, title: String) -> io::Result<Self> {
        let work = project.canonicalize()?.join(".harness/dev");
        let webview = checked(&work.join("webview"), webview)?;
        let data = checked(&work.join("appdata"), data)?;
        checked(&work.join("appdata/config"), &data.join("config"))?;
        Ok(Self {
            data_dir: data,
            session_id: uuid::Uuid::new_v4(),
            webview,
            title,
        })
    }

    pub fn zoom(&self) -> Option<u16> {
        storage::read(
            &self.data_dir.join("config").canonicalize().ok()?,
            Path::new("app-zoom"),
            8,
        )
        .ok()
        .and_then(|bytes| std::str::from_utf8(&bytes).ok()?.parse().ok())
        .filter(|p: &u16| (50..=200).contains(p) && p % 10 == 0)
    }

    pub fn save_zoom(&self, percent: u16) -> io::Result<()> {
        use std::io::Write;
        let config = self.data_dir.join("config");
        let mut file = tempfile::NamedTempFile::new_in(&config)?;
        write!(file, "{percent}")?;
        file.persist(config.join("app-zoom"))?;
        Ok(())
    }
}

pub fn window<'a, R: Runtime, M: Manager<R>>(
    app: &'a M,
    label: impl Into<String>,
    url: WebviewUrl,
    title: &str,
) -> WebviewWindowBuilder<'a, R, M> {
    let builder = WebviewWindowBuilder::new(app, label, url);
    #[cfg(all(windows, feature = "desktop", not(test)))]
    if let Some(lease) = app.try_state::<crate::sessions::Lease>() {
        return builder
            .title(title)
            .data_directory(lease.webview.clone())
            .initialization_script(crate::sessions::desktop::init(&lease));
    }
    let Some(profile) = app.try_state::<Profile>() else {
        return builder.title(title);
    };
    let suffix = format!(" [{}]", profile.title);
    builder
        .title(format!("{title}{suffix}"))
        .data_directory(profile.webview.clone())
        .initialization_script(format!(
            "window.__RULEGRAPH_DEV_SUFFIX__ = {}; window.__RULEGRAPH_SESSION_ID__ = '{}';",
            serde_json::Value::String(suffix),
            profile.session_id
        ))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn f04_local_root_survives_app_rebuild_but_session_changes() {
        let tmp = tempfile::tempdir().unwrap();
        let work = tmp.path().join(".harness/dev");
        let data = work.join("appdata");
        let webview = work.join("webview");
        fs::create_dir_all(data.join("config")).unwrap();
        fs::create_dir_all(&webview).unwrap();
        let a = Profile::new(tmp.path(), &data, &webview, "이전 · 1420".into()).unwrap();
        let b = Profile::new(tmp.path(), &data, &webview, "갱신 · 1421".into()).unwrap();
        assert_eq!(a.data_dir, data);
        assert_eq!(b.data_dir, a.data_dir);
        assert_ne!(a.session_id, b.session_id);
        assert!(!data.join("profiles").exists());
    }

    #[test]
    fn stable_profile_per_checkout_even_when_ports_change() {
        let a = tempfile::tempdir().unwrap();
        let b = tempfile::tempdir().unwrap();
        let open = |project: &Path, port: u16| {
            let work = project.join(".harness/dev");
            let data = work.join("appdata");
            let webview = work.join("webview");
            fs::create_dir_all(data.join("config")).unwrap();
            fs::create_dir_all(&webview).unwrap();
            Profile::new(project, &data, &webview, port.to_string()).unwrap()
        };
        let left = open(a.path(), 1420);
        let right = open(b.path(), 1421);
        left.save_zoom(120).unwrap();
        assert_eq!(right.zoom(), None);
        right.save_zoom(90).unwrap();
        assert_eq!(open(a.path(), 1421).zoom(), Some(120));
        assert_eq!(open(b.path(), 1420).zoom(), Some(90));
        let data = a.path().join(".harness/dev/appdata");
        for bad in [Path::new(""), Path::new("appdata"), b.path()] {
            assert!(Profile::new(a.path(), bad, &left.webview, "A".into()).is_err());
        }
        assert!(Profile::new(a.path(), &data, &right.webview, "A".into()).is_err());
    }
}
