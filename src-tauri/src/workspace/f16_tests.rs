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
            .manage(data.clone())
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
                notes::edit_article_note,
                deletion::preview_article_delete,
                deletion::delete_article_note,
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

    fn deletion(&self, w: &WebviewWindow, root: &str, part: &Value) -> (Value, Value) {
        let id = part.get("id").unwrap_or(&part["doc"]["id"]);
        let mut args = json!({"project":self.project,"rootId":root,"id":id,
                              "version":part["contentVersion"]});
        let preview = invoke(w, "preview_article_delete", args.clone()).unwrap();
        assert_eq!(&preview["id"], id);
        assert!(preview["token"].as_str().is_some_and(|token| !token.is_empty()));
        args["token"] = preview["token"].clone();
        args["action"] = json!("delete");
        (args, preview)
    }

    fn restore_deletion(&self, change: &Value) {
        struct Surface;
        impl control::Ui for Surface {
            fn call(&self, _: &str, _: &Value, _: Option<&str>) -> Result<Value, String> {
                Ok(json!({"windows":["main"]}))
            }
        }
        let service = control::Service::new(Uuid::new_v4(), self.data.clone(), json!({}));
        let send = |cmd: &str, args: Value| {
            service.handle(&self.app.state::<Workspace>(), &Surface,
                json!({"v":2,"sessionId":service.id.to_string(),"project":self.project,
                       "requestId":Uuid::new_v4().to_string(),"command":cmd,"args":args,"ifRevision":0}))
        };
        assert_eq!(send("app.state", json!({}))["revision"], 0);
        let restored = send("change.restore", json!({"changeId":change}));
        assert_eq!(restored["exitCode"], 0, "{restored}");
    }

    fn edit_note(
        &self,
        w: &WebviewWindow,
        root: &str,
        id: &str,
        version: &Value,
        name: &str,
        create: bool,
    ) -> Result<Value, Value> {
        invoke(
            w,
            "edit_article_note",
            json!({"project":self.project,"rootId":root,"id":id,"version":version,
                   "name":name,"create":create}),
        )
    }
}

#[test]
fn reader_delete_replay_and_replaced_target_are_safe() {
    let f = Fixture::new();
    let w = f.open(&f.main, "d", "");
    let other = f.open(&f.main, "d", "");
    let initial = f.detail(&w);
    let host = fs::read(f.root.join("d.md")).unwrap();
    let saved = f.edit_note(&w, "d", "d", &initial["rootVersion"], "기록", true).unwrap();
    let tab = &saved["detail"]["extras"][1];
    let path = f.root.join(tab["file"].as_str().unwrap());
    let bytes = fs::read(&path).unwrap();
    f.detail(&other);
    let (before, info) = f.deletion(&w, "d", tab);
    assert_eq!(info["file"], tab["file"]);
    assert_eq!(info["title"], "기록");
    assert_eq!(info["kind"], "note");
    assert_eq!(info["owners"], json!([{"id":"d","name":"출력 상한"}]));
    assert_eq!(info["verify"], false);
    assert_eq!(info["canDelete"], true);
    assert_eq!(fs::read(&path).unwrap(), bytes);
    assert!(invoke(&other, "delete_article_note", before.clone()).is_err());
    let replace = f.root.join("moved.md");
    fs::rename(&path, &replace).unwrap();
    assert!(invoke(&w, "delete_article_note", before).is_err());
    assert_eq!(fs::read(&replace).unwrap(), bytes);
    fs::rename(&replace, &path).unwrap();
    // Replacing the file with a byte-identical copy is still a new target.
    // Keep the original outside the catalog so its ID does not conflict.
    let (swapped, _) = f.deletion(&w, "d", tab);
    fs::rename(&path, f.data.join("previous.md")).unwrap();
    fs::write(&path, &bytes).unwrap();
    assert!(invoke(&w, "delete_article_note", swapped).is_err());
    assert_eq!(fs::read(&path).unwrap(), bytes);
    // A failed physical removal must roll back its deletion marker too.
    let (locked, _) = f.deletion(&w, "d", tab);
    let original = fs::metadata(&path).unwrap().permissions();
    let mut protected = original.clone();
    protected.set_readonly(true);
    fs::set_permissions(&path, protected).unwrap();
    let failed = invoke(&w, "delete_article_note", locked);
    fs::set_permissions(&path, original).unwrap();
    assert!(failed.is_err());
    assert_eq!(fs::read(&path).unwrap(), bytes);
    let markers = f.root.join(".gamerules/deleted-notes");
    if markers.exists() {
        assert!(fs::read_dir(markers).unwrap().next().is_none());
    }
    let (request, _) = f.deletion(&w, "d", tab);
    let substitute = |key: &str, value: Value| {
        let mut changed = request.clone();
        changed[key] = value;
        assert!(invoke(&w, "delete_article_note", changed).is_err(), "{key}");
    };
    substitute("id", json!("s"));
    substitute("version", json!("다른 버전"));
    substitute("rootId", json!("t"));
    substitute("action", json!("unlink"));
    let deleted = invoke(&w, "delete_article_note", request.clone()).unwrap();
    assert_eq!(deleted["id"], tab["id"]);
    assert_eq!(deleted["closed"], false);
    assert_eq!(deleted["detail"]["doc"]["notes"], json!(["s"]));
    assert!(Uuid::parse_str(deleted["changeId"].as_str().unwrap()).is_ok());
    assert!(!path.exists());
    assert_eq!(fs::read(f.root.join("d.md")).unwrap(), host);
    // The same physical path and contents can be restored before a lost
    // reply is retried. Only the receipt can be replayed, never the delete.
    fs::write(&path, &bytes).unwrap();
    let replay = invoke(&w, "delete_article_note", request.clone()).unwrap();
    assert_eq!(replay["changeId"], deleted["changeId"]);
    substitute("id", json!("s"));
    substitute("action", json!("unlink"));
    assert_eq!(fs::read(&path).unwrap(), bytes);
    assert_eq!(fs::read_to_string(f.root.join("설명/s.md")).unwrap(), format!("{HEADER}{TEXT}"));
}

