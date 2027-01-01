use super::*;
use serde_json::{json, Value};
use std::{fs, process::Command};
use tempfile::TempDir;

fn folder(parent: &Path, name: &str) -> PathBuf {
    let dir = parent.join(name);
    fs::create_dir_all(&dir).unwrap();
    dir.canonicalize().unwrap()
}

#[test]
fn private_files_are_never_sources_or_article_images() {
    let t = TempDir::new().unwrap();
    let root = folder(t.path(), "발전 설비");
    let private = folder(&root, ".gamerules/personal");
    let original = "---\n종류: 노드\n이름: 비공개\n---";
    fs::write(private.join("개인.md"), original).unwrap();
    fs::write(private.join("secret.png"), "private bytes").unwrap();
    fs::write(
        root.join("t.md"),
        "---\n종류: 노드\n이름: 증기터빈\nID: t\n---\n![사진](.gamerules/%70ersonal/secret.png)",
    )
    .unwrap();
    let data = Folder::new(root).unwrap();
    assert_eq!(data.catalog.docs.len(), 1);
    assert!(!data.detail("t").unwrap().html.contains("data:image"));
    assert!(Folder::new(private.clone()).is_err());
    assert_eq!(
        fs::read_to_string(private.join("개인.md")).unwrap(),
        original
    );
}

fn sheet(x: i32) -> Value {
    json!({"version":1, "placed":["t"], "hidden":["o"], "selected":"t", "mark":"c", "folded":[],
        "board":{"positions":[["t",{"x":x,"y":21}]], "camera":{"x":12,"y":-42,"z":1.25}, "fitted":false}})
}

fn save(app: &Workspace, view: &View, change: Value) -> Result<Value, String> {
    let input = serde_json::from_value(change).map_err(|e| e.to_string())?;
    app.save(&view.project, input)
}

fn personal(view: &View) -> Value {
    serde_json::to_value(view).unwrap()["personal"].clone()
}

#[test]
fn personal_confirmation_rejects_stale_bytes_and_unfinished_transactions() {
    let f = Fixture::new();
    let app = Workspace::default();
    let view = f.open(&app);
    save(&app, &view, json!({"appZoom":100})).unwrap();
    let theme = json!({"theme":"rulegraph","palette":"teal","highlight":"theme","files":[]});
    save(&app, &view, json!({"documentTheme":theme})).unwrap();
    save(&app, &view, json!({"pins":pin_data("old")})).unwrap();
    let state = app.current.lock().unwrap();
    let store = state.as_ref().unwrap().personal.as_ref().unwrap();
    assert!(store.confirms("appZoom"));
    assert!(store.confirms("documentTheme"));
    assert!(store.confirms("pins"));
    assert!(!store.confirms("../settings.json"));
    let pending = f.data().join(".pending.json");
    fs::write(&pending, "unfinished").unwrap();
    assert!(!store.confirms("appZoom"));
    assert!(!store.confirms("documentTheme"));
    fs::remove_file(pending).unwrap();
    let file = f.data().join("settings.json");
    let mut edited = store.view()["documentTheme"].clone();
    edited["palette"] = json!("violet");
    let changed = json!({"version":1,"appZoom":100,"documentTheme":edited}).to_string();
    fs::write(&file, &changed).unwrap();
    assert_eq!(store.view()["documentTheme"], theme);
    assert!(!store.confirms("documentTheme"));
    assert_eq!(fs::read_to_string(&file).unwrap(), changed);
    let external = r#"{"version":1,"appZoom":120}"#;
    fs::write(&file, external).unwrap();
    assert_eq!(store.view()["appZoom"], 100);
    assert!(!store.confirms("appZoom"));
    assert_eq!(fs::read_to_string(file).unwrap(), external);
    assert!(store.confirms("pins"));
    let bookmarks = f.data().join(f.id.to_string()).join("bookmarks.json");
    fs::write(bookmarks, "external").unwrap();
    assert!(!store.confirms("pins"));
}

#[test]
fn f09_search_history_is_profile_bound_and_rejects_invalid_data() {
    let f = Fixture::new();
    let app = Workspace::default();
    let view = f.open(&app);
    let record = json!({"text":"공급망","at":123});
    let history = json!({"version":1,"paused":false,"items":[record],"commands":[]});
    save(&app, &view, json!({"search":history})).unwrap();
    let file = f.data().join(f.id.to_string()).join("search-history.json");
    let next = f.open(&app);
    assert_eq!(personal(&next)["search"], history);
    assert!(save(&app, &view, json!({"search":history})).is_err());
    let mut invalid = history.clone();
    invalid["items"] = json!(vec![record; 101]);
    assert!(save(&app, &next, json!({"search":invalid})).is_err());
    fs::write(&file,"broken").unwrap();
    let damaged = f.open(&app);
    assert_eq!(personal(&damaged)["searchReadOnly"], true);
    assert!(save(&app, &damaged, json!({"search":history})).is_err());
    assert_eq!(fs::read_to_string(file).unwrap(), "broken");
}

#[test]
fn q15_visits_survive_reopen_without_sharing_or_mutating_pin_files() {
    let f = Fixture::new();
    let app = Workspace::default();
    let view = f.open(&app);
    let history = json!({"version":1,"paused":true,"items":[{"id":"t","at":151}]});
    save(&app, &view, json!({"visits":history})).unwrap();
    let dir = f.data().join(f.id.to_string());
    let file = dir.join("visit-history.json");
    let bytes = fs::read(&file).unwrap();
    let pins = json!({"version":1,"folders":[],"items":[{"kind":"node","id":"t","name":"터빈","folder":""}]});
    save(&app, &view, json!({"pins":pins})).unwrap();
    assert_eq!(fs::read(&file).unwrap(),bytes);
    let pins_before = fs::read(dir.join("favorites.json")).unwrap();
    let next = f.open(&app);
    assert_eq!(personal(&next)["visits"],history);
    assert!(save(&app,&view,json!({"visits":history})).is_err());
    let mut invalid=history.clone();
    invalid["items"][0]["line"]=json!(1);
    assert!(save(&app,&next,json!({"visits":invalid})).is_err());
    invalid["items"]=json!(vec![json!({"id":"t","at":1});201]);
    assert!(save(&app,&next,json!({"visits":invalid})).is_err());
    let cleared=json!({"version":1,"paused":false,"items":[]});
    save(&app,&next,json!({"visits":cleared})).unwrap();
    assert_eq!(fs::read(dir.join("favorites.json")).unwrap(),pins_before);
    fs::write(&file,"broken").unwrap();
    let damaged=f.open(&app);
    assert_eq!(personal(&damaged)["visitsReadOnly"],true);
    assert!(save(&app,&damaged,json!({"visits":cleared})).is_err());
    save(&app,&damaged,json!({"pins":pins})).unwrap();
    assert_eq!(fs::read_to_string(&file).unwrap(),"broken");
}

#[test]
fn f16_note_versions_and_legacy_locations_are_unambiguous() {
    let f = Fixture::new();
    let app = Workspace::default();
    let owner = "---\nID: a\n종류: 노드\n이름: 터빈\n---\n";
    let note = "---\nID: b\n종류: 세부문서\n기본대상: a\n이름: 사양\n---\n반복\n\n반복";
    fs::write(f.root.join("a.md"), owner).unwrap();
    fs::write(f.root.join("b.md"), note).unwrap();
    let first = f.open(&app);
    let pins = json!({"version":1,"folders":[],"items":[
        {"id":"a","kind":"position","name":"터빈","folder":"","origin":"a",
         "point":{"line":6,"column":1,"left":"","right":"반복"}}
    ]});
    save(&app,&first,json!({"pins":pins})).unwrap();
    let view = f.open(&app);
    let host = view.catalog.find("a").unwrap();
    assert!(host.body.is_empty());
    assert!(!host.intro.as_ref().unwrap().has_body);
    assert!(host.intro.as_ref().unwrap().excerpt.is_empty());
    assert_eq!(view.document_versions["a"], crate::catalog::digest(owner));
    assert_eq!(view.document_versions["b"], crate::catalog::digest(note));
    let runs = serde_json::to_value(&view.pin_sources["a"]).unwrap();
    assert_eq!(runs[0]["legacyLineDelta"], 1);
    assert_eq!(runs[0]["line"], 7);
    {
        let current=app.current.lock().unwrap();
        let data=current.as_ref().unwrap().detail("a").unwrap();
        let shown=serde_json::to_value(data).unwrap();
        assert_eq!(shown["runs"], json!([]));
        assert_eq!(shown["doc"]["legacyNoteId"], "b");
        assert_eq!(shown["extras"][0]["id"],"b");
        assert_eq!(shown["extras"][0]["runs"][0]["line"],7);
        assert!(shown["extras"][0]["runs"][0].get("legacyLineDelta").is_none());
        assert_eq!(shown["contentVersion"], view.document_versions["a"]);
        assert_eq!(shown["extras"][0]["contentVersion"], view.document_versions["b"]);
    }
    // The unreadable file can be a second candidate. Preserve the old
    // bookmark while the scan is incomplete, even if one note is visible.
    fs::write(f.root.join("c.md"), "---\nID: c\n종류: 세부문서\n기본대상: a\n").unwrap();
    let partial = f.open(&app);
    assert!(partial.catalog.incomplete_scan);
    let doc = serde_json::to_value(partial.catalog.find("a").unwrap()).unwrap();
    assert_eq!(doc["notes"], json!(["b"]));
    assert!(doc.get("legacyNoteId").is_none());
    assert!(!partial.pin_sources.contains_key("a"));
    assert_eq!(personal(&partial)["pins"], pins);
    fs::write(f.root.join("c.md"), note.replace("ID: b", "ID: c")).unwrap();
    let duplicate = f.open(&app);
    let doc = serde_json::to_value(duplicate.catalog.find("a").unwrap()).unwrap();
    assert_eq!(doc["notes"], json!(["b","c"]));
    assert!(doc.get("legacyNoteId").is_none());
    assert_eq!(duplicate.document_versions["a"], view.document_versions["a"]);
    assert!(duplicate.pin_sources["a"].is_empty());
    assert!(duplicate.catalog.warnings.is_empty());
    fs::remove_file(f.root.join("c.md")).unwrap();
    fs::write(f.root.join("a.md"),format!("{owner}다른 창의 변경")).unwrap();
    let conflict = f.open(&app);
    assert!(serde_json::to_value(conflict.catalog.find("a").unwrap()).unwrap().get("legacyNoteId").is_none());
    assert_eq!(serde_json::to_value(&conflict.pin_sources["a"]).unwrap()[0]["text"], "다른 창의 변경");
    assert_eq!(conflict.catalog.find("a").unwrap().body,"다른 창의 변경");
    assert_eq!(fs::read_to_string(f.root.join("b.md")).unwrap(),note);
}

