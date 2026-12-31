use super::*;
use std::fs;
use tauri::{
    ipc::{CallbackFn, InvokeBody},
    test::{get_ipc_response, mock_builder, mock_context, noop_assets, MockRuntime, INVOKE_KEY},
    webview::InvokeRequest,
    WebviewWindowBuilder,
};

const HEADER: &str = "\u{feff}---\r\n종류: 세부 문서\r\nID: s\r\n이름: 강화율\r\n# 보존\r\n---\r\n";
const TEXT: &str = "**강화** 🪴\r\n둘째 줄\r\n";

struct Fixture {
    _temp: tempfile::TempDir,
    root: PathBuf,
    data: PathBuf,
    app: tauri::App<MockRuntime>,
    main: WebviewWindow,
    project: String,
}

fn invoke(window: &WebviewWindow, cmd: &str, args: Value) -> Result<Value, Value> {
    get_ipc_response(
        window,
        InvokeRequest {
            cmd: cmd.into(),
            callback: CallbackFn(0),
            error: CallbackFn(1),
            url: if cfg!(windows) {
                "http://tauri.localhost"
            } else {
                "tauri://localhost"
            }
            .parse()
            .unwrap(),
            body: InvokeBody::Json(args),
            headers: Default::default(),
            invoke_key: INVOKE_KEY.into(),
        },
    )
    .map(|body| body.deserialize().unwrap())
}

impl Fixture {
    fn new() -> Self {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path().join("발전 설비");
        let data = temp.path().join("appdata");
        fs::create_dir_all(root.join("설명")).unwrap();
        fs::create_dir_all(data.join("config")).unwrap();
        let data = data.canonicalize().unwrap();
        fs::write(root.join("설명/s.md"), format!("{HEADER}{TEXT}")).unwrap();
        fs::write(
            root.join("t.md"),
            "---\nID: t\n종류: 노드\n이름: 터빈\n---\n본문",
        )
        .unwrap();
        fs::write(root.join("d.md"), "---\nID: d\n종류: 정의명제\n소유노드: t\n이름: 출력 상한\n명제: 터빈의 출력\n추가문서: [s]\n---\n[강화](설명/s.md#표)").unwrap();
        let app = mock_builder()
            .manage(Workspace::default())
            .invoke_handler(tauri::generate_handler![
                open_article,
                read_article,
                save_personal,
                navigation::navigate_article,
                reader::save_reader_width,
                reader::article_embed,
                reader::article_image,
                reader::finish_article_edit,
                crate::caption::caption_action,
                body::save_article_body,
                body::travel_article_body,
                body::set_article_editing
            ])
            .build(mock_context(noop_assets()))
            .unwrap();
        let main = WebviewWindowBuilder::new(&app, "main", Default::default())
            .build()
            .unwrap();
        let view = app
            .state::<Workspace>()
            .select_development(root.clone(), &data)
            .unwrap();
        Self {
            _temp: temp,
            root,
            data,
            app,
            main,
            project: view.project,
        }
    }

    fn open(&self, owner: &WebviewWindow, id: &str, fragment: &str) -> WebviewWindow {
        let key = invoke(
            owner,
            "open_article",
            json!({"project":self.project, "id":id, "node":id=="t", "fragment":fragment}),
        )
        .unwrap();
        self.app.get_webview_window(key.as_str().unwrap()).unwrap()
    }

    fn detail(&self, w: &WebviewWindow) -> Value {
        invoke(w, "read_article", json!({"revision":0})).unwrap()
    }
}