#[test]
fn reader_delete_preserves_inline_owner_and_removes_explicit_link() {
    let f = Fixture::new();
    let path = f.root.join("d.md");
    let raw = fs::read_to_string(&path).unwrap()
        .replace("추가문서: [s]", "추가문서: [s] # 보존").replace('\n', "\r\n");
    fs::write(&path, format!("\u{feff}{raw}")).unwrap();
    let w = f.open(&f.main, "d", "");
    let detail = f.detail(&w);
    let (request, info) = f.deletion(&w, "d", &detail["extras"][0]);
    assert_eq!(info["verify"], false);
    assert_eq!(info["canUnlink"], false);
    assert_eq!(info["canDelete"], true);
    let removed = invoke(&w, "delete_article_note", request).unwrap();
    assert_eq!(removed["closed"], false);
    assert_eq!(removed["detail"]["doc"]["notes"], json!([]));
    assert_eq!(removed["detail"]["body"], detail["body"]);
    assert!(!f.root.join("설명/s.md").exists());
    let updated = fs::read_to_string(&path).unwrap();
    assert_eq!(updated, format!("\u{feff}{raw}"));
    assert!(updated.ends_with("[강화](설명/s.md#표)"));
    let report = f.root.join(".gamerules/verification.json");
    assert!(!report.exists());
    let legacy = f.root.join("previous.md");
    fs::write(&legacy, "---\nID: earlier\n종류: 세부문서\n이름: 이전\n기본대상: d\n---\n다른 글").unwrap();
    let (remove_inline, preview) = f.deletion(&w, "d", &removed["detail"]);
    assert_eq!(preview["kind"], "inline");
    assert_eq!(preview["verify"], false);
    assert_eq!(preview["canUnlink"], false);
    let cleared = invoke(&w, "delete_article_note", remove_inline).unwrap();
    assert_eq!(cleared["closed"], false);
    assert_eq!(cleared["detail"]["body"], "");
    assert_eq!(cleared["detail"]["doc"]["text"], detail["doc"]["text"]);
    assert!(cleared["detail"]["doc"].get("legacyNoteId").is_none());
    assert_eq!(cleared["detail"]["extras"][0]["id"], "earlier");
    assert_eq!(cleared["detail"]["extras"][0]["body"], "다른 글");
    assert_eq!(fs::read_to_string(&path).unwrap(), updated.split_once("[강화]").unwrap().0);
    assert!(!report.exists());
    assert!(invoke(&w, "preview_article_delete", json!({"project":f.project,"rootId":"d",
        "id":"d","version":cleared["detail"]["rootVersion"]})).is_err());
    let reopened = f.detail(&f.open(&f.main, "d", ""));
    assert_eq!(reopened["body"], "");
    assert!(reopened["doc"].get("legacyNoteId").is_none());
    assert_eq!(reopened["doc"]["notes"], json!(["earlier"]));
    assert_eq!(fs::read_to_string(legacy).unwrap(),
        "---\nID: earlier\n종류: 세부문서\n이름: 이전\n기본대상: d\n---\n다른 글");
    f.restore_deletion(&cleared["changeId"]);
    assert_eq!(fs::read_to_string(path).unwrap(), updated);
}

#[test]
fn reader_delete_guards_children_links_drafts_and_standalone() {
    let f = Fixture::new();
    let host = f.open(&f.main, "s", "");
    let first = f.detail(&host);
    let added = f.edit_note(&host, "s", "s", &first["rootVersion"], "하위", true).unwrap();
    let id = added["id"].as_str().unwrap();
    let child = f.open(&f.main, id, "");
    let detail = f.detail(&child);
    let path = f.root.join(detail["doc"]["file"].as_str().unwrap());
    let before = fs::read(&path).unwrap();
    let other = f.open(&f.main, "d", "");
    f.detail(&other);
    let (request, _) = f.deletion(&host, "s", &added["detail"]);
    invoke(&other, "set_article_editing", json!({"editing":true})).unwrap();
    assert!(invoke(&host, "delete_article_note", request).is_err());
    invoke(&other, "set_article_editing", json!({"editing":false})).unwrap();
    assert!(f.root.join("설명/s.md").exists());
    // The child has its own reader and no writable tab for s. Its pending
    // edit cannot block a different document or be dismissed by deletion.
    invoke(&child, "set_article_editing", json!({"editing":true})).unwrap();
    let (request, _) = f.deletion(&host, "s", &added["detail"]);
    let removed = invoke(&host, "delete_article_note", request.clone()).unwrap();
    assert_eq!(removed["closed"], true);
    assert!(removed["detail"].is_null());
    assert!(!f.root.join("설명/s.md").exists());
    let replay = invoke(&host, "delete_article_note", request).unwrap();
    assert_eq!(replay["changeId"], removed["changeId"]);
    assert_eq!(replay["closed"], true);
    assert!(!f.root.join("설명/s.md").exists());
    assert_eq!(fs::read(&path).unwrap(), before);
    assert_eq!(f.detail(&child)["doc"]["id"], id);
    assert!(f.app.state::<Workspace>().draft_owner(Some(child.label())).is_some());
    invoke(&child, "set_article_editing", json!({"editing":false})).unwrap();
    assert_eq!(f.detail(&other)["extras"][0]["error"], "삭제됨");
    assert!(Catalog::read(&f.root.canonicalize().unwrap()).unwrap().warnings.is_empty());
    let (delete_child, _) = f.deletion(&child, id, &detail);
    let second = invoke(&child, "delete_article_note", delete_child).unwrap();
    assert!(!path.exists());
    let reopened = Catalog::read(&f.root.canonicalize().unwrap()).unwrap();
    assert!(!reopened.incomplete_scan, "{:?}", reopened.warnings);
    assert!(reopened.warnings.is_empty());
    f.restore_deletion(&second["changeId"]);
    assert_eq!(fs::read(&path).unwrap(), before);
    assert!(Catalog::read(&f.root.canonicalize().unwrap()).unwrap().warnings.is_empty());
    f.restore_deletion(&removed["changeId"]);
    assert_eq!(f.detail(&f.open(&f.main, "s", ""))["extras"][0]["id"], id);
    assert_eq!(fs::read(&path).unwrap(), before);
}