#[test]
fn f08_body_save_is_bound_to_the_reader_and_exact_source_version() {
    let f = Fixture::new();
    let path = f.root.join("a.md");
    let header = "\u{feff}---\r\n종류: 노드\r\n이름: 터빈\r\nID: a\r\n# 보존\r\n---\r\n";
    fs::write(&path, format!("{header}전\r\n")).unwrap();
    let app = Workspace::default();
    let view = f.open(&app);
    for label in ["reader-a", "reader-b"] {
        app.readers.lock().unwrap().insert(label.into(), Reader::new(
            view.project.clone(), "a".into(), Kind::Node, vec!["main".into()], None
        ));
    }
    let version = &view.document_versions["a"];
    let save = |label, id, version, body| app.save_body(label, &view.project, id, version, body);
    assert!(save("main", "a", version, "x").is_err());
    assert!(save("reader-a", "b", version, "x").is_err());
    let edited = save("reader-a", "a", version, "**후**\n").unwrap();
    assert!(edited.detail.as_ref().unwrap().extras[0].html.contains("<strong>후</strong>"));
    assert_eq!(fs::read_to_string(&path).unwrap(), header);
    let note = edited.detail.as_ref().unwrap();
    let saved = serde_json::to_value(note).unwrap();
    let file = f.root.join(saved["extras"][0]["file"].as_str().unwrap());
    let note_text = fs::read_to_string(&file).unwrap();
    assert!(note_text.ends_with("**후**\r\n"));
    assert_eq!(note.extras[0].title, "터빈 설명");
    assert_eq!(note.extras[0].body, "**후**\n");
    assert!(save("reader-b", "a", version, "덮어쓰기").is_err());
    assert!(app.travel_body("reader-b",&view.project,&edited.ticket,false).is_err());
    let undone = app.travel_body("reader-a",&view.project,&edited.ticket,false).unwrap().detail.unwrap();
    assert_eq!(fs::read_to_string(&path).unwrap(), header);
    assert_eq!(fs::read_to_string(&file).unwrap(), note_text.replace("**후**\r\n", "전\r\n"));
    assert_eq!(undone.extras[0].body, "전\n");
    fs::write(f.root.join("duplicate.md"), format!("{header}전\r\n")).unwrap();
    assert!(save("reader-a", "a", &undone.content_version, "충돌").is_err());
    fs::remove_file(f.root.join("duplicate.md")).unwrap();
    let external = format!("{header}외부 변경\r\n");
    fs::write(&path, &external).unwrap();
    assert!(save("reader-a", "a", &undone.content_version, "재실행").is_err());
    assert!(app.travel_body("reader-a",&view.project,&edited.ticket,true).is_err());
    assert_eq!(fs::read_to_string(&path).unwrap(), external);
    app.release_edit("reader-b",&edited.ticket).unwrap();
    assert_eq!(app.edits.lock().unwrap()["reader-a"].len(),1);
    app.release_edit("reader-a",&edited.ticket).unwrap();
    assert!(app.edits.lock().unwrap()["reader-a"].is_empty());
}

#[test]
fn f08_replay_after_navigation_restores_the_exact_bytes_and_original_window() {
    for suffix in ["", "\r\n한 줄\n두 줄\r\n"] {
        let f = Fixture::new();
        let path = f.root.join("a.md");
        let (kind, label) = if suffix.is_empty() { (Kind::Note, "세부문서") } else { (Kind::Node, "노드") };
        let original = format!("---\n종류: {label}\n이름: 터빈\nID: a\n---{suffix}");
        fs::write(&path, &original).unwrap();
        fs::write(f.root.join("b.md"),"---\n종류: 노드\n이름: 증기\nID: b\n---\n증기").unwrap();
        let app=Workspace::default();
        let view=f.open(&app);
        app.readers.lock().unwrap().insert("reader-a".into(), Reader::new(
            view.project.clone(), "a".into(), kind, vec!["main".into()], None
        ));
        let edited=app.save_body("reader-a",&view.project,"a",&view.document_versions["a"],"내용").unwrap();
        app.navigate("reader-a",&view.project,"a","b",None).unwrap();
        let result=app.travel_body("reader-a",&view.project,&edited.ticket,false).unwrap();
        assert_eq!(result.detail.unwrap().doc.id,"b");
        let header = original.split_once("---\r\n").map(|(prefix, _)| format!("{prefix}---\r\n"))
            .unwrap_or_else(||original.clone());
        assert_eq!(fs::read_to_string(&path).unwrap(),header);
        let file = if kind == Kind::Note { path.clone() } else {
            f.root.join(&edited.detail.as_ref().unwrap().extras[0].file)
        };
        let restored=fs::read_to_string(&file).unwrap();
        let body_start=restored.rfind("---").unwrap()+3;
        let after_delimiter=&restored[body_start..];
        let body=after_delimiter.strip_prefix("\r\n")
            .or_else(||after_delimiter.strip_prefix('\n')).unwrap_or(after_delimiter);
        assert_eq!(body,suffix.strip_prefix("\r\n").unwrap_or(suffix));
        assert!(app.travel_body("reader-a",&view.project,&edited.ticket,false).is_err());
        app.travel_body("reader-a",&view.project,&edited.ticket,true).unwrap();
        if kind == Kind::Node {
            assert_eq!(fs::read_to_string(&path).unwrap(),header);
        } else {
            assert_eq!(fs::read_to_string(&path).unwrap(), format!("{original}\n내용"));
        }
        assert!(fs::read_to_string(file).unwrap().ends_with("내용"));
        app.set_editing("reader-a",true).unwrap();
        assert!(app.draft_owner(None).is_some());
        assert!(app.select(f.root.clone()).is_err());
        app.forget("reader-a");
        assert!(app.draft_owner(None).is_none());
    }
}

#[test]
fn q15_reader_rebinds_only_after_a_successful_current_project_read() {
    let f=Fixture::new();
    for id in ["a","b"] {
        fs::write(f.root.join(format!("{id}.md")),format!("---\n종류: 노드\n이름: {id}\nID: {id}\n---\n[연결](rulegraph:b) [외부](https://example.org)")).unwrap();
    }
    let app=Workspace::default();
    let view=f.open(&app);
    app.readers.lock().unwrap().insert("reader-a".into(), Reader::new(
        view.project.clone(), "a".into(), Kind::Node, vec!["main".into()], None
    ));
    let browse=|project:&str,from:&str,id:&str|app.navigate("reader-a",project,from,id,None);
    assert!(browse("other","a","b").is_err());
    assert!(browse(&view.project,"a","gone").is_err());
    assert_eq!(app.binding("reader-a").unwrap().id,"a");
    let path = f.root.join("b.md");
    let original = fs::read(&path).unwrap();
    let notify = || app.current.lock().unwrap().as_ref().unwrap()
        .dirty.store(true,Ordering::Release);
    fs::remove_file(&path).unwrap();
    notify();
    assert!(browse(&view.project,"a","b").is_err());
    assert_eq!(app.binding("reader-a").unwrap().id,"a");
    fs::write(&path,&original).unwrap();
    {
        let mut guard=app.current.lock().unwrap();
        let folder=guard.as_mut().unwrap();
        folder.update().unwrap();
        // Delay notifications: the watcher still holds the old flag.
        folder.dirty=Arc::new(AtomicBool::new(false));
    }
    fs::write(f.root.join("duplicate.md"), &original).unwrap();
    assert!(browse(&view.project,"a","b").is_err());
    assert_eq!(app.binding("reader-a").unwrap().id,"a");
    fs::remove_file(f.root.join("duplicate.md")).unwrap();
    notify();
    let d=browse(&view.project,"a","b").unwrap();
    assert_eq!(view.document_versions.get("b"),Some(&d.content_version));
    assert!(d.html.contains("data-doc-link=\"b\""));
    assert!(!d.html.contains("https://"));
    assert!(browse(&view.project,"a","b").is_err());
    assert_eq!(app.binding("reader-a").unwrap().id,"b");
    f.open(&app);
    assert!(browse(&view.project,"b","a").is_err());
}

#[test]
fn f18_canvases_roundtrip_and_reject_cycles_bad_snapshots_and_stale_projects() {
    let f = Fixture::new();
    let app = Workspace::default();
    let view = f.open(&app);
    let data = json!({
        "version":1,"folders":[{"id":"f","parent":"","collapsed":false,"name":"밸런스"}],
        "items":[{"id":"a","parent":"f","name":"출력 비교","view":sheet(21)}]
    });
    save(&app, &view, json!({"canvases":data})).unwrap();
    let mut state = sheet(5);
    state["navigation"] = json!({"version":1,"active":0,"links":["a"],"tabs":[[{"center":null,"view":sheet(5),"canvasId":"a"}]]});
    save(&app, &view, json!({"workspace":state})).unwrap();
    let next = f.open(&app);
    assert_eq!(personal(&next)["canvases"],data);
    assert_eq!(personal(&next)["workspace"],state);
    assert!(save(&app, &view, json!({"canvases":data})).is_err());
    let mut bad_link = state.clone();
    bad_link["navigation"]["tabs"][0][0]["canvasId"] = json!("../a");
    assert!(save(&app, &next, json!({"workspace":bad_link})).is_err());
    let mut request = data.clone();
    request["ifMatch"] = personal(&next)["canvasRevision"].clone();
    state["navigation"]["links"] = json!([]);
    assert!(save(&app, &next, json!({"workspace":state})).is_err());
    for (pointer, value) in [
        ("/folders/0/parent",json!("f")), ("/items/0/id",json!("f")),
        ("/items/0/parent",json!("missing")), ("/items/0/name",json!(" ")),
        ("/items/0/view/board/camera/z",json!(0)), ("/items/0/id",json!("../a")),
    ] {
        let mut invalid = request.clone();
        *invalid.pointer_mut(pointer).unwrap() = value;
        assert!(save(&app, &next, json!({"canvases":invalid})).is_err());
    }
    let mut invalid = request.clone();
    invalid["items"][0]["path"] = json!("test.md");
    assert!(save(&app, &next, json!({"canvases":invalid})).is_err());
    let mut duplicate = request.clone();
    duplicate["items"][0]["parent"] = json!("");
    duplicate["items"][0]["name"] = json!("밸런스");
    assert!(save(&app, &next, json!({"canvases":duplicate})).is_err());
    assert_eq!(personal(&f.open(&app))["canvases"],data);
    let file = f.data().join("canvases.json");
    fs::write(&file,"broken").unwrap();
    let damaged = f.open(&app);
    assert!(personal(&damaged)["canvases"].is_null());
    assert!(save(&app,&damaged,json!({"canvases":data})).is_err());
    assert_eq!(fs::read_to_string(file).unwrap(),"broken");
}

