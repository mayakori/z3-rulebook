use super::*;
use serde_json::{json, Value};
use tauri::ipc::CallbackFn;
use tauri::test::{
    get_ipc_response, mock_builder, mock_context, noop_assets, MockRuntime, INVOKE_KEY,
};
use tauri::webview::InvokeRequest;

fn fixture() -> (tauri::App<MockRuntime>, WebviewWindow) {
    let app = mock_builder()
        .manage(Workspace::default())
        .invoke_handler(tauri::generate_handler![
            open_detail,
            caption::caption_action,
            caption::caption_layout,
            workspace::settings_window,
            workspace::workspace_close,
            set_app_zoom,
            save_dev_zoom,
            dev_zoom,
            workspace::codex::codex_focus,
            workspace::codex::codex_status,
            workspace::codex::codex_connect,
            workspace::codex::codex_send,
            workspace::choose_folder,
            workspace::save_personal,
            workspace::import_settings,
            workspace::open_canvas_folder,
            workspace::refresh_folder,
            workspace::open_article,
            workspace::body::save_article_body,
            workspace::body::travel_article_body,
            workspace::body::release_article_edit,
            workspace::body::set_article_editing,
            workspace::read_article
        ])
        .build(mock_context(noop_assets()))
        .unwrap();
    let main = WebviewWindowBuilder::new(&app, "main", Default::default())
        .build()
        .unwrap();
    (app, main)
}

fn request(source: &WebviewWindow, id: &str, compare: bool) -> Result<(), Value> {
    invoke(
        source,
        "open_detail",
        json!({ "id": id, "compare": compare }),
    )
}

fn invoke(source: &WebviewWindow, cmd: &str, args: Value) -> Result<(), Value> {
    get_ipc_response(
        source,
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
            body: tauri::ipc::InvokeBody::Json(args),
            headers: Default::default(),
            invoke_key: INVOKE_KEY.into(),
        },
    )
    .map(|_| ())
}

#[test]
fn f04_unavailable_history_still_validates_the_selected_source() {
    let (app, main) = fixture();
    let temp = tempfile::tempdir().unwrap();
    let root = temp.path().join("원본");
    std::fs::create_dir(&root).unwrap();
    let ws = app.state::<Workspace>();
    ws.select_installed(
        crate::sessions::FolderRef::capture(&root).unwrap(),
        None,
        None,
    )
    .unwrap();
    std::fs::rename(&root, temp.path().join("old")).unwrap();
    std::fs::create_dir(&root).unwrap();
    let file = root.join("new.md");
    let body = "---\n종류: 노드\n이름: 미등록\n---";
    std::fs::write(&file, body).unwrap();
    assert!(invoke(
        &main,
        "refresh_folder",
        json!({"project":"","revision":0,"force":true})
    )
    .is_err());
    assert_eq!(std::fs::read_to_string(file).unwrap(), body);
}

#[test]
fn f04_replacement_folder_cannot_inherit_installed_access() {
    let (app, main) = fixture();
    let temp = tempfile::tempdir().unwrap();
    let run = crate::sessions::Session::start(&temp.path().join("local"), None).unwrap();
    let root = temp.path().join("설비");
    std::fs::create_dir(&root).unwrap();
    app.manage(run.session);
    let state = app.state::<Workspace>();
    state
        .select_installed(
            crate::sessions::FolderRef::capture(&root).unwrap(),
            None,
            Some(&app.state::<crate::sessions::Session>()),
        )
        .unwrap();
    assert!(invoke(&main, "choose_folder", json!({})).is_ok());
    std::fs::rename(&root, temp.path().join("original")).unwrap();
    std::fs::create_dir(&root).unwrap();
    let doc = root.join("new.md");
    let text = "---\n종류: 노드\n이름: 바뀐 폴더\n---";
    std::fs::write(&doc, text).unwrap();
    let refresh = || {
        invoke(
            &main,
            "refresh_folder",
            json!({"project":"","revision":0,"force":true}),
        )
    };
    assert!(
        refresh().is_err(),
        "the active profile no longer owns this directory"
    );
    assert_eq!(std::fs::read_to_string(doc).unwrap(), text);
}