#[test]
fn reader_delete_shared_keeps_deleted_aliases_and_restore() {
    let f = Fixture::new();
    let path = f.root.join("설명/s.md");
    let raw = format!("{}{TEXT}", HEADER.replace("# 보존", "추가대상: t\r\n탭순서: 0"));
    fs::write(&path, &raw).unwrap();
    let w = f.open(&f.main, "d", "");
    let detail = f.detail(&w);
    let tab = &detail["extras"][0];
    let (stale, info) = f.deletion(&w, "d", tab);
    assert_eq!(info["owners"].as_array().unwrap().len(), 2);
    assert_eq!(info["canDelete"], true);
    assert_eq!(info["canUnlink"], false);
    let another = f.root.join("external.md");
    fs::write(&another, "---\nID: external\n종류: 노드\n이름: 외부\n추가문서: [s]\n---\n").unwrap();
    assert!(invoke(&w, "delete_article_note", stale).is_err());
    assert_eq!(fs::read_to_string(&path).unwrap(), raw);
    let (request, updated) = f.deletion(&w, "d", tab);
    assert_eq!(updated["owners"].as_array().unwrap().len(), 3);
    let answer = invoke(&w, "delete_article_note", request).unwrap();
    assert_eq!(answer["detail"]["extras"], json!([]));
    assert!(!path.exists());
    let other = f.open(&f.main, "t", "");
    let shown = f.detail(&other);
    let missing = &shown["extras"][0];
    assert_eq!(missing["id"], "s");
    assert_eq!(missing["title"], "강화율");
    assert_eq!(missing["error"], "삭제됨");
    assert!(shown["documents"].as_array().unwrap().iter().any(|d|
        d["id"] == "s" && d["name"] == "강화율" && d["file"] == "설명/s.md" && d["error"] == "삭제됨"));
    assert_eq!(f.detail(&f.open(&f.main, "d", ""))["extras"], json!([]));
    let catalog = Catalog::read(&f.root.canonicalize().unwrap()).unwrap();
    assert!(catalog.warnings.is_empty());
    assert_eq!(catalog.find("external").unwrap().notes, ["s"]);
    assert!(catalog.find("s").is_none());
    fs::write(&path, "---\n종류: 세부문서\nID: s\n").unwrap();
    let namesake = f.root.join("new.md");
    fs::write(&namesake, "---\n종류: 세부문서\n이름: 강화율\nID: namesake\n---\n새 자료").unwrap();
    let incomplete = f.detail(&other);
    assert!(incomplete["documents"].as_array().unwrap().iter().all(|d| d["error"] != "삭제됨"));
    assert!(incomplete["documents"].as_array().unwrap().iter().any(|d|
        d["id"] == "s" && d["name"] == "강화율" && d["file"] == "설명/s.md" && d["error"] == "확인 불가"));
    assert!(incomplete["extras"].as_array().unwrap().is_empty());
    fs::remove_file(namesake).unwrap();
    fs::write(&path, &raw).unwrap();
    assert_eq!(f.detail(&w)["extras"][0]["body"], tab["body"]);
    assert_eq!(f.detail(&other)["extras"][0]["body"], tab["body"]);
    fs::remove_file(&path).unwrap();
    assert_eq!(f.detail(&other)["extras"][0]["error"], "삭제됨");
    let definition = f.root.join("d.md");
    let original = fs::read_to_string(&definition).unwrap();
    fs::write(&definition, original.replace("추가문서: [s]\n", "")).unwrap();
    f.detail(&w);

    // The existing control history restores the exact file and its links.
    struct Surface;
    impl control::Ui for Surface {
        fn call(&self, _: &str, _: &Value, _: Option<&str>) -> Result<Value, String> {
            Ok(json!({"windows":["main"]}))
        }
    }
    let service = control::Service::new(Uuid::new_v4(), f.data.clone(), json!({}));
    let send = |cmd: &str, args: Value, revision: u64| service.handle(
        &f.app.state::<Workspace>(), &Surface,
        json!({"v":2,"sessionId":service.id.to_string(),"project":f.project,
               "requestId":Uuid::new_v4().to_string(),"command":cmd,"args":args,"ifRevision":revision}),
    );
    let state = send("app.state", json!({}), 0);
    let revision = state["revision"].as_u64().unwrap();
    let read = send("document.read", json!({"documentId":"t","includeLinked":true}), revision);
    assert_eq!(read["result"]["documents"].as_array().unwrap().len(), 1);
    let create = |path: &str| send("change.stage", json!({"operations":[{
        "op":"create","id":Uuid::new_v4().to_string(),"path":path,
        "fields":{"종류":"노드","이름":"신규","추가문서":["s"]}
    }]}), revision);
    assert_eq!(create("새 연결.md")["error"]["code"], "BROKEN_REFERENCE");
    let marker = format!(".gamerules/deleted-notes/{}.json", crate::catalog::digest("s"));
    assert_eq!(create(&marker)["error"]["code"], "INVALID_REQUEST");
    // Only an existing physical YAML reference can survive a subsequent
    // update. Neither the reverse edge on t nor the removed one on d counts.
    let stage = |owner: &str| {
        let target = send("data.get", json!({"id":owner}), revision);
        send("change.stage", json!({"operations":[{
            "op":"update","id":owner,"documentVersion":target["result"]["documentVersion"],
            "set":{"추가문서":["s"]}
        }]}), revision)
    };
    assert_eq!(stage("external")["exitCode"], 0);
    for owner in ["t", "d"] {
        let response = stage(owner);
        assert_eq!(response["error"]["code"], "BROKEN_REFERENCE", "{owner} · {response}");
    }
    let restore = send("change.restore", json!({"changeId":answer["changeId"]}), revision);
    assert_eq!(restore["exitCode"], 0, "{restore}");
    assert_eq!(fs::read_to_string(path).unwrap(), raw);
    fs::write(definition, original).unwrap();
    assert_eq!(f.detail(&w)["extras"][0]["id"], "s");
}