#[test]
fn f18_rejects_stale_lists_even_with_the_current_project_token() {
    let f = Fixture::new();
    let app = Workspace::default();
    let view = f.open(&app);
    let first = json!({"version":1,"folders":[],"items":[{"id":"a","parent":"","name":"A","view":sheet(1)}]});
    let mut stale = json!({"version":1,"folders":[],"items":[{"id":"b","parent":"","name":"B","view":sheet(2)}]});
    let saved=save(&app,&view,json!({"canvases":first})).unwrap();
    assert!(save(&app,&view,json!({"canvases":stale})).is_err());
    assert!(saved["canvasRevision"].is_string());
    stale["ifMatch"]=saved["canvasRevision"].clone();
    save(&app,&view,json!({"canvases":stale})).unwrap();
    stale["items"][0]["name"]=json!("old");
    assert!(save(&app,&view,json!({"canvases":stale})).is_err());
    let next=f.open(&app);
    assert_eq!(personal(&next)["canvases"]["items"][0]["name"],"B");
    assert_ne!(personal(&next)["canvasRevision"],saved["canvasRevision"]);
}

#[test]
fn f18_create_replay_cannot_revive_a_deleted_canvas() {
    let f = Fixture::new();
    let app = Workspace::default();
    let view = f.open(&app);
    let mut empty = json!({"version":1,"folders":[],"items":[]});
    let start = save(&app,&view,json!({"canvases":empty})).unwrap();
    let add = json!({"version":1,"ifMatch":start["canvasRevision"],"folders":[],
        "items":[{"id":"a","parent":"","name":"A","view":sheet(5)}]});
    let saved=save(&app,&view,json!({"canvases":add})).unwrap();
    let mut check=add.clone();
    check["checkOnly"]=json!(true);
    let ack=save(&app,&view,json!({"canvases":check})).unwrap();
    assert_eq!(ack["canvasRevision"],saved["canvasRevision"]);
    check["items"][0]["name"]=json!("not written");
    assert!(save(&app,&view,json!({"canvases":check})).is_err());
    check["ifMatch"]=saved["canvasRevision"].clone();
    let probe=save(&app,&view,json!({"canvases":check})).unwrap();
    assert_eq!(probe["canvasRevision"],saved["canvasRevision"]);
    empty["ifMatch"]=saved["canvasRevision"].clone();
    let deleted=save(&app,&view,json!({"canvases":empty})).unwrap();
    assert_ne!(deleted["canvasRevision"],start["canvasRevision"]);
    assert!(save(&app,&view,json!({"canvases":add})).is_err());
    empty.as_object_mut().unwrap().remove("ifMatch");
    let repeated = save(&app,&view,json!({"canvases":empty})).unwrap();
    assert_eq!(repeated["canvasRevision"],deleted["canvasRevision"]);
    assert_eq!(personal(&f.open(&app))["canvases"]["items"],json!([]));
    let file=f.data().join("canvases.json");
    let pretty=serde_json::to_string_pretty(&empty).unwrap();
    fs::write(&file,&pretty).unwrap();
    let formatted=f.open(&app);
    let token=personal(&formatted)["canvasRevision"].clone();
    let again=save(&app,&formatted,json!({"canvases":empty})).unwrap();
    assert_eq!(again["canvasRevision"],token);
    assert_eq!(fs::read_to_string(file).unwrap(),pretty);
}

#[test]
fn f18_canvas_directories_follow_names_moves_and_deletions() {
    let f = Fixture::new();
    let app = Workspace::default();
    let view = f.open(&app);
    let mut data = json!({"version":1,"folders":[
        {"id":"a","parent":"","name":"설비","collapsed":false},
        {"id":"b","parent":"a","name":"검토","collapsed":true},
        {"id":"c","parent":"","name":"보관","collapsed":false}
    ],"items":[{"id":"x","parent":"b","name":"출력 비교","view":sheet(21)}]});
    let saved=save(&app,&view,json!({"canvases":data})).unwrap();
    let base=f.data().join("캔버스");
    let first=base.join("설비/검토");
    let file=first.join("출력 비교.canvas.json");
    assert!(base.join("보관").is_dir());
    let copy: Value=serde_json::from_slice(&fs::read(&file).unwrap()).unwrap();
    assert_eq!(copy["view"],sheet(21));
    assert_eq!(copy["id"],"x");
    assert_eq!(app.canvas_directory(&view.project,Some("b")).unwrap(),first);
    assert_eq!(app.canvas_directory(&view.project,Some("x")).unwrap(),first);
    assert_eq!(app.canvas_directory(&view.project,None).unwrap(),base);
    assert!(app.canvas_directory(&view.project,Some("../")).is_err());
    fs::write(first.join("참고.txt"),"user").unwrap();
    data["folders"][1]["parent"]=json!("c");
    data["folders"][1]["name"]=json!("완료");
    data["items"][0]["name"]=json!("대조");
    data["ifMatch"]=saved["canvasRevision"].clone();
    let next=save(&app,&view,json!({"canvases":data})).unwrap();
    assert!(!file.exists());
    assert_eq!(fs::read_to_string(first.join("참고.txt")).unwrap(),"user");
    let moved=base.join("보관/완료");
    assert!(moved.join("대조.canvas.json").is_file());
    assert_eq!(app.canvas_directory(&view.project,Some("x")).unwrap(),moved);
    let empty=json!({"version":1,"folders":[],"items":[],"ifMatch":next["canvasRevision"]});
    save(&app,&view,json!({"canvases":empty})).unwrap();
    assert!(!moved.exists());
    assert!(first.join("참고.txt").exists());
    assert!(app.canvas_directory(&view.project,Some("b")).is_err());
    let _other=f.open(&app);
    assert!(app.canvas_directory(&view.project,None).is_err());
}

#[test]
fn f18_retries_partial_file_updates_and_rejects_foreign_mirrors() {
    let f=Fixture::new();
    let app=Workspace::default();
    let view=f.open(&app);
    assert_eq!(app.canvas_directory(&view.project,None).unwrap(),f.data().join("캔버스"));
    assert!(!f.data().join(".canvas-files-v1.json").exists());
    let mut data=json!({"version":1,"folders":[{"id":"f","parent":"","name":"Power","collapsed":false}],
        "items":[{"id":"a","parent":"f","name":"A","view":sheet(1)},
                 {"id":"b","parent":"","name":"B","view":sheet(2)}]});
    let saved=save(&app,&view,json!({"canvases":data})).unwrap();
    let root=f.data().join("캔버스");
    let b=root.join("B.canvas.json");
    let backup=fs::read(&b).unwrap();
    fs::write(&b,"changed by editor").unwrap();
    data["ifMatch"]=saved["canvasRevision"].clone();
    data["items"][0]["view"]=sheet(3);
    data["folders"][0]["name"]=json!("POWER");
    let updated=save(&app,&view,json!({"canvases":data})).unwrap();
    assert!(updated["notice"].as_str().unwrap().contains("탐색기"));
    assert_eq!(fs::read_to_string(&b).unwrap(),"changed by editor");
    fs::write(&b,backup).unwrap();
    data["ifMatch"]=updated["canvasRevision"].clone();
    data["items"][0]["view"]=sheet(4);
    save(&app,&view,json!({"canvases":data})).unwrap();
    assert_eq!(app.canvas_directory(&view.project,None).unwrap(),root);
    let a=root.join("POWER/A.canvas.json");
    let content: Value=serde_json::from_slice(&fs::read(&a).unwrap()).unwrap();
    assert_eq!(content["view"],sheet(4));
    // Removing the main records must not let a second profile adopt this tree.
    fs::remove_file(f.data().join(".profile.json")).unwrap();
    fs::remove_file(f.data().join("canvases.json")).unwrap();
    let second_id=Uuid::new_v4();
    let second_profile=folder(f.pc.parent().unwrap(), &second_id.to_string());
    let other=app.select_registered(f.root.clone(),second_id,&second_profile).unwrap();
    assert!(app.canvas_directory(&other.project,None).is_err());
    fs::remove_file(f.data().join(".canvas-files-v1.json")).unwrap();
    assert!(app.canvas_directory(&other.project,None).is_err());
    assert!(a.is_file() && b.is_file());
}