#[test]
fn reader_sources_links_and_checked_media() {
    let f = Fixture::new();
    let w = f.open(&f.main, "d", "");
    let detail = f.detail(&w);
    assert_eq!(detail["bodyStart"], 9);
    assert_eq!(detail["body"], "[강화](설명/s.md#표)");
    let tab = &detail["extras"][0];
    assert_eq!(tab["kind"], "note");
    assert_eq!(tab["bodyStart"], 7);
    assert_eq!(tab["body"], TEXT.replace('\r', ""));
    assert_eq!(tab["sourceBlocks"], json!([[1, 2]]));
    assert_eq!(tab["runs"][0], json!({"column":3,"line":7,"text":"강화"}));
    assert!(detail["documents"]
        .as_array()
        .unwrap()
        .iter()
        .any(|d| d["id"] == "s" && d["file"] == "설명/s.md"));
    let note = f.open(&w, "s", "표");
    let shared = f.detail(&note);
    assert_eq!(shared["contentVersion"], tab["contentVersion"]);
    assert_eq!(shared["related"][0]["id"], "d");
    let args = json!({"project":f.project,"id":"s"});
    assert_eq!(
        invoke(&w, "article_embed", args.clone()).unwrap()["body"],
        tab["body"]
    );
    assert!(invoke(&f.main, "article_embed", args).is_err());
    // Single-pixel GIF. Neither a matching suffix nor a relative path is sufficient alone.
    let gif = b"GIF89a\x01\x00\x01\x00\x80\x00\x00\x00\x00\x00\xff\xff\xff,\x00\x00\x00\x00\x01\x00\x01\x00\x00\x02\x02D\x01\x00;";
    fs::write(f.root.join("사진.gif"), gif).unwrap();
    fs::write(f.root.join("bad.png"), b"<script>").unwrap();
    fs::write(f.root.parent().unwrap().join("escape.gif"), gif).unwrap();
    fs::create_dir_all(f.root.join(".gamerules/personal")).unwrap();
    fs::write(f.root.join(".gamerules/personal/p.gif"), gif).unwrap();
    let image = |src| {
        invoke(
            &w,
            "article_image",
            json!({"project":f.project, "id":"s", "src":src}),
        )
    };
    assert!(image("../사진.gif")
        .unwrap()
        .as_str()
        .unwrap()
        .starts_with("data:image/gif;base64,"));
    for src in [
        "../bad.png",
        "../../escape.gif",
        "%2e%2e/%2e%2e/escape.gif",
        "../.gamerules/%70ersonal/p.gif",
        "https://example.org/a.gif",
        "//host/img.gif",
        "data:image/gif;base64,ABCD",
    ] {
        assert!(image(src).is_err(), "{src}");
    }
    // The UI can ask for a later tab's image first. Its request order must
    // not displace an earlier Markdown or wiki image from the 24 MiB budget.
    for path in ["first.gif", "설명/second.gif"] {
        let path = f.root.join(path);
        fs::write(&path, gif).unwrap();
        fs::OpenOptions::new()
            .write(true)
            .open(path)
            .unwrap()
            .set_len(12 * 1024 * 1024)
            .unwrap();
    }
    let main = f.root.join("d.md");
    let body = fs::read_to_string(&main).unwrap();
    fs::write(&main, format!("{body}\n![먼저](first.gif)\n")).unwrap();
    fs::write(
        f.root.join("설명/s.md"),
        format!("{HEADER}![[second.gif|180]]\n![나중](../사진.gif)"),
    )
    .unwrap();
    let snapshot = f.detail(&w);
    assert!(
        image("../사진.gif").is_err(),
        "later tab may not claim the first slot"
    );
    assert!(!snapshot["html"].as_str().unwrap().contains("data:image/"));
    assert!(!snapshot["extras"][0]["html"]
        .as_str()
        .unwrap()
        .contains("data:image/"));
    let embedded = json!({"project":f.project, "id":"t"});
    invoke(&w, "article_embed", embedded).unwrap();
    assert!(invoke(
        &w,
        "article_image",
        json!({"project":f.project,"id":"t","src":"사진.gif"})
    )
    .is_err());
    assert!(invoke(
        &note,
        "article_image",
        json!({"project":f.project,"id":"s","src":"../사진.gif"})
    )
    .is_ok());
    // Freeing one source slot makes room on the very next checked revision.
    fs::write(&main, body).unwrap();
    f.detail(&w);
    assert!(image("../사진.gif").is_ok());
    fs::copy(f.root.join("설명/s.md"), f.root.join("duplicate.md")).unwrap();
    assert!(f.detail(&w)["extras"][0]["error"]
        .as_str()
        .unwrap()
        .contains("ID"));
    assert!(invoke(&w, "open_article", json!({"project":f.project,"id":"s"})).is_err());
}