#[test]
fn reader_equal_notes_are_independent_and_new_tabs_append() {
    let f = Fixture::new();
    let owner = f.root.join("d.md");
    let original = fs::read_to_string(&owner).unwrap();
    for (id, link) in [
        ("a", "기본대상: d"),
        ("b", "기본대상: d\n탭순서: 3"),
        ("z", "추가대상: d\n탭순서: 0"),
    ] {
        fs::write(
            f.root.join(format!("{id}.md")),
            format!("---\nID: {id}\n종류: 세부문서\n이름: 같은 이름\n{link}\n---\n본문 {id}"),
        )
        .unwrap();
    }
    // The explicit list and an inverse link refer to the same physical note.
    fs::write(f.root.join("설명/s.md"), format!("{}{TEXT}",
        HEADER.replace("# 보존", "추가대상: d\r\n탭순서: 2"))).unwrap();
    let w = f.open(&f.main, "d", "");
    let other = f.open(&f.main, "d", "");
    let first = f.detail(&w);
    let older = f.detail(&other);
    assert!(first.get("primaryNote").is_none());
    assert!(first["doc"].get("primaryNoteId").is_none());
    assert!(first["doc"].get("legacyNoteId").is_none());
    assert_eq!(first["body"], "[강화](설명/s.md#표)");
    assert_eq!(first["doc"]["notes"], json!(["a", "z", "s", "b"]));
    assert_eq!(first["extras"].as_array().unwrap().len(), 4);
    assert_eq!(first["extras"][0]["file"], "a.md");
    assert_eq!(first["extras"][0]["title"], "같은 이름");
    assert_eq!(first["extras"][0]["runs"][0]["text"], "본문 a");
    assert_eq!(first["extras"][3]["body"], "본문 b");
    assert_eq!(fs::read_to_string(&owner).unwrap(), original);
    // Selection is requested by the visible file ID, including attached tabs.
    // The native binding must reject unrelated files before consulting JS.
    struct Selection<'a>(&'a str);
    impl control::Ui for Selection<'_> {
        fn call(&self, cmd: &str, args: &Value, _: Option<&str>) -> Result<Value, String> {
            match cmd {
                "state" => Ok(json!({"windows":[self.0]})),
                "sync" => Ok(json!({})),
                "selection" => Ok(json!({"documentId":args["documentId"],"content":"본문"})),
                _ => Err("UNSUPPORTED_COMMAND".into()),
            }
        }
    }
    let service = control::Service::new(Uuid::new_v4(), f.data.clone(), json!({}));
    let selection = |id: &str| {
        service.handle(
            &f.app.state::<Workspace>(),
            &Selection(w.label()),
            json!({"v":2,"sessionId":service.id.to_string(),"project":f.project,"windowId":w.label(),
                "requestId":Uuid::new_v4().to_string(),"command":"document.read",
                "args":{"range":"selection","documentId":id}}),
        )
    };
    assert_eq!(selection("a")["result"]["documents"][0]["documentId"], "a");
    assert_eq!(selection("t")["error"]["code"], "TARGET_CHANGED");
    let save = |window, part: &Value| invoke(
        window, "save_article_body",
        json!({"project":f.project,"id":part["id"],"version":part["contentVersion"],"body":"변경 a"}),
    );
    let applied = save(&w, &first["extras"][0]).unwrap();
    assert_eq!(applied["id"], "a");
    assert!(applied.get("migratedId").is_none());
    assert!(save(&other, &older["extras"][0]).is_err());
    let renamed = f.edit_note(&w, "d", "b", &first["extras"][3]["contentVersion"], "이름 b", false).unwrap();
    assert_eq!(renamed["detail"]["extras"][3]["title"], "이름 b");
    assert_eq!(renamed["detail"]["extras"][0]["body"], "변경 a");
    let travel = invoke(&w, "travel_article_body",
        json!({"project":f.project,"ticket":applied["ticket"],"redo":false})).unwrap();
    assert_eq!(travel["id"], "a");
    assert_eq!(travel["detail"]["extras"][0], first["extras"][0]);
    let added = f.edit_note(&w, "d", "d", &first["rootVersion"], "새 문서", true).unwrap();
    let note = &added["detail"]["extras"][4];
    assert_eq!(note["id"], added["id"]);
    let bytes = fs::read_to_string(f.root.join(note["file"].as_str().unwrap())).unwrap();
    assert!(bytes.contains("추가대상: \"d\"\n탭순서: 4"));
    assert!(!bytes.contains("기본대상"));
    assert_eq!(fs::read_to_string(&owner).unwrap(), original);
    assert!(Catalog::read(&f.root.canonicalize().unwrap()).unwrap().warnings.is_empty());
}