#[test]
fn f18_canvas_files_keep_external_data_and_support_case_only_renames() {
    let f=Fixture::new();
    let app=Workspace::default();
    let view=f.open(&app);
    let mut data=json!({"version":1,"folders":[{"id":"a","parent":"","name":"Power","collapsed":false}],
        "items":[{"id":"x","parent":"a","name":"Build","view":sheet(8)}]});
    let first=save(&app,&view,json!({"canvases":data})).unwrap();
    data["folders"][0]["name"]=json!("POWER");
    data["items"][0]["name"]=json!("build");
    data["ifMatch"]=first["canvasRevision"].clone();
    let current=save(&app,&view,json!({"canvases":data})).unwrap();
    let dir=app.canvas_directory(&view.project,Some("a")).unwrap();
    assert_eq!(dir.canonicalize().unwrap().file_name().unwrap(),"POWER");
    let file=dir.join("build.canvas.json");
    assert_eq!(file.canonicalize().unwrap().file_name().unwrap(),"build.canvas.json");
    fs::write(&file,"external").unwrap();
    #[cfg(windows)]
    let _external_reader={
        use std::os::windows::fs::OpenOptionsExt;
        fs::OpenOptions::new().read(true).share_mode(1).open(&file).unwrap()
    };
    let empty=json!({"version":1,"folders":[],"items":[],"ifMatch":current["canvasRevision"]});
    save(&app,&view,json!({"canvases":empty})).unwrap();
    assert!(app.canvas_directory(&view.project,None).is_ok());
    assert_eq!(fs::read_to_string(file).unwrap(),"external");
}

#[test]
fn f18_materializes_old_collections_without_trusting_names_or_external_edits() {
    let f = Fixture::new();
    let app = Workspace::default();
    let initial = f.open(&app);
    save(&app,&initial,json!({"workspace":sheet(1)})).unwrap();
    let legacy=json!({"version":1,"folders":[
        {"id":"a","parent":"","name":"../CON:..","collapsed":false}
    ],"items":[{"id":"x","parent":"a","name":"..\\외부","view":sheet(8)}]});
    let raw=serde_json::to_string_pretty(&legacy).unwrap();
    let canonical=f.data().join("canvases.json");
    fs::write(&canonical,&raw).unwrap();
    let v=f.open(&app);
    let base=f.data().join("캔버스");
    let location=app.canvas_directory(&v.project,Some("x")).unwrap();
    assert_eq!(location.parent(),Some(base.as_path()));
    assert_eq!(fs::read_to_string(&canonical).unwrap(),raw);
    let copy=fs::read_dir(&location).unwrap().next().unwrap().unwrap().path();
    assert_eq!(copy.parent(),Some(location.as_path()));
    fs::write(&copy,b"edited elsewhere").unwrap();
    assert!(app.canvas_directory(&v.project,Some("x")).is_err());
    assert_eq!(fs::read(&copy).unwrap(),b"edited elsewhere");
    fs::write(&canonical,"{}").unwrap();
    assert!(app.canvas_directory(&v.project,None).is_err());
    assert_eq!(fs::read_to_string(canonical).unwrap(),"{}");
}

#[test]
fn f18_installed_sessions_keep_only_the_local_canvas_library() {
    let f = Fixture::new();
    let app = Workspace::default();
    let startup = crate::sessions::Session::start(&f.pc.join("local-f18"),None).unwrap();
    let open = || app.select_installed(crate::sessions::FolderRef::capture(&f.root).unwrap(),
                                       None,Some(&startup.session)).unwrap();
    let view = open();
    let data = json!({"version":1,"folders":[],"items":[{"id":"t","parent":"","name":"설비","view":sheet(10)}]});
    save(&app,&view,json!({"canvases":data})).unwrap();
    let dir=app.canvas_directory(&view.project,Some("t")).unwrap();
    assert!(dir.starts_with(&f.pc));
    assert!(dir.join("설비.canvas.json").is_file());
    assert!(save(&app,&view,json!({"workspace":sheet(20)})).is_err());
    let next = open();
    assert_eq!(personal(&next)["canvases"],data);
    assert_eq!(personal(&next)["available"],false);
    assert!(personal(&next)["workspace"].is_null());
    assert!(!f.root.join(".gamerules/personal").exists());
    startup.session.finish().unwrap();
}

#[test]
fn q15_sheet_path_rejects_invalid_parents_and_keeps_legacy_shape() {
    let f=Fixture::new();
    let app=Workspace::default();
    let view=f.open(&app);
    let mut value=sheet(5);
    value["navigation"]=json!({"version":1,"active":0,"tabs":[[
        {"center":null,"view":sheet(2)},{"center":"t","view":sheet(5)}
    ]]});
    save(&app,&view,json!({"workspace":value})).unwrap();
    let next=f.open(&app);
    assert_eq!(personal(&next)["workspace"],value);
    value["navigation"]["active"]=json!(7);
    assert!(save(&app,&next,json!({"workspace":value})).is_err());
}

#[test]
fn q14_pins_survive_switch_and_reject_cycles_and_stale_projects() {
    let f = Fixture::new();
    let workspace = Workspace::default();
    let view = f.open(&workspace);
    let data = json!({"version":1,"folders":[{"id":"f","parent":"","name":"설비","collapsed":false}],
        "items":[{"kind":"relation","id":"c","name":"상한","folder":"f"},
        {"kind":"node","id":"t","name":"증기터빈","folder":""}]});
    save(&workspace,&view,json!({"pins":data})).unwrap();
    let dir = f.data().join(f.id.to_string());
    assert!(dir.join("favorites.json").is_file() && dir.join("bookmarks.json").is_file());
    let next = f.open(&workspace);
    assert_eq!(personal(&next)["pins"],data);
    let mut invalid = data.clone();
    invalid["folders"][0]["parent"] = json!("f");
    assert!(save(&workspace,&next,json!({"pins":invalid})).is_err());
    assert!(save(&workspace,&view,json!({"pins":data})).is_err());
    assert_eq!(personal(&f.open(&workspace))["pins"],data);
}

#[test]
fn q14_damaged_favorites_are_preserved_and_do_not_block_sheet_edits() {
    let f = Fixture::new();
    let workspace = Workspace::default();
    let view = f.open(&workspace);
    let pins = json!({"version":1,"folders":[],"items":[{"id":"n","kind":"node","name":"설비","folder":""}]});
    save(&workspace,&view,json!({"pins":pins})).unwrap();
    let file = f.data().join(f.id.to_string()).join("favorites.json");
    fs::write(&file,"broken").unwrap();
    let second = f.open(&workspace);
    assert!(personal(&second)["notice"].as_str().unwrap().contains("favorites.json"));
    assert_eq!(personal(&second)["pinsReadOnly"],true);
    assert!(save(&workspace,&second,json!({"pins":pins})).is_err());
    save(&workspace,&second,json!({"workspace":sheet(5)})).unwrap();
    assert_eq!(fs::read_to_string(file).unwrap(),"broken");
}

#[test]
fn q14_reader_reports_original_lines_and_unicode_columns_for_emphasis() {
    let f=Fixture::new();
    fs::write(f.root.join("t.md"),"---\r\n종류: 노드\r\nID: t\r\n이름: 터빈\r\n---\r\n\r\n기존 **증기터빈**").unwrap();
    let folder=Folder::new(f.root).unwrap();
    let detail=serde_json::to_value(folder.detail("t").unwrap()).unwrap();
    assert_eq!(detail["runs"][1],json!({"line":7,"column":6,"text":"증기터빈"}));
}

fn pin_data(name:&str)->Value{
    json!({"version":1,"folders":[],"items":[{"id":"t","kind":"node","name":name,"folder":""}]})
}

#[test]
fn q14_interrupted_first_pc_migration_keeps_the_portable_list(){
    let f=Fixture::new();
    let app=Workspace::default();
    let view=f.open(&app);
    save(&app,&view,json!({"pins":pin_data("old")})).unwrap();
    fs::write(f.root.join(".gitignore"),"!/.gamerules/personal/\n").unwrap();
    personal::transaction::interrupt("replaced");
    let result=std::panic::catch_unwind(std::panic::AssertUnwindSafe(||{
        save(&app,&view,json!({"pins":pin_data("new")}))
    }));
    assert!(result.is_err());
    assert_eq!(personal(&f.open(&Workspace::default()))["pins"],pin_data("old"));
}

#[test]
fn q14_retry_never_overwrites_a_repaired_pin_file(){
    let f=Fixture::new();
    let app=Workspace::default();
    let first=f.open(&app);
    save(&app,&first,json!({"pins":pin_data("old")})).unwrap();
    let file=f.data().join(f.id.to_string()).join("favorites.json");
    let original=fs::read(&file).unwrap();
    fs::write(&file,"corrupt").unwrap();
    let second=f.open(&app);
    fs::write(&file,&original).unwrap();
    assert!(save(&app,&second,json!({"pins":pin_data("new")})).is_err());
    assert_eq!(fs::read(file).unwrap(),original);
}

#[test]
fn q14_profile_leaf_is_never_written_through_a_nested_git_boundary(){
    let f=Fixture::new();
    let app=Workspace::default();
    let view=f.open(&app);
    let dir=folder(&f.data(),&f.id.to_string());
    fs::write(dir.join(".git"),"gitdir: elsewhere").unwrap();
    let _=save(&app,&view,json!({"pins":pin_data("only")}));
    assert!(!dir.join("favorites.json").exists());
    assert!(!dir.join(".profile.json").exists());
}

#[test]
fn q14_pins_follow_pc_fallback_and_protect_the_last_portable_copy(){
    let f=Fixture::new();
    let app=Workspace::default();
    let view=f.open(&app);
    save(&app,&view,json!({"pins":pin_data("old")})).unwrap();
    let file=f.data().join(f.id.to_string()).join("favorites.json");
    let original=fs::read(&file).unwrap();
    fs::write(f.root.join(".gitignore"),"!/.gamerules/personal/\n").unwrap();
    save(&app,&view,json!({"workspace":sheet(1)})).unwrap();
    let second=f.open(&app);
    assert_eq!(personal(&second)["pins"],pin_data("old"));
    save(&app,&second,json!({"pins":pin_data("local")})).unwrap();
    assert_eq!(original,fs::read(file).unwrap());
    assert_eq!(personal(&f.open(&app))["pins"],pin_data("local"));
}

#[test]
fn q14_source_runs_skip_decoded_boundaries_and_count_blank_header_lines(){
    let f=Fixture::new();
    fs::write(f.root.join("t.md"),"---\n종류: 노드\nID: t\n이름: 터빈\n\n---\n기존 &amp; **증기터빈**").unwrap();
    let folder=Folder::new(f.root).unwrap();
    let detail=serde_json::to_value(folder.detail("t").unwrap()).unwrap();
    let runs=detail["runs"].as_array().unwrap();
    assert_eq!(runs.last().unwrap(),&json!({"line":7,"column":12,"text":"증기터빈"}));
    assert!(runs.iter().any(|r|r["text"]=="&"&&r["unmapped"]==true));
}