#[test]
fn attached_body_exact_version_and_history() {
    let f = Fixture::new();
    let w = f.open(&f.main, "d", "");
    let other = f.open(&f.main, "d", "");
    let first = f.detail(&w);
    let version = &first["extras"][0]["contentVersion"];
    assert_eq!(&f.detail(&other)["extras"][0]["contentVersion"], version);
    let path = f.root.join("설명/s.md");
    let before = fs::read(f.root.join("d.md")).unwrap();
    let save = |owner: &WebviewWindow, id: &str, version: &Value| {
        invoke(
            owner,
            "save_article_body",
            json!({"project":f.project,"id":id,"version":version,"body":"후\n"}),
        )
    };
    let app = f.app.state::<Workspace>();
    let not_open = app
        .current
        .lock()
        .unwrap()
        .as_ref()
        .unwrap()
        .view()
        .document_versions["t"]
        .clone();
    assert!(save(&w, "t", &json!(not_open)).is_err());
    let result = save(&w, "s", version).unwrap();
    assert_eq!(result["id"], "s");
    assert_eq!(
        result["contentVersion"],
        result["detail"]["extras"][0]["contentVersion"]
    );
    assert_ne!(&result["contentVersion"], version);
    assert_eq!(
        fs::read_to_string(&path).unwrap(),
        format!("{HEADER}후\r\n")
    );
    assert_eq!(fs::read(f.root.join("d.md")).unwrap(), before);
    assert!(save(&other, "s", version).is_err());
    let undo = |owner| {
        invoke(
            owner,
            "travel_article_body",
            json!({"project":f.project,"ticket":result["ticket"],"redo":false}),
        )
    };
    assert!(undo(&other).is_err());
    invoke(
        &w,
        "navigate_article",
        json!({"project":f.project,"from":"d","id":"t"}),
    )
    .unwrap();
    assert_eq!(&undo(&w).unwrap()["contentVersion"], version);
    assert_eq!(
        fs::read_to_string(&path).unwrap(),
        format!("{HEADER}{TEXT}")
    );
    fs::write(&path, format!("{HEADER}{TEXT}").replace('\r', "")).unwrap();
    assert!(
        save(&w, "s", version).is_err(),
        "line ending changes count as an external edit"
    );
    fs::write(&path, format!("{HEADER}{TEXT}")).unwrap();
    let inactive = save(&w, "s", version).unwrap();
    assert_eq!(inactive["detail"]["doc"]["id"], "t");
    assert_eq!(inactive["contentVersion"], result["contentVersion"]);
    fs::remove_file(&path).unwrap();
    assert!(save(&w, "s", &inactive["contentVersion"]).is_err());
    assert!(!path.exists());
}

#[test]
fn reader_preferences_preserve_workspace_and_settings() {
    let f = Fixture::new();
    let a = f.open(&f.main, "d", "");
    let b = f.open(&f.main, "t", "");
    let change = |value| {
        invoke(
            &f.main,
            "save_personal",
            json!({"project":f.project,"change":value}),
        )
    };
    let patch = |w, field, value| {
        invoke(
            w,
            "save_reader_width",
            json!({"project":f.project,"field":field,"value":value}),
        )
    };
    assert!(patch(&f.main, "panel", json!(400)).is_err());
    assert!(patch(&a, "panel", json!(0)).is_err());
    assert_eq!(
        patch(&a, "panel", json!(380)).unwrap(),
        json!({"panel":380})
    );
    let state = f.app.state::<Workspace>();
    let saved = || state.current.lock().unwrap().as_ref().unwrap().personal();
    assert!(
        saved()["workspace"].is_null(),
        "no fake empty board for a width-only profile"
    );
    let sheet = json!({"version":1, "placed":["t"],"hidden":[],"folded":[],"board":{"positions":[["t",{"x":1,"y":2}]],"camera":{"x":0,"y":0,"z":1},"fitted":false}});
    let mut snapshot = sheet.clone();
    snapshot["navigation"] =
        json!({"version":1,"active":0,"tabs":[[{"center":null,"view":sheet}]]});
    change(json!({"workspace":snapshot})).unwrap();
    patch(&b, "document", json!(630)).unwrap();
    patch(&a, "panel", json!(370)).unwrap();
    change(json!({"workspace":snapshot})).unwrap();
    let appearance = json!({"theme":"dark","font":"Gulim","size":14,"snapDistance":12});
    change(json!({"appearance":appearance})).unwrap();
    let theme = json!({"theme":"file-1","palette":"teal","highlight":"2","files":[{"name":"테마","css":"h1 {color: blue}"}]});
    change(json!({"documentTheme":theme})).unwrap();
    let mut bad = theme.clone();
    bad["theme"] = json!("file-2");
    assert!(change(json!({"documentTheme":bad})).is_err());
    assert_eq!(f.detail(&a)["documentTheme"], theme);
    let next = state.select_development(f.root.clone(), &f.data).unwrap();
    assert_eq!(
        next.personal["readerWidths"],
        json!({"document":630,"panel":370})
    );
    assert_eq!(next.personal["workspace"], snapshot);
    assert_eq!(next.personal["appearance"], appearance);
    assert_eq!(next.personal["documentTheme"], theme);
    assert!(patch(&a, "panel", Value::Null).is_err());
    let fresh = invoke(
        &f.main,
        "open_article",
        json!({"project":next.project,"id":"d"}),
    )
    .unwrap();
    let window = f.app.get_webview_window(fresh.as_str().unwrap()).unwrap();
    assert_eq!(
        invoke(
            &window,
            "save_reader_width",
            json!({"project":next.project,"field":"panel","value":null})
        )
        .unwrap(),
        json!({"document":630})
    );
    assert_eq!(saved()["workspace"], snapshot);
    // A close right after the wheel event can remove the native binding
    // before any detached task runs. The command must already own the change.
    let last = reader::save_reader_width(
        window.clone(),
        next.project.clone(),
        personal::WidthField::Document,
        Some(620),
    );
    state.forget(window.label());
    assert_eq!(last.unwrap(), json!({"document":620}));
    let reopened = state.select_development(f.root.clone(), &f.data).unwrap();
    assert_eq!(reopened.personal["readerWidths"], json!({"document":620}));
}