#[test]
fn reader_empty_owner_never_accepts_body_or_rename() {
    let f = Fixture::new();
    let owner = f.root.join("d.md");
    let original = fs::read_to_string(&owner).unwrap();
    let header = original.split_once("[강화]").unwrap().0.replace("추가문서: [s]\n", "");
    fs::write(&owner, format!("{header} \n")).unwrap();
    let w = f.open(&f.main, "d", "");
    let first = f.detail(&w);
    assert_eq!(first["extras"], json!([]));
    let reject_owner = |detail: &Value| {
        assert!(f.edit_note(&w, "d", "d", &detail["rootVersion"], "덮어쓰기", false).is_err());
        assert!(invoke(&w, "save_article_body", json!({
            "project":f.project,"id":"d","version":detail["rootVersion"],"body":"덮어쓰기"
        })).is_err());
    };
    reject_owner(&first);
    let added = f.edit_note(&w, "d", "d", &first["rootVersion"], "새 문서", true).unwrap();
    let detail = &added["detail"];
    assert_eq!(detail["doc"]["notes"], json!([added["id"]]));
    assert!(detail["doc"].get("legacyNoteId").is_none());
    reject_owner(detail);
    assert_eq!(fs::read_to_string(&owner).unwrap(), format!("{header} \n"));
    assert_eq!(f.detail(&w)["extras"][0]["body"], "");
}

#[test]
fn reader_note_add_and_rename() {
    let f = Fixture::new();
    let w = f.open(&f.main, "d", "");
    let other = f.open(&f.main, "d", "");
    let original = f.detail(&w);
    let before = fs::read_to_string(f.root.join("d.md")).unwrap();
    let report = f.root.join(".gamerules/verification.json");
    fs::create_dir_all(report.parent().unwrap()).unwrap();
    let checked = json!({"v":1,"state":"complete","runId":Uuid::new_v4().to_string(),
        "sources":{"d":crate::catalog::digest(before.split("---\n").nth(1).unwrap().trim_end()),
                   "t":crate::catalog::digest("ID: t\n종류: 노드\n이름: 터빈")},
        "checks":{"d":{"status":"verified"}},"issues":[]})
    .to_string();
    fs::write(&report, &checked).unwrap();
    assert_eq!(f.detail(&other)["report"]["state"], "complete");
    let added = f
        .edit_note(&w, "d", "d", &original["rootVersion"], "추가 설명", true)
        .unwrap();
    let id = added["id"].as_str().unwrap();
    assert_eq!(Uuid::parse_str(id).unwrap().get_version_num(), 4);
    let detail = &added["detail"];
    assert_eq!(detail["doc"]["notes"], json!(["s", id]));
    assert_eq!(detail["doc"]["id"], "d");
    assert_eq!(detail["doc"]["text"], original["doc"]["text"]);
    assert_eq!(detail["body"], original["body"]);
    assert_eq!(detail["report"]["state"], "complete");
    assert_eq!(fs::read_to_string(&report).unwrap(), checked);
    let tab = &detail["extras"][1];
    assert_eq!(tab["kind"], "note");
    assert_eq!(tab["title"], "추가 설명");
    assert_eq!(tab["body"], "");
    let path = f.root.join(tab["file"].as_str().unwrap());
    assert_eq!(path.extension().unwrap(), "md");
    let after = fs::read_to_string(f.root.join("d.md")).unwrap();
    assert_eq!(after, before);
    let child = fs::read_to_string(&path).unwrap();
    assert!(child.contains("추가대상: \"d\""));
    assert!(child.contains("탭순서: 1"));
    let second = f
        .edit_note(
            &other,
            "d",
            "d",
            &original["rootVersion"],
            "추가 설명",
            true,
        )
        .unwrap();
    assert_ne!(second["id"], id);
    assert_eq!(
        second["detail"]["doc"]["notes"],
        json!(["s", id, second["id"]])
    );
    let saved = invoke(
        &w,
        "save_article_body",
        json!({"project":f.project,"id":id,
        "version":tab["contentVersion"],"body":"# 새 본문\n"}),
    )
    .unwrap();
    let renamed = f
        .edit_note(&w, "d", id, &saved["contentVersion"], "두 번째 이름", false)
        .unwrap();
    assert_eq!(renamed["id"], id);
    let current = &renamed["detail"]["extras"][1];
    assert_eq!(current["file"], tab["file"]);
    assert_eq!(current["title"], "두 번째 이름");
    assert_eq!(current["body"], "# 새 본문\n");
    assert_eq!(fs::read_to_string(f.root.join("d.md")).unwrap(), after);
    assert_eq!(f.detail(&other)["extras"][1], *current);
    assert_eq!(f.detail(&f.open(&w, id, ""))["doc"]["name"], "두 번째 이름");
    assert!(path.is_file());
}