fn git(root: &Path, args: &[&str]) -> Vec<u8> {
    let mut cmd = Command::new("git");
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x08000000);
    }
    let result = cmd
        .current_dir(root)
        .env_remove("GIT_DIR")
        .env_remove("GIT_WORK_TREE")
        .env_remove("GIT_INDEX_FILE")
        .env("GIT_CONFIG_GLOBAL", "")
        .env("GIT_CONFIG_NOSYSTEM", "1")
        .args(args)
        .output()
        .unwrap();
    assert!(result.status.success(), "{:?}", result.stderr);
    result.stdout
}

struct Fixture {
    _temp: TempDir,
    root: PathBuf,
    id: Uuid,
    pc: PathBuf,
}
impl Fixture {
    fn new() -> Self {
        let t = TempDir::new().unwrap();
        let root = folder(t.path(), "팀/발전 설비");
        let id = Uuid::new_v4();
        let pc = folder(t.path(), &format!("profiles/{id}"));
        Self {
            _temp: t,
            root,
            id,
            pc,
        }
    }
    fn open(&self, app: &Workspace) -> View {
        app.select_registered(self.root.clone(), self.id, &self.pc)
            .unwrap()
    }
    fn data(&self) -> PathBuf {
        self.root.join(".gamerules/personal")
    }
    fn local(&self) -> PathBuf {
        self.pc.join("personal")
    }
}

#[test]
fn f07_library_layout_round_trips_without_changing_source_or_legacy_sheets() {
    let f = Fixture::new();
    let source = f.root.join("터빈.md");
    let text = "---\n종류: 노드\n이름: 증기터빈\nID: t\n분류: 설비\n---\n";
    fs::write(&source, text).unwrap();
    let app = Workspace::default();
    let v = f.open(&app);
    save(&app, &v, json!({"workspace":sheet(6)})).unwrap();
    assert_eq!(personal(&f.open(&app))["workspace"], sheet(6));
    let v = f.open(&app);
    let mut view = sheet(6);
    view["library"] =
        json!({"groups":["자원","설비"],"order":["o","t","s"],"moved":[["t","자원"]]});
    view["expanded"] = json!(["t"]);
    save(&app, &v, json!({"workspace":view})).unwrap();
    for bad in [
        json!({"groups":["설비","설비"],"order":[],"moved":[]}),
        json!({"groups":["설비"],"order":["t","t"],"moved":[]}),
        json!({"groups":["설비"],"order":["t"],"moved":[["t","설비"],["t","설비"]]}),
        json!({"groups":["설비"],"order":["t"],"moved":[["t","자원"]]}),
        json!({"groups":["설비"],"order":["t"],"moved":[["o","설비"]]}),
        json!({"groups":[""],"order":[],"moved":[]}),
        json!({"groups":[],"order":[],"moved":[],"file":"터빈.md"}),
    ] {
        let mut invalid = view.clone();
        invalid["library"] = bad;
        assert!(save(&app, &v, json!({"workspace":invalid})).is_err());
    }
    let mut invalid = view.clone();
    invalid["companions"] = json!(["t"]);
    assert!(save(&app, &v, json!({"workspace":invalid})).is_err());
    assert_eq!(personal(&f.open(&app))["workspace"], view);
    assert_eq!(fs::read_to_string(source).unwrap(), text);
}

#[test]
fn development_is_per_folder_and_worktree_and_stale_projects_cannot_write() {
    let f = Fixture::new();
    let a = folder(f._temp.path(), "A/.harness/dev/appdata");
    let b = folder(f._temp.path(), "B/.harness/dev/appdata");
    let other = folder(f._temp.path(), "재료");
    let app = Workspace::default();
    let first = app.select_development(f.root.clone(), &a).unwrap();
    save(&app, &first, json!({"workspace":sheet(77)})).unwrap();
    let second = app.select_development(other, &a).unwrap();
    assert!(personal(&second)["workspace"].is_null());
    assert!(save(&app, &first, json!({"workspace":sheet(99)})).is_err());
    let peer = Workspace::default()
        .select_development(f.root.clone(), &b)
        .unwrap();
    assert!(personal(&peer)["workspace"].is_null());
    let reopened = Workspace::default()
        .select_development(f.root.clone(), &a)
        .unwrap();
    assert_ne!(first.project, reopened.project);
    assert_eq!(personal(&reopened)["workspace"], sheet(77));
    assert!(a.join("personal").is_dir());
    assert_eq!(fs::read_dir(&f.root).unwrap().count(), 0);
    let moved = f.root.with_file_name("이전");
    drop(app);
    fs::rename(&f.root, moved).unwrap();
    fs::create_dir(&f.root).unwrap();
    let fresh = Workspace::default().select_development(f.root, &a).unwrap();
    assert!(personal(&fresh)["workspace"].is_null());
}

#[test]
fn nested_repository_excludes_once_and_rechecks_before_saving() {
    let f = Fixture::new();
    let parent = f.root.parent().unwrap();
    git(parent, &["init", "-q"]);
    fs::write(parent.join(".gitignore"), "# team\n").unwrap();
    fs::write(
        f.root.join("t.md"),
        "---\n종류: 노드\nID: t\n이름: 터빈\n---\n",
    )
    .unwrap();
    git(&f.root, &["add", "t.md"]);
    let index = fs::read(parent.join(".git/index")).unwrap();
    let ignore = f.root.join(".gitignore");
    fs::write(&ignore, "# 로컬\r\nold").unwrap();
    let app = Workspace::default();
    f.open(&app);
    let v = f.open(&app);
    assert_eq!(
        fs::read_to_string(&ignore).unwrap(),
        "# 로컬\r\nold\r\n/.gamerules/personal/\r\n"
    );
    fs::write(&ignore, "# restored\n").unwrap();
    save(&app, &v, json!({"workspace":sheet(34)})).unwrap();
    save(&app, &v, json!({"appZoom":130})).unwrap();
    save(&app, &v, json!({"keybindings":[{"command":"-tab.close"}]})).unwrap();
    git(
        &f.root,
        &["check-ignore", "-q", ".gamerules/personal/workspace.json"],
    );
    let reread = personal(&f.open(&app));
    assert_eq!(reread["workspace"], sheet(34));
    assert_eq!(reread["appZoom"], 130);
    assert_eq!(reread["keybindings"], json!([{"command":"-tab.close"}]));
    assert_eq!(fs::read(parent.join(".git/index")).unwrap(), index);
    assert_eq!(fs::read(parent.join(".gitignore")).unwrap(), b"# team\n");
    assert_eq!(
        fs::read_to_string(f.root.join("t.md")).unwrap(),
        "---\n종류: 노드\nID: t\n이름: 터빈\n---\n"
    );
}

#[test]
fn tracked_before_first_commit_switches_all_values_to_pc_permanently() {
    let f = Fixture::new();
    git(&f.root, &["init", "-q"]);
    let app = Workspace::default();
    let v = f.open(&app);
    save(&app, &v, json!({"appZoom":120})).unwrap();
    save(&app, &v, json!({"workspace":sheet(1)})).unwrap();
    let favorites = folder(&f.data(), &f.id.to_string()).join("favorites.json");
    fs::write(&favorites, "[]").unwrap();
    git(&f.root, &["add", "-f", ".gamerules/personal"]);
    let index = fs::read(f.root.join(".git/index")).unwrap();
    let status = save(&app, &v, json!({"workspace":sheet(2)})).unwrap();
    assert!(status["notice"].as_str().unwrap().contains("추적"));
    assert!(status["notice"]
        .as_str()
        .unwrap()
        .contains(".gamerules/personal"));
    assert_eq!(fs::read(f.root.join(".git/index")).unwrap(), index);
    assert_eq!(fs::read(favorites).unwrap(), b"[]");
    assert_eq!(read(&f.data().join("workspace.json")), sheet(1));
    assert_eq!(read(&f.local().join("workspace.json")), sheet(2));
    git(
        &f.root,
        &["rm", "-r", "--cached", "-q", ".gamerules/personal"],
    );
    let restored = personal(&f.open(&app));
    assert_eq!(restored["workspace"], sheet(2));
    assert_eq!(restored["appZoom"], 120);
}

fn read(path: &Path) -> Value {
    serde_json::from_slice(&fs::read(path).unwrap()).unwrap()
}

#[test]
fn explicit_reinclude_or_unwritable_location_never_receives_personal_bytes() {
    for reason in ["negation", "unwritable", "both", "tracked"] {
        let f = Fixture::new();
        let ignore = f.root.join(".gitignore");
        if reason == "negation" {
            git(&f.root, &["init", "-q"]);
            fs::write(&ignore, "# local\n!/.gamerules/personal/\n").unwrap();
        } else if reason == "tracked" {
            git(&f.root, &["init", "-q"]);
            fs::write(
                folder(&f.data(), &f.id.to_string()).join("favorites.json"),
                "[]",
            )
            .unwrap();
            git(&f.root, &["add", ".gamerules/personal"]);
        } else {
            fs::create_dir(&ignore).unwrap();
        }
        if reason == "both" {
            fs::write(f.local(), "occupied").unwrap();
        }
        let app = Workspace::default();
        let v = f.open(&app);
        assert!(personal(&v)["notice"].as_str().unwrap().contains("PC"));
        let result = save(&app, &v, json!({"workspace":sheet(20)}));
        if reason == "both" {
            assert!(result.is_err());
            assert_eq!(fs::read(f.local()).unwrap(), b"occupied");
            fs::remove_file(f.local()).unwrap();
            save(&app, &v, json!({"workspace":sheet(20)})).unwrap();
        } else {
            result.unwrap();
        }
        assert!(!f.data().join("workspace.json").exists());
        assert_eq!(read(&f.local().join("workspace.json")), sheet(20));
        if reason == "negation" {
            assert_eq!(
                fs::read_to_string(&ignore).unwrap(),
                "# local\n!/.gamerules/personal/\n"
            );
        }
    }
}