#[test]
fn f13_settings_opening_size_respects_zoom_and_work_area() {
    use crate::workspace::settings_size;
    let desktop = Some((2560., 1392.));
    assert_eq!(settings_size(100, desktop), (896., 648.));
    assert_eq!(settings_size(150, desktop), (1344., 956.));
    assert_eq!(settings_size(200, desktop), (1792., 1264.));
    assert_eq!(settings_size(50, None), (448., 340.));
    for area in [(1366., 728.), (1280., 680.), (1920., 1040.), (800., 600.)] {
        let (width, height) = settings_size(200, Some(area));
        assert!((420.0..area.0).contains(&width));
        assert!((320.0..area.1).contains(&height));
        assert!(width <= height * 1.6);
    }
}

#[test]
fn f15_settings_have_one_main_owned_window_and_no_folder_authority() {
    let (app, main) = fixture();
    let open = |w| invoke(w, "settings_window", json!({"action":"open"}));
    assert!(invoke(&main, "settings_window", json!({"action":"open","appZoom":205})).is_err());
    open(&main).unwrap();
    let settings = app.get_webview_window("settings").unwrap();
    open(&main).unwrap();
    assert_eq!(app.webview_windows().len(), 2);
    assert!(open(&settings).is_err());
    assert!(invoke(&settings, "workspace_close", json!({"proceed":true})).is_err());
    invoke(&main, "workspace_close", json!({"proceed":false})).unwrap();
    assert!(app.state::<Workspace>().flush_before_close.load(std::sync::atomic::Ordering::Acquire));
    assert!(invoke(&settings, "choose_folder", json!({})).is_err());
    assert!(invoke(&settings, "import_settings", json!({"project":"p"})).is_err());
    assert!(invoke(&settings, "save_personal", json!({"project":"p","change":{"appZoom":200}})).is_err());
    assert!(invoke(&settings, "open_canvas_folder", json!({"project":"p","entry":null})).is_err());
    assert!(invoke(&main, "caption_action", json!({"action":"destroy"})).is_err());
    request(&main, "c", false).unwrap();
    assert!(open(&app.get_webview_window("detail-c").unwrap()).is_err());
}

#[test]
fn zoom_accepts_only_supported_steps_in_main_and_detail_windows() {
    let (app, main) = fixture();
    request(&main, "c", false).unwrap();
    let detail = app.get_webview_window("detail-c").unwrap();
    for window in [&main, &detail] {
        for percent in [50, 90, 100, 110, 200] {
            invoke(window, "set_app_zoom", json!({ "percent": percent })).unwrap();
        }
        for percent in [0, 40, 105, 210] {
            assert!(invoke(window, "set_app_zoom", json!({ "percent": percent })).is_err());
        }
    }
    assert_eq!(
        invoke(&detail, "save_dev_zoom", json!({"percent": 200})),
        Err(json!("INVALID_REQUEST"))
    );
    assert_eq!(
        invoke(&main, "save_dev_zoom", json!({"percent": 105})),
        Err(json!("INVALID_REQUEST"))
    );
    assert_eq!(
        invoke(&main, "save_dev_zoom", json!({"percent": 200})),
        Err(json!("DEV_UNAVAILABLE"))
    );
    assert_eq!(app.webview_windows().len(), 2);
}

#[test]
fn open_reuse_and_compare_through_ipc() {
    let (app, main) = fixture();
    request(&main, "c", false).unwrap();
    let power = app.get_webview_window("detail-c").unwrap();
    request(&main, "c", false).unwrap();
    assert_eq!(app.webview_windows().len(), 2);
    request(&power, "b", true).unwrap();
    assert!(app.get_webview_window("detail-b").is_some());
    assert_eq!(app.webview_windows().len(), 3);
}