#[test]
fn reader_note_standalone_and_guards() {
    let f = Fixture::new();
    let w = f.open(&f.main, "s", "");
    let host = f.open(&f.main, "d", "");
    let doc = f.detail(&w);
    let version = &doc["contentVersion"];
    let parent = f.detail(&host);
    let original = fs::read_to_string(f.root.join("d.md")).unwrap();
    let other = f.open(&f.main, "t", "");
    let too_early = f.open(&f.main, "d", "");
    // An embedded or guessed note is not a tab shown to this window.
    assert!(f
        .edit_note(&other, "t", "s", version, "다른 문서", false)
        .is_err());
    assert!(f
        .edit_note(&too_early, "d", "s", version, "다른 탭", false)
        .is_err());
    assert!(f
        .edit_note(&f.main, "s", "s", version, "위조", true)
        .is_err());
    assert!(f
        .edit_note(&w, "d", "s", version, "다른 창", false)
        .is_err());
    assert!(f
        .edit_note(&w, "s", "d", &parent["contentVersion"], "다른 대상", true)
        .is_err());
    for name in [
        " ",
        "\n---\n종류: 노드",
        "새\0이름",
        "새\u{2028}이름",
        &"문".repeat(121),
    ] {
        assert!(f.edit_note(&w, "s", "s", version, name, false).is_err());
        assert!(f.edit_note(&w, "s", "s", version, name, true).is_err());
    }
    let created = f
        .edit_note(&w, "s", "s", version, "../형제: #표", true)
        .unwrap();
    assert_eq!(created["detail"]["doc"]["id"], "s");
    let new = f.detail(&f.open(&w, created["id"].as_str().unwrap(), ""));
    assert_eq!(new["doc"]["name"], "../형제: #표");
    assert_eq!(new["doc"]["kind"], "note");
    assert!(new["doc"]["notes"].as_array().unwrap().is_empty());
    assert_eq!(new["related"][0]["id"], "s");
    assert_eq!(created["detail"]["extras"][0]["id"], created["id"]);
    assert_eq!(new["documents"].as_array().unwrap().len(), 4);
    assert_eq!(
        Path::new(new["doc"]["file"].as_str().unwrap())
            .parent()
            .unwrap(),
        Path::new("설명")
    );
    assert_eq!(
        fs::read_to_string(f.root.join("설명/s.md")).unwrap(),
        format!("{HEADER}{TEXT}")
    );
    let updated = f
        .edit_note(&w, "s", "s", version, "고급 강화", false)
        .unwrap();
    assert_eq!(updated["detail"]["doc"]["name"], "고급 강화");
    assert_eq!(updated["detail"]["doc"]["file"], doc["doc"]["file"]);
    assert_eq!(f.detail(&host)["extras"][0]["title"], "고급 강화");
    assert_eq!(fs::read_to_string(f.root.join("d.md")).unwrap(), original);
    let version = &updated["detail"]["contentVersion"];
    f.app.state::<Workspace>().select(f.root.clone()).unwrap();
    assert!(f.edit_note(&w, "s", "s", version, "닫힘", true).is_err());
    assert!(f.edit_note(&w, "s", "s", version, "닫힘", false).is_err());
}

#[test]
fn reader_note_detaches_first_tab_without_renaming_its_owner() {
    let f = Fixture::new();
    let w = f.open(&f.main, "d", "");
    let host = f.root.join("d.md");
    let raw = fs::read_to_string(&host).unwrap().replace("\n", "\r\n");
    let header = raw.split_once("[강화]").unwrap().0;
    let original = format!("\u{feff}{raw}\r\n혼합\n# 끝");
    fs::write(&host, &original).unwrap();
    let first = f.detail(&w);
    let renamed = f
        .edit_note(&w, "d", "d", &first["contentVersion"], "문서 이름", false)
        .unwrap();
    let detail = &renamed["detail"];
    assert_eq!(detail["doc"]["name"], "출력 상한");
    assert_eq!(detail["doc"]["text"], first["doc"]["text"]);
    assert_eq!(detail["body"], "");
    assert_eq!(detail["extras"][1], first["extras"][0]);
    let migrated = &detail["extras"][0];
    assert_eq!(migrated["body"], first["body"]);
    assert_eq!(migrated["title"], "문서 이름");
    assert_eq!(migrated["id"], renamed["id"]);
    assert_eq!(detail["doc"]["legacyNoteId"], renamed["id"]);
    let id = renamed["id"].as_str().unwrap();
    assert_ne!(id, "d");
    let path = f.root.join(migrated["file"].as_str().unwrap());
    let note = fs::read_to_string(&path).unwrap();
    assert!(note.contains("추가대상: \"d\"\r\n탭순서: 0"));
    assert!(note.contains("이전본문: true"));
    assert!(!note.contains("기본대상"));
    assert!(note.ends_with("[강화](설명/s.md#표)\r\n혼합\n# 끝"));
    let remaining = fs::read_to_string(&host).unwrap();
    assert_eq!(remaining, format!("\u{feff}{header}"));
    assert!(f
        .edit_note(&w, "d", "d", &first["contentVersion"], "낡은 수정", false)
        .is_err());
    let again = f
        .edit_note(&w, "d", id, &migrated["contentVersion"], "다음 설명", false)
        .unwrap();
    assert_eq!(again["detail"]["extras"][0]["id"], id);
    assert_eq!(again["detail"]["extras"][0]["title"], "다음 설명");
    assert_eq!(fs::read_to_string(&host).unwrap(), remaining);
    assert_eq!(f.detail(&f.open(&w, id, ""))["doc"]["name"], "다음 설명");
    let node = f.open(&f.main, "t", "");
    let t = f.detail(&node);
    let named = f
        .edit_note(&node, "t", "t", &t["contentVersion"], "노드 설명", false)
        .unwrap();
    assert_eq!(named["detail"]["extras"][0]["title"], "노드 설명");
    assert_eq!(named["detail"]["doc"]["name"], "터빈");
}