#[test]
fn damaged_unknown_or_externally_changed_state_is_preserved() {
    let f = Fixture::new();
    let app = Workspace::default();
    let v = f.open(&app);
    save(&app, &v, json!({"appZoom":150})).unwrap();
    let path = f.data().join("workspace.json");
    let mut huge = sheet(8);
    huge["board"]["camera"]["z"] = json!(99);
    for bad in [
        "{".to_owned(),
        "{\"version\":9}".to_owned(),
        huge.to_string(),
    ] {
        fs::write(&path, &bad).unwrap();
        let v = f.open(&app);
        assert!(personal(&v)["workspace"].is_null());
        assert!(personal(&v)["notice"].as_str().unwrap().contains("복구"));
        assert_eq!(personal(&v)["appZoom"], 150);
        assert!(save(&app, &v, json!({"workspace":sheet(30)})).is_err());
        assert_eq!(fs::read_to_string(&path).unwrap(), bad);
    }
    fs::write(&path, sheet(5).to_string()).unwrap();
    let v = f.open(&app);
    fs::write(&path, sheet(9).to_string()).unwrap();
    assert!(save(&app, &v, json!({"workspace":sheet(6)})).is_err());
    assert_eq!(read(&path), sheet(9));
    assert!(!f.local().join("workspace.json").exists());
    assert!(save(&app, &v, json!({"appZoom":101})).is_err());
    let mut extra = sheet(12);
    extra["sessionId"] = json!("untrusted");
    assert!(save(&app, &v, json!({"workspace":extra})).is_err());
}

#[test]
fn restart_obeys_commit_marker_in_both_locations_even_for_first_save() {
    use crate::personal::transaction::interrupt;
    for local in [false, true] {
        for previous in [true, false] {
            for stage in ["replaced", "committed", "error"] {
                let f = Fixture::new();
                if local {
                    fs::create_dir(f.root.join(".gitignore")).unwrap();
                }
                let app = Workspace::default();
                let v = f.open(&app);
                if previous {
                    save(&app, &v, json!({"workspace":sheet(1)})).unwrap();
                }
                interrupt(stage);
                let result = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
                    save(&app, &v, json!({"workspace":sheet(2)}))
                }));
                if stage == "error" {
                    assert!(result.unwrap().is_err());
                    let path = if local { f.local() } else { f.data() }.join("workspace.json");
                    assert_eq!(path.exists(), previous);
                    if previous {
                        assert_eq!(read(&path), sheet(1));
                    }
                } else {
                    assert!(result.is_err());
                }
                drop(app);
                let app = Workspace::default();
                let v = f.open(&app);
                let expected = if stage == "committed" {
                    sheet(2)
                } else if previous {
                    sheet(1)
                } else {
                    Value::Null
                };
                assert_eq!(
                    personal(&v)["workspace"],
                    expected,
                    "{stage} local={local} prev={previous}"
                );
                if stage == "replaced" {
                    assert!(personal(&v)["notice"].as_str().unwrap().contains("복구"));
                }
                assert_eq!(personal(&f.open(&app))["workspace"], expected);
            }
        }
    }
}

#[test]
fn interrupted_write_never_overwrites_a_conflict_or_spills_to_pc() {
    use crate::personal::transaction::interrupt;
    for cause in ["external", "committed", "tracked", "damaged"] {
        let f = Fixture::new();
        if cause == "tracked" {
            git(&f.root, &["init", "-q"]);
        }
        let app = Workspace::default();
        let v = f.open(&app);
        save(&app, &v, json!({"workspace":sheet(10)})).unwrap();
        interrupt(if cause == "committed" {
            "committed"
        } else {
            "replaced"
        });
        assert!(
            std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| save(
                &app,
                &v,
                json!({"workspace":sheet(20)})
            )))
            .is_err()
        );
        drop(app);
        let pending = f.data().join(".pending.json");
        let target = f.data().join("workspace.json");
        match cause {
            "tracked" => {
                git(
                    &f.root,
                    &["add", "-f", ".gamerules/personal/workspace.json"],
                );
            }
            "damaged" => fs::write(&pending, "{").unwrap(),
            _ => fs::write(&target, sheet(17).to_string()).unwrap(),
        }
        let before = fs::read(&target).unwrap();
        let app = Workspace::default();
        let v = f.open(&app);
        assert!(personal(&v)["workspace"].is_null());
        assert!(personal(&v)["notice"]
            .as_str()
            .unwrap()
            .contains("설정 복구 필요"));
        assert!(save(&app, &v, json!({"workspace":sheet(99)})).is_err());
        assert_eq!(fs::read(target).unwrap(), before);
        assert!(pending.is_file());
        assert!(!f.local().exists());
    }
}

#[test]
fn missing_root_and_foreign_profile_are_never_claimed() {
    let f = Fixture::new();
    let app = Workspace::default();
    let v = f.open(&app);
    save(&app, &v, json!({"workspace":sheet(5)})).unwrap();
    assert_eq!(
        fs::read_to_string(f.root.join(".gitignore")).unwrap(),
        "/.gamerules/personal/\n"
    );
    assert!(!f.root.join(".git").exists());
    let other = Uuid::new_v4();
    let profile = folder(f._temp.path(), &format!("profiles/{other}"));
    let copy = app
        .select_registered(f.root.clone(), other, &profile)
        .unwrap();
    assert!(personal(&copy)["workspace"].is_null());
    assert!(save(&app, &copy, json!({"workspace":sheet(10)})).is_err());
    assert_eq!(read(&f.data().join("workspace.json")), sheet(5));
    let missing = f.root.join("unknown");
    assert!(app.select_registered(missing.clone(), f.id, &f.pc).is_err());
    assert!(!missing.exists());
}

#[test]
fn main_and_bound_reader_receive_only_their_profile_keybindings() {
    let f = Fixture::new();
    fs::write(
        f.root.join("t.md"),
        "---\n종류: 노드\n이름: 터빈\nID: t\n---",
    )
    .unwrap();
    let app = Workspace::default();
    let keys = json!([{"command":"-tab.close"}]);
    save(&app, &f.open(&app), json!({"keybindings":keys})).unwrap();
    let v = f.open(&app);
    assert_eq!(serde_json::to_value(&v).unwrap()["keybindings"], keys);
    let state = app.current.lock().unwrap();
    let detail = serde_json::to_value(state.as_ref().unwrap().detail("t").unwrap()).unwrap();
    assert_eq!(detail["keybindings"], keys);
    assert!(detail.get("workspace").is_none());
    assert!(detail.get("personal").is_none());
}

#[test]
fn unavailable_private_destination_and_tracked_unowned_file_use_pc_without_adoption() {
    for tracked in [true, false] {
        let f = Fixture::new();
        let original = if tracked {
            git(&f.root, &["init", "-q"]);
            let path = folder(&f.root, ".gamerules/personal").join("workspace.json");
            fs::write(&path, sheet(47).to_string()).unwrap();
            git(&f.root, &["add", ".gamerules/personal"]);
            path
        } else {
            fs::create_dir(f.root.join(".gamerules")).unwrap();
            fs::write(f.data(), "occupied").unwrap();
            f.data()
        };
        let bytes = fs::read(&original).unwrap();
        let app = Workspace::default();
        let v = f.open(&app);
        assert!(personal(&v)["notice"].as_str().unwrap().contains("PC"));
        assert!(personal(&v)["workspace"].is_null());
        save(&app, &v, json!({"workspace":sheet(48)})).unwrap();
        assert_eq!(personal(&f.open(&app))["workspace"], sheet(48));
        assert_eq!(fs::read(original).unwrap(), bytes);
    }
}

#[test]
fn retry_after_repair_rechecks_the_journal_first() {
    use crate::personal::transaction::interrupt;
    let f = Fixture::new();
    let app = Workspace::default();
    let v = f.open(&app);
    save(&app, &v, json!({"workspace":sheet(10)})).unwrap();
    interrupt("replaced");
    assert!(
        std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| save(
            &app,
            &v,
            json!({"workspace":sheet(20)})
        )))
        .is_err()
    );
    drop(app);
    let target = f.data().join("workspace.json");
    let prepared = fs::read(&target).unwrap();
    fs::write(&target, "conflict").unwrap();
    let app = Workspace::default();
    let v = f.open(&app);
    assert!(save(&app, &v, json!({"workspace":sheet(30)})).is_err());
    assert_eq!(fs::read(&target).unwrap(), b"conflict");
    fs::write(&target, prepared).unwrap();
    save(&app, &v, json!({"workspace":sheet(40)})).unwrap();
    assert_eq!(read(&target), sheet(40));
    assert!(!f.data().join(".pending.json").exists());
}

#[test]
fn read_only_rules_and_personal_file_and_new_directory_at_same_path() {
    let f = Fixture::new();
    let app = Workspace::default();
    let v = f.open(&app);
    let ignore = f.root.join(".gitignore");
    fn protect(path: &Path) {
        let mut perms = fs::metadata(path).unwrap().permissions();
        perms.set_readonly(true);
        fs::set_permissions(path, perms).unwrap();
    }
    protect(&ignore);
    save(&app, &v, json!({"workspace":sheet(3)})).unwrap();
    let path = f.data().join("workspace.json");
    protect(&path);
    save(&app, &v, json!({"workspace":sheet(4)})).unwrap();
    assert_eq!(read(&path), sheet(3));
    assert_eq!(read(&f.local().join("workspace.json")), sheet(4));
    drop(app);
    fs::rename(&f.root, f.root.with_file_name("old")).unwrap();
    fs::create_dir(&f.root).unwrap();
    let app = Workspace::default();
    let v = f.open(&app);
    assert!(personal(&v)["workspace"].is_null());
    assert!(save(&app, &v, json!({"workspace":sheet(5)})).is_err());
    assert_eq!(read(&f.local().join("workspace.json")), sheet(4));
    assert!(!f.data().exists());
}