#[test]
fn reject_invalid_requests_without_adding_windows() {
    let (app, main) = fixture();
    assert_eq!(
        request(&main, "missing", false).unwrap_err(),
        "등록되지 않은 명제입니다."
    );
    assert_eq!(
        request(&main, "c", true).unwrap_err(),
        "설명 창에서 비교할 수 있습니다."
    );
    assert_eq!(app.webview_windows().len(), 1);
    request(&main, "def-f", false).unwrap();
    let oil = app.get_webview_window("detail-def-f").unwrap();
    assert_eq!(
        request(&oil, "def-f", true).unwrap_err(),
        "비교할 다른 명제를 선택하세요."
    );
    assert_eq!(app.webview_windows().len(), 2);
}

#[test]
fn folder_ipc_binds_new_windows_to_known_claims_and_one_project() {
    let (app, main) = fixture();
    let temp = tempfile::tempdir().unwrap();
    let root = temp.path();
    std::fs::write(root.join("n.md"), "---\nID: n\n종류: 노드\n이름: 터빈\n---").unwrap();
    std::fs::write(
        root.join("def.md"),
        "---\nID: d\n종류: 정의명제\n이름: 정의\n소유노드: n\n명제: 설비다\n---\n내용",
    )
    .unwrap();
    let state = app.state::<Workspace>();
    state.select(root.into()).unwrap();
    let view = get_ipc_response(
        &main,
        InvokeRequest {
            cmd: "refresh_folder".into(),
            callback: CallbackFn(0),
            error: CallbackFn(1),
            url: if cfg!(windows) {
                "http://tauri.localhost"
            } else {
                "tauri://localhost"
            }
            .parse()
            .unwrap(),
            body: tauri::ipc::InvokeBody::Json(json!({"project":"","revision":0,"force":true})),
            headers: Default::default(),
            invoke_key: INVOKE_KEY.into(),
        },
    )
    .unwrap()
    .deserialize::<Value>()
    .unwrap();
    assert_eq!(view["docs"].as_array().unwrap().len(), 2);
    let project = &view["project"];
    for id in ["n", "../other", "https://example.com", ""] {
        assert!(invoke(&main, "open_article", json!({"id":id,"project":project})).is_err());
    }
    for _ in 0..2 {
        invoke(&main, "open_article", json!({"id":"d","project":project})).unwrap();
    }
    let readers: Vec<_> = app
        .webview_windows()
        .into_iter()
        .filter(|(k, _)| k.starts_with("reader-"))
        .collect();
    assert_eq!(readers.len(), 2);
    let reader = &readers[0].1;
    assert!(invoke(reader, "choose_folder", json!({})).is_err());
    assert!(invoke(
        reader,
        "refresh_folder",
        json!({"project":project,"revision":0,"force":true})
    )
    .is_err());
    assert!(invoke(&main, "read_article", json!({"revision":0})).is_err());
    invoke(reader, "read_article", json!({"revision":0})).unwrap();
    assert!(invoke(
        &main,
        "open_article",
        json!({"id":"d","project":project,"node":true})
    )
    .is_err());
    invoke(
        &main,
        "open_article",
        json!({"id":"n","project":project,"node":true}),
    )
    .unwrap();
    let node_reader = app
        .webview_windows()
        .into_iter()
        .find(|(key, _)| key.starts_with("reader-") && !readers.iter().any(|(k, _)| k == key))
        .unwrap()
        .1;
    invoke(&node_reader, "read_article", json!({"revision":0})).unwrap();
    state.select(root.into()).unwrap();
    assert!(invoke(&node_reader, "read_article", json!({"revision":0})).is_err());
    assert!(invoke(reader, "read_article", json!({"revision":0})).is_err());
    assert!(invoke(&main, "open_article", json!({"id":"d","project":project})).is_err());
}

#[test]
fn codex_ipc_rejects_wrong_project_before_launch() {
    let (_app, main) = fixture();
    for command in ["codex_status", "codex_connect", "codex_send", "codex_focus"] {
        let args = json!({"project":"closed","threadId":"other","question":"test",
            "references":[], "revision":0, "versions":{}, "receipt":"__CHANNEL__:1"});
        let error = invoke(&main, command, args).unwrap_err();
        assert!(error.as_str().unwrap().contains("폴더"));
    }
}