#[test]
fn reader_note_local_rename_preserves_body_undo_and_redo() {
    let f = Fixture::new();
    let w = f.open(&f.main, "d", "");
    // A body edit may add the missing newline after the closing delimiter.
    fs::write(f.root.join("설명/s.md"), HEADER.trim_end()).unwrap();
    for id in ["d", "s"] {
        let before = f.detail(&w);
        if id == "d" {
            // Names and file stems are wiki link targets. Account for files
            // added after the reader loaded, even outside the owner's folder.
            fs::write(
                f.root.join("설명/출력 상한 설명 2.MD"),
                "---\nID: references\n종류: 세부문서\n이름: 출력 상한 설명\n---\n[[출력 상한]]",
            )
            .unwrap();
        }
        let part = if id == "d" {
            &before
        } else {
            &before["extras"][1]
        };
        let save = |id: &str, version: &Value, body: &str| {
            invoke(
                &w,
                "save_article_body",
                json!({"project":f.project,"id":id,"version":version,"body":body}),
            )
            .unwrap()
        };
        let first = save(id, &part["contentVersion"], "첫 편집 🌿\n");
        assert_eq!(first["id"], id);
        let index = usize::from(id == "s");
        let physical = if id == "d" {
            assert_eq!(first["detail"]["extras"][0]["title"], "출력 상한 설명 3");
            let documents = first["detail"]["documents"].as_array().unwrap();
            assert_eq!(documents.iter().filter(|doc| doc["name"] == "출력 상한").count(), 1);
            first["migratedId"].as_str().unwrap()
        } else {
            assert!(first.get("migratedId").is_none());
            id
        };
        assert_eq!(first["detail"]["extras"][index]["id"], physical);
        assert_eq!(first["detail"]["extras"][index]["contentVersion"], first["contentVersion"]);
        let second = save(physical, &first["contentVersion"], "둘째 편집 🌿\n");
        let travel = |edit: &Value, redo: bool| {
            invoke(
                &w,
                "travel_article_body",
                json!({"project":f.project,"ticket":edit["ticket"],"redo":redo}),
            )
            .unwrap()
        };
        f.edit_note(
            &w,
            "d",
            physical,
            &second["contentVersion"],
            "창에서 바꾼 긴 이름",
            false,
        )
        .unwrap();
        let previous = travel(&second, false);
        // While the latest edit is undone, a second F2 must rebind both sides.
        f.edit_note(&w, "d", physical, &previous["contentVersion"], "짧게", false)
            .unwrap();
        let check = |result: Value, body: &Value| {
            let detail = &result["detail"];
            assert_eq!(result["id"], physical);
            assert_eq!(detail["doc"]["name"], "출력 상한");
            assert_eq!(detail["extras"][index]["title"], "짧게");
            assert_eq!(&detail["extras"][index]["body"], body);
        };
        check(travel(&first, false), &part["body"]);
        if id == "s" {
            assert_eq!(
                fs::read_to_string(f.root.join("설명/s.md")).unwrap(),
                HEADER.trim_end().replace("강화율", "\"짧게\"")
            );
        }
        check(travel(&first, true), &json!("첫 편집 🌿\n"));
        check(travel(&second, true), &json!("둘째 편집 🌿\n"));
    }
    // A full path stem can also collide after shortening a long owner name.
    let name = format!("설명/{}", "증".repeat(117));
    fs::write(f.root.join("t.md"), format!("---\nID: t\n종류: 노드\n이름: {name}\n---\n글")).unwrap();
    fs::write(
        f.root.join(format!("설명/{} 설명.md", "증".repeat(114))),
        "---\nID: path-name\n종류: 세부문서\n이름: 다른 제목\n---\n참조",
    )
    .unwrap();
    let node = f.open(&f.main, "t", "");
    let first = f.detail(&node);
    let saved = invoke(&node, "save_article_body", json!({
        "project":f.project,"id":"t","version":first["contentVersion"],"body":"수정"
    })).unwrap();
    let title = saved["detail"]["extras"][0]["title"].as_str().unwrap();
    assert_eq!(title, format!("설명/{} 설명 2", "증".repeat(112)));
    assert_eq!(title.chars().count(), 120);
}

#[test]
fn reader_note_external_rename_keeps_history_guard() {
    let f = Fixture::new();
    let w = f.open(&f.main, "d", "");
    let other = f.open(&f.main, "s", "");
    let first = f.detail(&w);
    let version = &first["extras"][0]["contentVersion"];
    let edit = invoke(
        &w,
        "save_article_body",
        json!({"project":f.project,"id":"s",
        "version":version,"body":"현재 본문"}),
    )
    .unwrap();
    let undo = || {
        invoke(
            &w,
            "travel_article_body",
            json!({"project":f.project,
        "ticket":edit["ticket"],"redo":false}),
        )
    };
    let changed = f
        .edit_note(&other, "s", "s", &edit["contentVersion"], "다른 창", false)
        .unwrap();
    assert!(undo().is_err());
    // Locally renaming the newly read version must not revive a stale ticket.
    let next = f
        .edit_note(
            &w,
            "d",
            "s",
            &changed["detail"]["contentVersion"],
            "내 창",
            false,
        )
        .unwrap();
    assert!(undo().is_err());
    assert_eq!(next["detail"]["extras"][0]["body"], "현재 본문");
    assert_eq!(f.detail(&other)["doc"]["name"], "내 창");
}