#[test]
fn registered_entry_checks_scope_and_profile_before_writing() {
    let f = Fixture::new();
    let app = Workspace::default();
    let id = f.id.to_string();
    let scope = f.root.parent().unwrap().as_os_str();
    for (root, profile) in [
        (f.root.parent().unwrap(), id.as_str()),
        (&f.root, "../x"),
        (&f.root, &Uuid::new_v4().to_string()),
    ] {
        assert!(app
            .select_registered_scoped(root.to_owned(), Some(scope), profile, &f.pc)
            .is_err());
    }
    assert!(!f.root.join(".gitignore").exists());
    let v = app
        .select_registered_scoped(f.root.clone(), Some(scope), &id, &f.pc)
        .unwrap();
    save(&app, &v, json!({"workspace":sheet(14)})).unwrap();
    assert_eq!(read(&f.data().join("workspace.json")), sheet(14));
}

#[test]
fn nested_git_never_exposes_personal_state() {
    for nested in [".gamerules", ".gamerules/personal"] {
        let f = Fixture::new();
        let nested = folder(&f.root, nested);
        git(&nested, &["init", "-q"]);
        let app = Workspace::default();
        let v = f.open(&app);
        save(&app, &v, json!({"workspace":sheet(72)})).unwrap();
        assert!(!f.data().join("workspace.json").exists());
        assert!(personal(&v)["notice"].as_str().unwrap().contains("Git"));
        assert_eq!(read(&f.local().join("workspace.json")), sheet(72));
        assert!(!nested.join(".git/index").exists());
    }
}

#[test]
fn retry_after_removing_a_damaged_file_preserves_siblings() {
    let f = Fixture::new();
    let app = Workspace::default();
    save(&app, &f.open(&app), json!({"appZoom":130})).unwrap();
    let target = f.data().join("workspace.json");
    fs::write(&target, "corrupt").unwrap();
    let v = f.open(&app);
    assert!(save(&app, &v, json!({"workspace":sheet(5)})).is_err());
    let backup = f.data().join("damaged");
    fs::rename(&target, &backup).unwrap();
    let result = save(&app, &v, json!({"workspace":sheet(7)})).unwrap();
    assert!(!result["notice"].as_str().unwrap().contains("복구 필요"));
    assert_eq!(fs::read(&backup).unwrap(), b"corrupt");
    assert_eq!(read(&target), sheet(7));
    assert_eq!(personal(&f.open(&app))["appZoom"], 130);
}

#[test]
fn retry_same_store_recovers_before_next_write() {
    use crate::personal::{transaction::interrupt, Store};
    let f = Fixture::new();
    let mut store = Store::installed(&f.root, f.id, &f.pc);
    let change = |x| serde_json::from_value(json!({"workspace":sheet(x)})).unwrap();
    store.save(change(1)).unwrap();
    interrupt("replaced");
    assert!(
        std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| store.save(change(2)))).is_err()
    );
    assert!(f.data().join(".pending.json").exists());
    store.save(change(3)).unwrap();
    assert_eq!(read(&f.data().join("workspace.json")), sheet(3));
    assert!(!f.data().join(".pending.json").exists());
}

#[test]
fn refresh_never_indexes_a_replacement_folder() {
    let f = Fixture::new();
    fs::write(
        f.root.join("t.md"),
        "---\n종류: 노드\nID: t\n이름: 터빈\n---",
    )
    .unwrap();
    let app = Workspace::default();
    let v = f.open(&app);
    save(&app, &v, json!({"workspace":sheet(33)})).unwrap();
    let mut current = app.current.lock().unwrap();
    let live = current.as_mut().unwrap();
    live.watcher = None;
    fs::rename(&f.root, f.root.with_file_name("이전")).unwrap();
    fs::create_dir(&f.root).unwrap();
    let original = "---\n종류: 노드\n이름: 새 원본\n---";
    let doc = f.root.join("new.md");
    fs::write(&doc, original).unwrap();
    assert!(live.update().is_err());
    assert!(live.unavailable);
    assert!(live.detail("t").is_err());
    assert_eq!(fs::read_to_string(doc).unwrap(), original);
    assert!(!f.root.join(".gitignore").exists());
}

#[test]
fn machine_profile_is_never_a_source_folder() {
    let t = TempDir::new().unwrap();
    let root = folder(t.path(), "GameRules");
    let id = Uuid::new_v4();
    let private = folder(&root, &format!("profiles/{id}/personal"));
    let original = "---\n종류: 노드\n이름: 개인\n---";
    fs::write(private.join("p.md"), original).unwrap();
    fs::write(private.join("p.png"), "secret").unwrap();
    fs::write(
        root.join("t.md"),
        format!("---\n종류: 노드\nID: t\n이름: 터빈\n---\n![x](profiles/{id}/personal/p.png)"),
    )
    .unwrap();
    let data = Folder::new(root).unwrap();
    assert_eq!(data.catalog.docs.len(), 1);
    assert!(!data.detail("t").unwrap().html.contains("data:image"));
    assert!(Folder::new(private.clone()).is_err());
    assert_eq!(fs::read_to_string(private.join("p.md")).unwrap(), original);
}

#[test]
fn a_last_moment_external_publication_survives() {
    use crate::personal::transaction::interrupt;
    let f = Fixture::new();
    let app = Workspace::default();
    let v = f.open(&app);
    save(&app, &v, json!({"workspace":sheet(10)})).unwrap();
    interrupt("external");
    assert!(save(&app, &v, json!({"workspace":sheet(20)})).is_err());
    assert_eq!(
        fs::read(f.data().join("workspace.json")).unwrap(),
        b"external"
    );
    assert!(f.data().join(".pending.json").is_file());
    assert!(!f.local().exists());
}

#[test]
fn interruption_after_staging_the_original_restores_it() {
    use crate::personal::transaction::interrupt;
    let f = Fixture::new();
    let app = Workspace::default();
    let v = f.open(&app);
    save(&app, &v, json!({"workspace":sheet(10)})).unwrap();
    interrupt("staged");
    assert!(
        std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| save(
            &app,
            &v,
            json!({"workspace":sheet(20)})
        )))
        .is_err()
    );
    drop(app);
    let app = Workspace::default();
    assert_eq!(personal(&f.open(&app))["workspace"], sheet(10));
    assert_eq!(read(&f.data().join("workspace.json")), sheet(10));
    assert_eq!(fs::read_dir(f.data()).unwrap().count(), 2);
}

#[test]
fn an_interrupted_ignore_edit_keeps_all_prior_rules_in_place() {
    use crate::personal::transaction::interrupt;
    let f = Fixture::new();
    let ignore = f.root.join(".gitignore");
    let before = "# existing\r\nprivate/\r\n*.bak";
    fs::write(&ignore, before).unwrap();
    interrupt("ignore");
    assert!(std::panic::catch_unwind(std::panic::AssertUnwindSafe(
        || f.open(&Workspace::default())
    ))
    .is_err());
    assert_eq!(fs::read_to_string(&ignore).unwrap(), before);
    assert!(!f.data().exists());
    f.open(&Workspace::default());
    assert_eq!(
        fs::read_to_string(&ignore).unwrap(),
        format!("{before}\r\n/.gamerules/personal/\r\n")
    );
}

#[test]
fn a_hardlinked_ignore_file_cannot_edit_the_source() {
    let f = Fixture::new();
    let source = f.root.join("notes.md");
    fs::write(&source, "# note").unwrap();
    fs::hard_link(&source, f.root.join(".gitignore")).unwrap();
    let app = Workspace::default();
    let v = f.open(&app);
    save(&app, &v, json!({"workspace":sheet(10)})).unwrap();
    assert_eq!(fs::read_to_string(source).unwrap(), "# note");
    assert_eq!(
        fs::read_to_string(f.root.join(".gitignore")).unwrap(),
        "# note"
    );
    assert_eq!(read(&f.local().join("workspace.json")), sheet(10));
}

#[test]
fn workspace_view_exposes_only_the_immediate_parent_alongside_the_folder_name() {
    let tmp = TempDir::new().unwrap();
    let app = Workspace::default();
    for parent in ["examples", "다른 예시"] {
        let path = folder(tmp.path(), &format!("비공개/{parent}/발전 설비 예시"));
        let view = serde_json::to_value(app.select(path).unwrap()).unwrap();
        assert_eq!(view["folder"], "발전 설비 예시");
        assert_eq!(view["folderParent"], parent);
        assert!(!view.to_string().contains("비공개"));
    }
}

#[test]
fn change_picker_starts_at_the_last_successfully_opened_folder() {
    let tmp = TempDir::new().unwrap();
    let a = folder(tmp.path(), "발전 설비 A");
    let b = folder(tmp.path(), "발전 설비 B");
    let app = Workspace::default();
    let peer = Workspace::default();
    assert_eq!(app.picker_start(None), None);
    app.select(a.clone()).unwrap();
    assert_eq!(app.picker_start(None), Some(a.clone()));
    assert!(app.select(tmp.path().join("없는 폴더")).is_err());
    assert_eq!(app.picker_start(None), Some(a.clone()));
    app.select(b.clone()).unwrap();
    assert_eq!(app.picker_start(None), Some(b));
    assert_eq!(peer.picker_start(None), None);
    peer.select(a.clone()).unwrap();
    assert_eq!(peer.picker_start(None), Some(a));
}

#[test]
fn change_picker_never_suggests_an_outside_or_replaced_folder() {
    let f = Fixture::new();
    let app = Workspace::default();
    f.open(&app);
    let scope = f.root.parent().unwrap().as_os_str();
    assert_eq!(app.picker_start(Some(scope)), Some(f.root.clone()));
    assert_eq!(app.picker_start(Some(f.pc.as_os_str())), None);
    app.current.lock().unwrap().as_mut().unwrap().watcher = None;
    fs::rename(&f.root, f.root.with_file_name("옮긴 폴더")).unwrap();
    assert_eq!(app.picker_start(None), None);
    assert!(!f.root.exists());
    fs::create_dir(&f.root).unwrap();
    assert_eq!(app.picker_start(None), None);
}