#[test]
fn reader_navigation_size_and_draft_protection() {
    assert_eq!(reader::reader_size(100, None), (1120., 760.));
    assert_eq!(reader::reader_size(200, None), (2240., 1520.));
    let (width, height) = reader::reader_size(200, Some((1280., 720.)));
    assert!(width < 1280. && height < 720. && width >= 420. && height >= 320.);
    let f = Fixture::new();
    let parent = f.open(&f.main, "d", "");
    let nested = f.open(&parent, "t", "단락");
    let ws = f.app.state::<Workspace>();
    assert_eq!(
        ws.binding(nested.label()).unwrap().origin,
        [parent.label(), "main"]
    );
    assert_eq!(f.detail(&nested)["fragment"], "단락");
    assert!(f.detail(&nested)["fragment"].is_null());
    let explicit = f.open(&parent, "s", "");
    assert!(!ws.take_explicit_close(explicit.label()));
    invoke(&explicit, "caption_action", json!({"action":"close"})).unwrap();
    assert!(ws.take_explicit_close(explicit.label()));
    assert!(!ws.take_explicit_close(explicit.label()));
    assert!(!ws.take_explicit_close(parent.label()));
    ws.forget(explicit.label());
    let args = json!({"project":f.project,"id":"t","node":true});
    let count = f.app.webview_windows().len();
    fs::remove_file(f.root.join("t.md")).unwrap();
    assert!(invoke(&parent, "open_article", args).is_err());
    assert_eq!(f.app.webview_windows().len(), count);
    let register = |w, editing| invoke(w, "set_article_editing", json!({"editing":editing}));
    let version = f.detail(&parent)["contentVersion"].clone();
    let before = fs::read(f.root.join("d.md")).unwrap();
    let save = |project: &str| {
        invoke(
            &parent,
            "save_article_body",
            json!({"project":project,"id":"d","version":version,"body":"초안"}),
        )
    };
    assert!(register(&f.main, true).is_err());
    // The editor may already be mounted when the watcher loses the source.
    // The first input must still arm close protection, without granting a save.
    ws.current.lock().unwrap().as_mut().unwrap().unavailable = true;
    register(&parent, true).unwrap();
    assert_eq!(ws.draft_owner(None).as_deref(), Some(parent.label()));
    // An editor can arm while main is awaiting its personal-settings flush.
    // Only an interrupted second main close should release the inert UI.
    ws.flush_before_close.store(false, Ordering::Release);
    assert_eq!(
        ws.guard_close(parent.label()),
        Some((parent.label().into(), false))
    );
    assert_eq!(ws.guard_close("settings"), None);
    assert!(!ws.flush_before_close.load(Ordering::Acquire));
    assert_eq!(ws.guard_close("main"), Some((parent.label().into(), true)));
    assert!(ws.flush_before_close.load(Ordering::Acquire));
    assert_eq!(ws.guard_close("main"), Some((parent.label().into(), false)));
    assert!(save(&f.project).is_err());
    assert_eq!(fs::read(f.root.join("d.md")).unwrap(), before);
    ws.current.lock().unwrap().as_mut().unwrap().unavailable = false;
    register(&nested, true).unwrap();
    assert!(ws.select(f.root.clone()).is_err());
    let wait = ws
        .begin_resolution(nested.label(), reader::Action::Folder)
        .unwrap();
    let finish = |w, action, proceed| {
        invoke(
            w,
            "finish_article_edit",
            json!({"action":action,"proceed":proceed}),
        )
    };
    assert!(finish(&parent, "folder", true).is_err());
    assert!(finish(&nested, "main", true).is_err());
    assert!(finish(&nested, "folder", true).is_err());
    finish(&nested, "folder", false).unwrap();
    assert!(!wait.recv().unwrap());
    let wait = ws
        .begin_resolution(parent.label(), reader::Action::Reader)
        .unwrap();
    register(&parent, false).unwrap();
    finish(&parent, "reader", true).unwrap();
    assert!(wait.recv().unwrap());
    assert!(finish(&parent, "reader", true).is_err());
    assert_eq!(ws.draft_owner(None).as_deref(), Some(nested.label()));
    ws.forget(nested.label());
    let replacement = ws.select(f.root.clone()).unwrap();
    register(&parent, true).unwrap();
    assert_eq!(ws.draft_owner(None).as_deref(), Some(parent.label()));
    assert!(save(&f.project).is_err());
    assert!(save(&replacement.project).is_err());
    assert_eq!(fs::read(f.root.join("d.md")).unwrap(), before);
    ws.forget(parent.label());
    assert!(ws.draft_owner(None).is_none());
    assert!(ws.guard_close("main").is_none());
    assert!(register(&parent, true).is_err());
}