#[test]
fn reader_note_failed_detach_restores_both_files() {
    let f = Fixture::new();
    // The UUID path sorts before the Korean path in the transaction. Make
    // replacing the second file fail after the new note was published.
    let host = f.root.join("출력 상한.md");
    fs::rename(f.root.join("d.md"), &host).unwrap();
    let original = fs::read(&host).unwrap();
    let w = f.open(&f.main, "d", "");
    let first = f.detail(&w);
    let writable = fs::metadata(&host).unwrap().permissions();
    let mut protected = writable.clone();
    protected.set_readonly(true);
    fs::set_permissions(&host, protected).unwrap();
    let rename = || f.edit_note(&w, "d", "d", &first["contentVersion"], "새 설명", false);
    let failed = rename();
    fs::set_permissions(&host, writable).unwrap();
    assert!(failed.is_err());
    assert_eq!(fs::read(&host).unwrap(), original);
    let scan = Catalog::read(&f.root.canonicalize().unwrap()).unwrap();
    assert_eq!(scan.docs.len(), 3);
    assert!(scan.warnings.is_empty());
    assert_eq!(
        rename().unwrap()["detail"]["extras"][0]["title"],
        "새 설명"
    );
}

#[test]
fn reader_note_preserves_yaml_and_rejects_stale_changes() {
    let f = Fixture::new();
    let path = f.root.join("설명/s.md");
    let original = format!("{HEADER}{TEXT}").replace("이름: 강화율", "이름:   \"강화 #1\"  # 한글");
    fs::write(&path, &original).unwrap();
    let w = f.open(&f.main, "d", "");
    let doc = f.detail(&w);
    let version = &doc["extras"][0]["contentVersion"];
    let name = "새: \"이름\" #1";
    let updated = f.edit_note(&w, "d", "s", version, name, false).unwrap();
    assert_eq!(updated["detail"]["extras"][0]["title"], name);
    let expected = original.replace("\"강화 #1\"", &json!(name).to_string());
    assert_eq!(fs::read_to_string(&path).unwrap(), expected);
    assert!(f
        .edit_note(&w, "d", "s", version, "이전 이름", false)
        .is_err());
    let version = &updated["detail"]["extras"][0]["contentVersion"];
    let root = f.root.join("d.md");
    let detached = fs::read_to_string(&root)
        .unwrap()
        .replace("추가문서: [s]\n", "");
    fs::write(&root, &detached).unwrap();
    assert!(f
        .edit_note(&w, "d", "s", version, "연결 없음", false)
        .is_err());
    assert!(f
        .edit_note(&w, "d", "d", &doc["contentVersion"], "이전 문서", true)
        .is_err());
    assert_eq!(fs::read_to_string(&root).unwrap(), detached);
    assert_eq!(fs::read_to_string(&path).unwrap(), expected);
    assert_eq!(
        Catalog::read(&f.root.canonicalize().unwrap())
            .unwrap()
            .docs
            .len(),
        3
    );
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
    assert_eq!(result["expectedVersion"], crate::catalog::digest(&fs::read_to_string(&path).unwrap()));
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
    // A main caption click with a tray is only a visibility change. It
    // must not ask the reader to leave edit mode, even on a missing source.
    assert_eq!(ws.close_step("main", true), CloseStep::Hide);
    assert_eq!(ws.draft_owner(None).as_deref(), Some(parent.label()));
    assert!(ws.flush_before_close.load(Ordering::Acquire));
    assert_eq!(ws.close_step(parent.label(), true), CloseStep::Edit(parent.label().into(), false));
    assert!(save(&f.project).is_err());
    assert_eq!(fs::read(f.root.join("d.md")).unwrap(), before);
    ws.current.lock().unwrap().as_mut().unwrap().unavailable = false;
    // A reloaded WebView shares the native HWND, but owns no old JS draft
    // or pending callback. Only that reader's interrupted close is cancelled.
    let stale = ws.begin_resolution(parent.label(), reader::Action::Reader).unwrap();
    invoke(&parent, "set_article_editing", json!({"editing": false, "reset": true})).unwrap();
    assert_eq!(stale.try_recv(), Ok(false));
    assert!(ws.guard_close(parent.label()).is_none());
    register(&parent, true).unwrap();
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
    // The tray Quit command has flushed main. A failed reader save must
    // restore the ordinary X behavior; a later Quit must check both readers.
    ws.flush_before_close.store(false, Ordering::Release);
    let CloseStep::Edit(label, true) = ws.close_step("main", true) else {
        panic!("tray Quit must protect a draft and release the locked main window");
    };
    let wait = ws.begin_resolution(&label, reader::Action::Main).unwrap();
    let owner = if label == parent.label() { &parent } else { &nested };
    finish(owner, "main", false).unwrap();
    assert!(!wait.recv().unwrap());
    assert_eq!(ws.close_step("main", true), CloseStep::Hide);
    assert!(ws.draft_owner(Some(&label)).is_some());
    for _ in 0..2 {
        ws.flush_before_close.store(false, Ordering::Release);
        let CloseStep::Edit(label, true) = ws.close_step("main", true) else {
            panic!("each draft must be resolved before exit");
        };
        let wait = ws.begin_resolution(&label, reader::Action::Main).unwrap();
        let owner = if label == parent.label() { &parent } else { &nested };
        register(owner, false).unwrap();
        finish(owner, "main", true).unwrap();
        assert!(wait.recv().unwrap());
        assert_eq!(reader::Action::Main.after_edit(), CloseStep::Flush);
    }
    ws.flush_before_close.store(false, Ordering::Release);
    assert_eq!(ws.close_step("main", true), CloseStep::Proceed);
    ws.flush_before_close.store(true, Ordering::Release);
    assert_eq!(ws.close_step("main", false), CloseStep::Flush);
    register(&parent, true).unwrap();
    register(&nested, true).unwrap();
    let wait = ws
        .begin_resolution(parent.label(), reader::Action::Reader)
        .unwrap();
    register(&parent, false).unwrap();
    finish(&parent, "reader", true).unwrap();
    assert!(wait.recv().unwrap());
    assert_eq!(reader::Action::Reader.after_edit(), CloseStep::Proceed);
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