#[test]
fn picker_restart_records_only_the_last_success_outside_the_data_folder() {
    let tmp = TempDir::new().unwrap();
    let a = folder(tmp.path(), "발전 설비 A");
    let b = folder(tmp.path(), "발전 설비 B");
    let data = folder(tmp.path(), "A/.harness/dev/appdata");
    let saved = folder(&data, "config").join("last-folder.json");
    let peer = folder(tmp.path(), "B/.harness/dev/appdata/config");
    let app = Workspace::default();
    app.select_development(a.clone(), &data).unwrap();
    assert!(
        saved.is_file(),
        "a successful open must survive process exit"
    );
    assert_eq!(read(&saved)["path"], json!(a));
    app.select_development(b.clone(), &data).unwrap();
    let before = fs::read(&saved).unwrap();
    assert!(app
        .select_development(tmp.path().join("사라짐"), &data)
        .is_err());
    drop(app);
    assert_eq!(fs::read(&saved).unwrap(), before);
    assert_eq!(read(&saved)["path"], json!(b));
    assert_eq!(fs::read_dir(peer).unwrap().count(), 0);
    assert_eq!(fs::read_dir(a).unwrap().count(), 0);
    assert_eq!(fs::read_dir(b).unwrap().count(), 0);
}

#[test]
fn picker_restart_suggests_the_saved_folder_without_opening_it() {
    let tmp = TempDir::new().unwrap();
    let data = folder(tmp.path(), "A/.harness/dev/appdata");
    let config = folder(&data, "config");
    let peer = folder(tmp.path(), "B/.harness/dev/appdata/config");
    let a = folder(tmp.path(), "예제/발전 설비 A");
    let b = folder(tmp.path(), "예제/발전 설비 B");
    let app = Workspace::default();
    app.select_development(a, &data).unwrap();
    app.select_development(b.clone(), &data).unwrap();
    drop(app);
    let fresh = Workspace::default();
    let scope = b.parent().unwrap().as_os_str();
    let saved = config.join("last-folder.json");
    let before = fs::read(&saved).unwrap();
    let note = b.join("new.md");
    let original = "---\n종류: 노드\n이름: 새 노드\n---\n";
    fs::write(&note, original).unwrap();
    for _ in 0..2 {
        assert_eq!(fresh.picker_location(None, Some(&config)), Some(b.clone()));
        assert_eq!(
            fresh.picker_location(Some(scope), Some(&config)),
            Some(b.clone())
        );
    }
    assert!(fresh.current.lock().unwrap().is_none());
    assert_eq!(fs::read_to_string(note).unwrap(), original);
    assert_eq!(fs::read(&saved).unwrap(), before);
    assert_eq!(fresh.picker_location(None, Some(&peer)), None);
    assert_eq!(
        fresh.picker_location(Some(peer.as_os_str()), Some(&config)),
        None
    );
    fs::rename(&b, b.with_file_name("이동")).unwrap();
    assert_eq!(fresh.picker_location(None, Some(&config)), None);
    assert!(!b.exists());
    fs::create_dir(&b).unwrap();
    assert_eq!(fresh.picker_location(None, Some(&config)), None);
}

#[test]
fn picker_restart_ignores_corruption_and_keeps_the_live_folder_on_write_failure() {
    let tmp = TempDir::new().unwrap();
    let data = folder(tmp.path(), "A/.harness/dev/appdata");
    let config = folder(&data, "config");
    let saved = config.join("last-folder.json");
    let app = Workspace::default();
    for bad in ["{", r#"{"path":"..","identity":"bogus"}"#] {
        fs::write(&saved, bad).unwrap();
        assert_eq!(app.picker_location(None, Some(&config)), None);
        assert_eq!(fs::read_to_string(&saved).unwrap(), bad);
    }
    fs::remove_file(&saved).unwrap();
    fs::create_dir(&saved).unwrap();
    let a = folder(tmp.path(), "발전 설비 A");
    app.select_development(a.clone(), &data).unwrap();
    assert_eq!(app.picker_location(None, Some(&config)), Some(a));
    assert!(saved.is_dir());
}

#[test]
fn picker_restart_first_use_of_a_native_app_local_directory() {
    let tmp = TempDir::new().unwrap();
    let local = tmp.path().join("app-local");
    let root = folder(tmp.path(), "발전 설비");
    let app = Workspace::default();
    assert_eq!(app.picker_location(None, Some(&local)), None);
    assert!(!local.exists());
    assert!(app
        .open(tmp.path().join("missing"), Some(&local), |_| None)
        .is_err());
    assert!(!local.exists());
    app.open(root.clone(), Some(&local), |_| None).unwrap();
    drop(app);
    let fresh = Workspace::default();
    assert_eq!(fresh.picker_location(None, Some(&local)), Some(root));
    assert!(fresh.current.lock().unwrap().is_none());
}

#[test]
fn f13_appearance_roundtrip_and_validation_preserve_other_settings() {
    let f = Fixture::new();
    let dev = folder(f._temp.path(), "A/.harness/dev/appdata");
    let app = Workspace::default();
    let view = app.select_development(f.root.clone(), &dev).unwrap();
    let appearance = json!({"theme":"dark","font":"Gulim","size":18,"snapDistance":45});
    assert_eq!(personal(&view)["appearance"]["snapDistance"], 12);
    save(&app, &view, json!({"appearance":appearance})).unwrap();
    for (field, bad) in [("theme",json!("custom")), ("font",json!("path")), ("size",json!(15)),
        ("size",json!(40)),("snapDistance",json!(0)),("snapDistance",json!(101))] {
        let mut invalid = appearance.clone();
        invalid[field] = bad;
        assert!(save(&app, &view, json!({"appearance":invalid})).is_err());
    }
    let reopened = app.select_development(f.root.clone(), &dev).unwrap();
    assert_eq!(personal(&reopened)["appearance"], appearance);
    assert!(!f.data().exists());
    let installed = f.open(&app);
    save(&app, &installed, json!({"appZoom":130})).unwrap();
    save(&app, &installed, json!({"appearance":appearance})).unwrap();
    assert_eq!(personal(&f.open(&app))["appZoom"], 130);
    let again = f.open(&app);
    save(&app, &again, json!({"appZoom":140})).unwrap();
    assert_eq!(personal(&f.open(&app))["appearance"], appearance);
}

#[test]
fn f13_import_is_scoped_and_preserves_workspace() {
    let a = Fixture::new();
    let b = Fixture::new();
    let app = Workspace::default();
    let first = a.open(&app);
    let appearance = json!({"theme":"dark","font":"Gulim","size":18,"snapDistance":45,"tray":true,"snapping":false});
    let theme = json!({"theme":"file-1","palette":"teal","highlight":"2","files":[{"name":"문서","css":"h1 {color: blue}"}]});
    let keys = json!([{"command":"app.zoomIn","key":"F8"}]);
    save(&app,&first,json!({"appearance":appearance})).unwrap();
    save(&app,&first,json!({"documentTheme":theme})).unwrap();
    save(&app,&first,json!({"appZoom":120})).unwrap();
    save(&app,&first,json!({"keybindings":keys})).unwrap();
    let second = b.open(&app);
    save(&app,&second,json!({"workspace":sheet(22)})).unwrap();
    assert!(app.import_settings(&first.project).is_err());
    app.import_settings(&second.project).unwrap();
    let saved = personal(&b.open(&app));
    assert_eq!(saved["workspace"],sheet(22));
    assert_eq!(saved["appearance"],appearance);
    assert_eq!(saved["documentTheme"],theme);
    assert_eq!(saved["keybindings"],keys);
    assert_eq!(saved["appZoom"],120);
    assert_eq!(personal(&a.open(&app))["workspace"],Value::Null);
}

#[test]
fn f13_installed_settings_never_share_workspace() {
    let t = TempDir::new().unwrap();
    let run = crate::sessions::Session::start(&t.path().join("GameRules"), None).unwrap();
    let app = Workspace::default();
    let open = |name| {
        let root = folder(t.path(), name);
        let target = crate::sessions::FolderRef::capture(&root).unwrap();
        app.select_installed(target, None, Some(&run.session)).unwrap()
    };
    let a = open("A");
    assert_eq!(personal(&a)["settingsOnly"],true);
    save(&app,&a,json!({"appZoom":140})).unwrap();
    let theme = json!({"theme":"blue-topaz","palette":"teal","highlight":"2","files":[]});
    save(&app,&a,json!({"documentTheme":theme})).unwrap();
    assert!(save(&app,&a,json!({"workspace":sheet(17)})).is_err());
    assert_eq!(personal(&open("A"))["documentTheme"],theme);
    let b = open("B");
    assert_eq!(personal(&b)["previousFolder"],"A");
    let canvases = json!({"version":1,"folders":[],"items":[{"id":"t","parent":"","name":"설비","view":sheet(10)}]});
    save(&app,&b,json!({"canvases":canvases})).unwrap();
    app.import_settings(&b.project).unwrap();
    let reopened = personal(&open("B"));
    assert_eq!(reopened["appZoom"],140);
    assert_eq!(reopened["documentTheme"],theme);
    assert_eq!(reopened["canvases"],canvases);
    assert!(!t.path().join("A/.gamerules").exists());
    assert!(!t.path().join("B/.gamerules").exists());
}

#[test]
fn f13_parallel_installed_zoom_preserves_peer_settings() {
    let tmp = TempDir::new().unwrap();
    let base = folder(tmp.path(), "GameRules");
    let root = folder(tmp.path(), "공통");
    let mut a = personal::Store::local_settings(&root, &base).unwrap();
    let mut b = personal::Store::local_settings(&root, &base).unwrap();
    let appearance = json!({"theme":"dark","font":"Gulim","size":18,"snapDistance":45});
    a.save(personal::Change::AppZoom(200)).unwrap();
    b.save(personal::Change::AppZoom(200)).unwrap();
    a.save(serde_json::from_value(json!({"appearance":appearance})).unwrap()).unwrap();
    b.save(personal::Change::AppZoom(100)).unwrap();
    a.save(personal::Change::AppZoom(50)).unwrap();
    let saved = personal::Store::local_settings(&root, &base).unwrap().view();
    assert_eq!(saved["appZoom"], 50);
    assert_eq!(saved["appearance"], appearance);
    let file = base.join("folder-settings").join(personal::identity(&root).unwrap()).join("settings.json");
    fs::write(&file, "invalid").unwrap();
    assert!(b.save(personal::Change::AppZoom(120)).is_err());
    assert_eq!(fs::read_to_string(file).unwrap(), "invalid");
}
