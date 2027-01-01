//! Worktree-scoped state. Project files always come from the user's folder picker.
use crate::storage;
use std::{
    fs, io,
    path::{Path, PathBuf},
};
use tauri::{Manager, Runtime, WebviewUrl, WebviewWindowBuilder};

pub struct Profile {
    pub session_id: uuid::Uuid,
    webview: PathBuf,
    config: PathBuf,
    title: String,
    port: u16,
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
            project
                .file_name()
                .unwrap_or_default()
                .to_string_lossy()
                .into_owned()
        });
        Self::new(project, &data, Path::new(&webview), title, port)
    }

    fn new(
        project: &Path,
        data: &Path,
        webview: &Path,
        title: String,
        port: u16,
    ) -> io::Result<Self> {
        let work = project.canonicalize()?.join(".harness/dev");
        let webview = checked(&work.join("webview"), webview)?;
        let data = checked(&work.join("appdata"), data)?;
        let config = work.join("appdata/config");
        checked(&config, &data.join("config"))?;
        Ok(Self {
            session_id: uuid::Uuid::new_v4(),
            webview,
            config,
            title,
            port,
        })
    }

    pub fn zoom(&self) -> Option<u16> {
        storage::read(&self.config.canonicalize().ok()?, Path::new("app-zoom"), 8)
            .ok()
            .and_then(|bytes| std::str::from_utf8(&bytes).ok()?.parse().ok())
            .filter(|p: &u16| (50..=200).contains(p) && p % 10 == 0)
    }

    pub fn appdata(&self) -> &Path {
        self.config.parent().expect("validated appdata/config")
    }

    pub fn save_zoom(&self, percent: u16) -> io::Result<()> {
        use std::io::Write;
        let mut file = tempfile::NamedTempFile::new_in(&self.config)?;
        write!(file, "{percent}")?;
        file.persist(self.config.join("app-zoom"))?;
        Ok(())
    }
}

fn window_title(label: &str, title: &str, task: &str, suffix: &str) -> String {
    if label == "main" {
        task.to_owned()
    } else {
        format!("{title}{suffix}")
    }
}

pub fn reader_title<R: Runtime>(app: &impl Manager<R>, title: &str) -> String {
    match app.try_state::<Profile>() {
        Some(p) => format!("{title} [{} · {}]", p.title, p.port),
        None => title.to_owned(),
    }
}

pub fn window<'a, R: Runtime, M: Manager<R>>(
    app: &'a M,
    label: impl Into<String>,
    url: WebviewUrl,
    title: &str,
) -> WebviewWindowBuilder<'a, R, M> {
    let label = label.into();
    let builder = WebviewWindowBuilder::new(app, &label, url)
        .decorations(false)
        .shadow(true)
        .initialization_script(format!(
            "window.__RULEGRAPH_CAPTION__ = {};",
            serde_json::Value::String(title.into())
        ))
        .initialization_script("window.__RULEGRAPH_CONTROL__ = 2;");
    #[cfg(all(windows, feature = "desktop", not(test)))]
    if let Some(script) = app.try_state::<crate::sessions::StartupScript>() {
        let builder = if let Some(data) = crate::sessions::portable_data() {
            builder.data_directory(data.join("WebView2"))
        } else {
            builder
        };
        let focus = app
            .try_state::<crate::sessions::Session>()
            .is_none_or(|session| session.initial_focus(&label));
        return builder
            .focused(focus)
            .title(title)
            .initialization_script(&script.0);
    }
    let Some(profile) = app.try_state::<Profile>() else {
        return builder.title(title);
    };
    let task = &profile.title;
    let suffix = format!(" [{task} · {}]", profile.port);
    let caption = window_title(&label, title, task, &suffix);
    builder
        .title(&caption)
        .data_directory(profile.webview.clone())
        .initialization_script(format!(
            "window.__RULEGRAPH_DEV_SUFFIX__ = {}; window.__RULEGRAPH_DEV_TITLE__ = {}; window.__RULEGRAPH_SESSION_ID__ = '{}';",
            serde_json::Value::String(suffix),
            serde_json::Value::String(caption),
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
        let a = Profile::new(tmp.path(), &data, &webview, "이전".into(), 1420).unwrap();
        let b = Profile::new(tmp.path(), &data, &webview, "갱신".into(), 1421).unwrap();
        assert_eq!(a.appdata(), data.canonicalize().unwrap());
        assert_eq!(b.appdata(), a.appdata());
        assert_ne!(a.session_id, b.session_id);
        assert!(!data.join("profiles").exists());
    }

    #[test]
    fn dev_main_shows_only_the_task_but_readers_keep_the_document() {
        for task in ["F13 단축키 설정", "F15 제목 표시줄", "Rulegraph · main c890073"] {
            for port in [1420, 1421] {
                let suffix = format!(" [{task} · {port}]");
                assert_eq!(window_title("main", "Z3 Rulebook", task, &suffix), task);
                assert_eq!(
                    window_title("main", "Z3 Rulebook — 발전 설비", task, &suffix),
                    task
                );
                assert_eq!(
                    window_title("reader-1", "출력 상한 — Z3 Rulebook", task, &suffix),
                    format!("출력 상한 — Z3 Rulebook{suffix}")
                );
            }
        }
    }

    #[test]
    fn f03_launcher_appdata_keeps_the_verified_root() {
        let tmp = tempfile::tempdir().unwrap();
        let work = tmp.path().join(".harness/dev");
        let data = work.join("appdata");
        let web = work.join("webview");
        fs::create_dir_all(data.join("config")).unwrap();
        fs::create_dir_all(&web).unwrap();
        let p = Profile::new(tmp.path(), &data, &web, "F03".into(), 1420).unwrap();
        assert_eq!(p.appdata(), data.canonicalize().unwrap());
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
            Profile::new(project, &data, &webview, "D02 작업".into(), port).unwrap()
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
            assert!(Profile::new(a.path(), bad, &left.webview, "A".into(), 1420).is_err());
        }
        assert!(Profile::new(a.path(), &data, &right.webview, "A".into(), 1420).is_err());
    }
}
