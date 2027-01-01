use crate::{
    api,
    workspace::{
        control::{Service, Ui},
        Workspace,
    },
};
use serde_json::{json, Value};
use std::{cell::Cell, fs, path::PathBuf};
use uuid::Uuid;

#[derive(Default)]
struct Surface(Cell<usize>);
impl Ui for Surface {
    fn call(&self, command: &str, args: &Value, _project: Option<&str>) -> Result<Value, String> {
        match command {
            "state" => Ok(json!({"sheetId":"main","selected":[],"windows":["main"]})),
            "document.open" => {
                self.0.set(self.0.get() + 1);
                Ok(
                    json!({"applied":true,"windowId":"reader-1","documentId":args["documentId"],"line":args["line"],"focused":true,
                        "tabId":args["tabId"],"bodyLine":args["bodyLine"]}),
                )
            }
            "sync" | "flush" => Ok(json!({})),
            _ => Err("UNSUPPORTED_COMMAND".into()),
        }
    }
}
struct Fixture {
    _tmp: tempfile::TempDir,
    root: PathBuf,
    svc: Service,
    ws: Workspace,
    ui: Surface,
    project: String,
}
impl Fixture {
    fn new() -> Self {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().join("project");
        fs::create_dir(&root).unwrap();
        let data =
            PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../docs/examples/발전 설비 예시");
        for entry in walkdir::WalkDir::new(&data) {
            let f = entry.unwrap();
            if f.file_type().is_file() {
                let p = root.join(f.path().strip_prefix(&data).unwrap());
                fs::create_dir_all(p.parent().unwrap()).unwrap();
                fs::copy(f.path(), p).unwrap();
            }
        }
        let ws = Workspace::default();
        let project = serde_json::to_value(ws.select(root.clone()).unwrap()).unwrap()["project"]
            .as_str()
            .unwrap()
            .to_owned();
        let svc = Service::new(
            Uuid::new_v4(),
            tmp.path().join("local"),
            json!({"mode":"prod"}),
        );
        Self {
            _tmp: tmp,
            root,
            svc,
            ws,
            ui: Surface::default(),
            project,
        }
    }
    fn raw(&self, cmd: &str, args: Value) -> Value {
        let mut r = json!({"v":2,"sessionId":self.svc.id.to_string(),"project":self.project,"requestId":Uuid::new_v4().to_string(),"command":cmd,"args":args});
        if api::mutates(cmd) {
            r["ifRevision"] = self.send(self.raw("app.state", json!({})))["revision"].clone();
        }
        r
    }
    fn send(&self, q: Value) -> Value {
        self.svc.handle(&self.ws, &self.ui, q)
    }
    fn run(&self, cmd: &str, args: Value) -> Value {
        let a = self.send(self.raw(cmd, args));
        assert_eq!(a["exitCode"], 0, "{cmd}: {a}");
        a["result"].clone()
    }
    fn version(&self, id: &str) -> Value {
        self.run("data.get", json!({"id":id}))["documentVersion"].clone()
    }
}
#[test]
fn cli_rejects_partial_ids_and_explains_commands() {
    let sid = Uuid::new_v4().to_string();
    let q = api::arguments(&[
        "document.open",
        "--session",
        &sid,
        "--id",
        "open-1",
        "--if-revision",
        "2",
        "--project",
        "abc",
        "--document",
        "c",
        "--line",
        "15",
    ])
    .unwrap();
    assert_eq!(q["args"]["line"], 15);
    assert_eq!(q["sessionId"], sid);
    assert!(api::arguments(&["app.state", "--session", &sid[..8]]).is_err());
    assert!(api::arguments(&["app.state", "--session", &sid, "--session", &sid]).is_err());
    assert!(api::arguments(&["document.open", "--session", &sid, "--document", "c"]).is_err());
    assert_eq!(api::help("document.open").unwrap()["execution"], "direct");
    assert!(api::help("shell.run").is_none());
    let f = Fixture::new();
    let mut empty = f.raw("commands.list", json!({}));
    empty["project"] = Value::Null;
    let reply = f.svc.handle(&Workspace::default(), &f.ui, empty);
    let commands = reply["result"]["commands"].as_array().unwrap();
    for cmd in ["settings.open", "dialog.close", "help.open"] {
        let spec = commands.iter().find(|item| item["id"] == cmd).unwrap();
        assert_eq!(spec["enabled"], true, "{cmd}");
    }
    assert_eq!(api::help("settings.open").unwrap()["effects"]["opensWindow"], true);
    assert!(api::decode(br#"{"v":2,"v":2}"#).is_err());
    assert!(api::decode(&vec![32; 65537]).is_err());
}
#[test]
fn control_targets_and_replays_only_one_run() {
    let f = Fixture::new();
    let mut q = f.raw("document.open", json!({"documentId":"c","line":15}));
    let id = q["requestId"].clone();
    let mut other = q.clone();
    other["sessionId"] = json!(Uuid::new_v4().to_string());
    assert_eq!(f.send(other)["exitCode"], 4);
    let mut bad = q.clone();
    bad["project"] = json!("another");
    assert_eq!(f.send(bad)["exitCode"], 6);
    let r = f.send(q.clone());
    assert_eq!(r["result"]["windowId"], "reader-1", "{r}");
    assert_eq!(r, f.send(q.clone()));
    q["args"]["line"] = json!(16);
    assert_eq!(f.send(q)["error"]["code"], "ID_REUSED");
    assert_eq!(
        f.run("request.get", json!({"targetRequestId":id}))["response"],
        r
    );
    assert_eq!(f.ui.0.get(), 1);
}
#[test]
fn read_and_edit_linked_note_then_restore() {
    let f = Fixture::new();
    let docs = f.run(
        "document.read",
        json!({"documentId":"c","range":"full","includeLinked":true}),
    );
    assert_eq!(docs["documents"].as_array().unwrap().len(), 3);
    let req = json!({"operations":[{"op":"update","id":"supply","documentVersion":f.version("supply"),"appendParagraph":"외부 운송 비용."}]});
    let save = f.run("change.apply", req);
    assert_eq!(save["documentCount"], 1);
    assert_eq!(f.run("verification.get", json!({}))["state"], "complete");
    assert!(
        f.run("document.read", json!({"documentId":"supply"}))["documents"][0]["content"]
            .as_str()
            .unwrap()
            .contains("외부 운송 비용.")
    );
    f.run("change.restore", json!({"changeId":save["changeId"]}));
    assert_eq!(
        docs,
        f.run(
            "document.read",
            json!({"documentId":"c","range":"full","includeLinked":true})
        )
    );
}
#[test]
fn detached_notes_keep_cli_edits_on_physical_sources() {
    let f = Fixture::new();
    let id = Uuid::new_v4().to_string();
    // A single operation list can still migrate a legacy document.
    f.run("change.apply", json!({"operations":[
        {"op":"update","id":"c","documentVersion":f.version("c"),"body":""},
        {"op":"create","id":id,"path":"명제/기본.md","fields":{"종류":"세부문서","이름":"설계","기본대상":"c"},"body":"설명"}
    ]}));
    let host = f.run("data.get", json!({"id":"c"}));
    assert!(host["document"].get("primaryNoteId").is_none());
    assert_eq!(host["document"]["notes"], json!([id,"simulation","supply"]));
    assert_eq!(f.run("document.links",json!({"documentId":id}))["incoming"],json!(["c"]));
    let docs = f.run(
        "document.read",
        json!({"documentId":"c","includeLinked":true}),
    );
    assert_eq!(docs["documents"][0]["content"], "");
    assert_eq!(docs["documents"][1]["documentId"], id);
    assert_eq!(docs["documents"][1]["content"], "설명");
    // Old links to the owner's first body row and direct links to the new
    // note stay valid. Requests beyond the body fail in both address spaces.
    for (target, line) in [("c", 12), (id.as_str(), 7)] {
        let opened=f.run("document.open", json!({"documentId":target,"line":line}));
        assert_eq!(opened["line"],line);
        assert_eq!(opened["bodyLine"], 1);
        if target == "c" {
            assert_eq!(opened["tabId"], id);
        }
        let past=f.send(f.raw("document.open", json!({"documentId":target,"line":line+1})));
        assert_eq!(past["error"]["code"], "TARGET_CHANGED");
    }
    for key in ["body", "appendParagraph"] {
        let req = json!({"operations":[{"op":"update","id":"c",
            "documentVersion":host["documentVersion"],(key):"잘못된 대상"}]});
        let answer = f.send(f.raw("change.apply", req));
        assert_eq!(answer["error"]["code"], "INVALID_REQUEST", "{answer}");
        assert!(answer["error"]["message"].as_str().unwrap().contains(&id));
    }
    f.run(
        "change.apply",
        json!({"operations":[{"op":"update","id":id,
        "documentVersion":f.version(&id),"appendParagraph":"추가 근거"}]}),
    );
    assert_eq!(f.version("c"), host["documentVersion"]);
    let note = f.run("document.read", json!({"documentId":id}));
    assert!(note["documents"][0]["content"]
        .as_str()
        .unwrap()
        .contains("추가 근거"));
    assert_eq!(f.run("verification.get", json!({}))["state"], "complete");
}

#[test]
fn reverse_note_links_are_checked_for_stage_and_restore() {
    let f = Fixture::new();
    let note = |owner: &str, role: &str| {
        let id = Uuid::new_v4().to_string();
        json!({"op":"create","id":id,"path":format!("{id}.md"),"fields":
            {"종류":"세부문서","이름":"기본",(role):owner},"body":"별도 본문"})
    };
    let rejected = |op: Value| {
        let response = f.send(f.raw("change.stage", json!({"operations":[op]})));
        assert_eq!(response["error"]["code"], "BROKEN_REFERENCE", "{response}");
    };
    rejected(note("missing", "추가대상"));
    rejected(note("missing", "기본대상"));
    // A note can own tabs too. Neither spelling of the inverse link
    // suppresses inline content or limits the number of attached files.
    f.run("change.stage", json!({"operations":[note("supply", "기본대상")]}));
    f.run("change.stage", json!({"operations":[note("c", "기본대상")]}));
    let clear = f.run(
        "change.apply",
        json!({"operations":[{"op":"update","id":"c",
        "documentVersion":f.version("c"),"body":""}]}),
    );
    let one = note("c", "기본대상");
    let two = note("c", "기본대상");
    let id = one["id"].as_str().unwrap();
    let added = f.run("change.apply", json!({"operations":[one,two]}));
    let host = f.run("data.get", json!({"id":"c"}));
    assert!(host["document"].get("legacyNoteId").is_none());
    assert_eq!(host["document"]["notes"].as_array().unwrap().len(), 4);
    let line=f.send(f.raw("document.open",json!({"documentId":"c","line":12})));
    assert_eq!(line["error"]["code"],"TARGET_CHANGED");
    rejected(json!({"op":"delete","id":"c","documentVersion":f.version("c")}));
    rejected(json!({"op":"delete","id":"supply","documentVersion":f.version("supply")}));
    // Removing an unshared reverse link leaves no dangling physical edge.
    f.run("change.stage",json!({"operations":[{"op":"delete","id":id,"documentVersion":f.version(id)}]}));
    let undo = json!({"changeId":clear["changeId"]});
    f.run("change.restore", undo);
    assert_eq!(
        f.run("document.read", json!({"documentId":id}))["documents"][0]["content"],
        "별도 본문"
    );
    // Restoring the creation explicitly removes the inverse edge as well.
    f.run("change.restore", json!({"changeId":added["changeId"]}));
    assert_eq!(f.run("document.links",json!({"documentId":"c"}))["notes"],json!(["simulation","supply"]));
    assert!(
        f.run("document.read", json!({"documentId":"c"}))["documents"][0]["content"]
            .as_str()
            .unwrap()
            .contains("경계 사례")
    );
}

#[test]
fn edits_detect_competing_writers_and_invalid_links() {
    let f = Fixture::new();
    let v = f.version("supply");
    let del = f.raw(
        "change.apply",
        json!({"operations":[{"op":"delete","id":"supply","documentVersion":v}]}),
    );
    assert_eq!(f.send(del)["error"]["code"], "BROKEN_REFERENCE");
    let stage=f.run("change.stage",json!({"operations":[{"op":"update","id":"supply","documentVersion":v,"appendParagraph":"AI"}]}));
    let prev = f.run("change.preview", json!({"stageId":stage["stageId"]}));
    let p = f.root.join("자료/석유 공급망 설계.md");
    let mut bytes = fs::read(&p).unwrap();
    bytes.extend_from_slice(b"\nuser");
    fs::write(&p, &bytes).unwrap();
    let r = f.send(f.raw("change.commit", json!({"previewId":prev["previewId"]})));
    assert_eq!(r["exitCode"], 6, "{r}");
    assert_eq!(fs::read(p).unwrap(), bytes);
}
#[test]
fn create_move_delete_and_confine_paths() {
    let f = Fixture::new();
    let id = Uuid::new_v4().to_string();
    let base = json!({"op":"create","id":id,"path":"new.md","fields":{"종류":"세부문서","이름":"설명"},"body":"메모"});
    for invalid in [
        "../out.md",
        ".gamerules/personal/private.md",
        "x.exe",
        "C:/out.md",
        "foo:stream.md",
        "CON.md",
        "x/.git/z.md",
    ] {
        let mut op = base.clone();
        op["path"] = json!(invalid);
        assert_ne!(
            f.send(f.raw("change.apply", json!({"operations":[op]})))["exitCode"],
            0
        );
    }
    f.run("change.apply", json!({"operations":[base]}));
    assert!(f.root.join("new.md").exists());
    f.run("change.apply",json!({"operations":[{"op":"move","id":id,"path":"moved.md","documentVersion":f.version(&id)}]}));
    assert!(!f.root.join("new.md").exists());
    let save = f.run(
        "change.apply",
        json!({"operations":[{"op":"delete","id":id,"documentVersion":f.version(&id)}]}),
    );
    assert!(!f.root.join("moved.md").exists());
    fs::write(f.root.join("moved.md"), "new user file").unwrap();
    assert_eq!(
        f.send(f.raw("change.restore", json!({"changeId":save["changeId"]})))["exitCode"],
        6
    );
}
#[test]
fn replaying_a_create_after_deletion_cannot_revive_the_document() {
    let f = Fixture::new();
    let id = Uuid::new_v4().to_string();
    let create = f.raw(
        "change.apply",
        json!({"operations": [{
            "op": "create", "id": id, "path": "once.md",
            "fields": {"종류": "세부문서", "이름": "설명"}, "body": "메모"
        }]}),
    );
    let receipt = f.send(create.clone());
    assert_eq!(receipt["exitCode"], 0, "{receipt}");
    assert!(receipt["result"]["changeId"].is_string());
    let path = f.root.join("once.md");
    assert!(path.is_file());
    f.run(
        "change.apply",
        json!({"operations": [{
            "op": "delete", "id": id, "documentVersion": f.version(&id)
        }]}),
    );
    assert!(!path.exists());
    let revision = f.send(f.raw("app.state", json!({})))["revision"].clone();
    assert_eq!(f.send(create), receipt);
    assert!(!path.exists());
    assert_eq!(f.send(f.raw("app.state", json!({})))["revision"], revision);
}

#[test]
fn changed_claim_requires_pending_and_current_evidence() {
    let f = Fixture::new();
    let path = f.root.join(".gamerules/verification.json");
    let mut report: Value = serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();
    let doc = f.root.join("명제/출력 상한.md");
    let original = fs::read(&doc).unwrap();
    let run = Uuid::new_v4().to_string();
    let saved=f.run("change.apply",json!({"runId":run,"operations":[
   {"op":"update","id":"c","documentVersion":f.version("c"),"set":{"명제":"새로운 상한은 125 kW다."}},
   {"op":"update","id":"supply","documentVersion":f.version("supply"),"appendParagraph":"설명"}
 ]}));
    assert_eq!(saved["documentCount"], 2);
    assert_eq!(f.run("verification.get", json!({}))["state"], "pending");
    assert!(fs::read_to_string(&doc).unwrap().contains("새로운 상한"));
    report["runId"] = json!(run);
    assert_ne!(
        f.send(f.raw("verification.publish", json!({"runId":run,"report":report})))["exitCode"],
        0
    );
    assert_eq!(f.run("verification.get", json!({}))["state"], "pending");
    let next = Uuid::new_v4().to_string();
    f.run(
        "change.restore",
        json!({"changeId":saved["changeId"],"runId":next}),
    );
    assert_eq!(fs::read(doc).unwrap(), original);
    report["runId"] = json!(next);
    assert_eq!(
        f.run(
            "verification.publish",
            json!({"runId":next,"report":report})
        )["state"],
        "complete"
    );
    let get = f.run("verification.get", json!({}));
    assert_eq!(get["issues"][0]["targets"][0], "c");
    assert_eq!(get["runId"], next);
}
#[test]
fn plan_resumes_and_blocks_wrong_steps() {
    let f = Fixture::new();
    let plan = f.raw(
        "plan.apply",
        json!({"resolve":{"claim":{"kind":"관계명제","name":"출력 상한","count":1}},"actions":[
 {"command":"document.read","args":{"documentId":{"ref":"claim"}}},
 {"command":"document.open","by":"agent","limit":{"documentId":"c"}}]}),
    );
    let id = plan["requestId"].clone();
    let a = f.send(plan);
    assert_eq!(a["result"]["nextStep"], 2, "{a}");
    let step = json!({"planId":id,"step":2,"action":{"command":"document.open","args":{"documentId":"c"}}});
    let mut wrong = step.clone();
    wrong["step"] = json!(1);
    assert_eq!(f.send(f.raw("plan.step", wrong))["exitCode"], 6);
    assert_eq!(f.run("plan.step", step)["status"], "completed");
    assert_eq!(f.ui.0.get(), 1);
}
#[test]
fn pipe_round_trip_stays_bound_to_server() {
    let tmp = tempfile::tempdir().unwrap();
    let id = Uuid::new_v4();
    let server = crate::pipe::Server::bind(tmp.path(), id, json!({"mode":"prod"})).unwrap();
    let root = tmp.path().to_owned();
    let task = std::thread::spawn(move || {
        crate::pipe::exchange(
            &root,
            id,
            &json!({"sessionId":id.to_string(),"command":"app.state"}),
        )
    });
    server
        .once(|q| json!({"sessionId":q["sessionId"],"echo":q["command"]}))
        .unwrap();
    assert_eq!(task.join().unwrap().unwrap()["echo"], "app.state");
}

#[test]
fn guided_plan_checks_exact_edits_and_recovers_result() {
    let f = Fixture::new();
    let mut actions = json!([
     {"command":"document.read","args":{"documentId":{"ref":"claim"},"includeLinked":true}},
     {"command":"model.export","args":{"scope":"all"}},
     {"command":"change.stage","by":"agent","limit":{"updates":[{"ref":"claim","exact":{"명제":"상한 수정"}},{"ref":"note","body":"append","maxBytes":1024}]}},
     {"command":"change.preview","args":{}},
     {"command":"verification.begin","by":"agent","limit":{"v":2}},
     {"command":"change.commit","by":"agent","limit":{"requirePreviewMatch":true}},
     {"command":"model.export","args":{}}
    ]);
    let req=f.raw("plan.apply",json!({"resolve":{"claim":{"name":"출력 상한"},"note":{"linkedFrom":"claim","name":"석유 공급망 설계"}},"actions":actions.take()}));
    let id = req["requestId"].clone();
    let r = f.send(req.clone());
    assert_eq!(r["result"]["nextStep"], 3, "{r}");
    let send = |step: usize, cmd: &str, args: Value| {
        f.raw(
            "plan.step",
            json!({"planId":id,"step":step,"action":{"command":cmd,"args":args}}),
        )
    };
    let mut update = json!({"operations":[{"op":"update","id":"c","set":{"명제":"다른 값"},"documentVersion":f.version("c")},{"op":"update","id":"supply","appendParagraph":"설명","documentVersion":f.version("supply")}]});
    assert_eq!(
        f.send(send(3, "change.stage", update.clone()))["exitCode"],
        6
    );
    update["operations"][0]["set"]["명제"] = json!("상한 수정");
    let preview = f.send(send(3, "change.stage", update));
    assert_eq!(preview["result"]["nextStep"], 5, "{preview}");
    let key = &preview["result"]["steps"][3]["result"]["previewId"];
    let run = Uuid::new_v4().to_string();
    let begin = f.send(send(5, "verification.begin", json!({"v":2,"runId":run})));
    assert_eq!(begin["result"]["nextStep"], 6, "{begin}");
    let saved = f.send(send(
        6,
        "change.commit",
        json!({"previewId":key,"runId":run}),
    ));
    assert_eq!(
        saved["result"]["steps"][5]["result"]["documentCount"], 2,
        "{saved}"
    );
    assert_eq!(f.send(req)["result"], saved["result"]);
}
#[test]
fn cannot_reuse_a_preview_on_another_project_or_with_replaced_input() {
    let f = Fixture::new();
    let draft=f.run("change.stage",json!({"operations":[{"op":"update","id":"supply","documentVersion":f.version("supply"),"body":"changed"}]}));
    let q = f.raw("change.commit", json!({"previewId":draft["stageId"]}));
    assert_eq!(f.send(q)["exitCode"], 6);
}
#[test]
fn long_documents_replay_pages_and_expire_on_project_switch() {
    let f = Fixture::new();
    let s = "한글".repeat(20000);
    let orig = f.root.join("자료/석유 공급망 설계.md");
    let text = format!("{}\n{s}", fs::read_to_string(&orig).unwrap());
    fs::write(&orig, &text).unwrap();
    f.ws.select(f.root.clone()).unwrap();
    let get = |cmd: &str, args: Value| {
        f.send(json!({"v":2,"sessionId":f.svc.id.to_string(),"requestId":Uuid::new_v4().to_string(),"command":cmd,"args":args}))
    };
    let first = get("document.read", json!({"documentId":"supply"}));
    let cursor = first["result"]["nextCursor"].clone();
    assert!(cursor.is_string());
    let page = get("page.get", json!({"cursor":cursor}));
    assert_eq!(page["exitCode"], 0);
    assert_eq!(
        page["result"],
        get("page.get", json!({"cursor":cursor}))["result"]
    );
    f.ws.select(f.root.clone()).unwrap();
    assert_eq!(get("page.get", json!({"cursor":cursor}))["exitCode"], 6);
}
#[test]
fn cli_start_skips_ordinary_restore_and_keeps_blank_id() {
    let tmp = tempfile::tempdir().unwrap();
    let base = tmp.path().join("local");
    let prior = crate::sessions::Session::start(&base, None).unwrap();
    let folder = crate::sessions::FolderRef::capture(tmp.path()).unwrap();
    prior.session.selected(&folder).unwrap();
    prior.session.finish().unwrap();
    let explicit = crate::sessions::Session::start_mode(&base, None, false).unwrap();
    assert!(explicit.previous.is_none());
    assert_ne!(prior.session.id, explicit.session.id);
    explicit.session.finish().unwrap();
    assert!(crate::sessions::Session::start(&base, None)
        .unwrap()
        .previous
        .is_some());
}

#[test]
fn linked_images_move_in_the_same_reversible_batch() {
    let f = Fixture::new();
    let id = Uuid::new_v4().to_string();
    let picture = "자료/F14.png";
    let data="iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
    let r=f.run("change.apply",json!({"operations":[
   {"op":"create","id":id,"path":"F14.md","fields":{"종류":"세부문서","이름":"그림"},"body":"![설비](자료/F14.png)"},
   {"op":"asset.create","path":picture,"data":data}
 ]}));
    assert_eq!(r["assetCount"], 1);
    let asset = f.run("asset.read", json!({"documentId":id,"path":picture}));
    assert_eq!(asset["data"], data);
    let op =
        json!({"op":"asset.move","path":picture,"to":"자료/after.png","sha256":asset["sha256"]});
    let invalid = f.send(f.raw("change.apply", json!({"operations":[op]})));
    assert_eq!(invalid["error"]["code"], "BROKEN_REFERENCE");
    let saved=f.run("change.apply",json!({"operations":[op,{"op":"update","id":id,"documentVersion":f.version(&id),"body":"![새 그림](자료/after.png)"}]}));
    assert!(!f.root.join(picture).exists());
    f.run("change.restore", json!({"changeId":saved["changeId"]}));
    assert_eq!(
        f.run("asset.read", json!({"documentId":id,"path":picture}))["data"],
        data
    );
}
#[test]
fn a_failed_follow_up_remains_visible_on_the_original_plan() {
    let f = Fixture::new();
    let q=f.raw("plan.apply",json!({"actions":[{"command":"document.open","by":"agent","limit":{"documentId":"absent"}}]}));
    let id = q["requestId"].clone();
    assert_eq!(f.send(q)["result"]["status"], "waitingForAgent");
    let step=f.raw("plan.step",json!({"planId":id,"step":1,"action":{"command":"document.open","args":{"documentId":"absent"}}}));
    assert_eq!(f.send(step)["exitCode"], 6);
    let record = f.run("request.get", json!({"targetRequestId":id}));
    assert_eq!(record["status"], "completed");
    assert_eq!(record["exitCode"], 6);
}
#[test]
fn plan_rejects_foreign_window_and_unknown_step_fields_without_side_effects() {
    let f = Fixture::new();
    let mut q = f.raw(
        "plan.apply",
        json!({"actions":[{"command":"document.open","args":{"documentId":"c"}}]}),
    );
    q["windowId"] = json!("reader-foreign");
    assert_eq!(f.send(q)["exitCode"], 6);
    let q=f.raw("plan.apply",json!({"actions":[{"command":"document.open","sessionId":"unrelated","args":{"documentId":"c"}}]}));
    assert_eq!(f.send(q)["exitCode"], 3);
    assert_eq!(f.ui.0.get(), 0);
}
#[test]
fn large_reports_and_linked_assets_use_checked_uploads() {
    use base64::{engine::general_purpose::STANDARD, Engine};
    use sha2::{Digest, Sha256};
    let f = Fixture::new();
    let key = Uuid::new_v4().to_string();
    let run = Uuid::new_v4().to_string();
    let mut r = f.run("verification.get", json!({}))["report"].clone();
    r["runId"] = json!(run);
    let bytes = r.to_string();
    let hash = format!("{:x}", Sha256::digest(&bytes));
    let args = json!({"uploadId":key,"index":0,"data":STANDARD.encode(&bytes)});
    assert_eq!(f.run("upload.part", args.clone())["nextIndex"], 1);
    assert_eq!(f.run("upload.part", args)["nextIndex"], 1);
    let invalid = f.raw(
        "upload.finish",
        json!({"uploadId":key,"length":bytes.len(),"sha256":"bad"}),
    );
    assert_ne!(f.send(invalid)["exitCode"], 0);
    f.run(
        "upload.finish",
        json!({"uploadId":key,"length":bytes.len(),"sha256":hash}),
    );
    f.run("verification.begin", json!({"runId":run}));
    assert_eq!(
        f.run("verification.publish", json!({"runId":run,"uploadId":key}))["state"],
        "complete"
    );
}

#[test]
fn explicit_folder_intent_and_sessions_are_not_interchangeable() {
    let v = api::arguments(&["folder.open", "--folder", r"C:\test"]).unwrap();
    assert!(api::starting(&v));
    assert!(v["requestId"].is_string());
    assert!(api::arguments(&["folder.open", "--folder", r"C:\test", "--session", "bad"]).is_err());
    assert!(api::arguments(&[
        "session.open",
        "--folder",
        r"C:\test",
        "--mode",
        "prod",
        "--session",
        &Uuid::new_v4().to_string()
    ])
    .is_err());
    let f = Fixture::new();
    let mut q = f.raw("window.get", json!({}));
    q["windowId"] = json!("reader-never-opened");
    assert_eq!(f.send(q)["exitCode"], 6);
}
#[test]
fn contact_is_not_resumed_after_a_folder_switch() {
    let f = Fixture::new();
    let ask = f.raw(
        "plan.apply",
        json!({"actions":[{"command":"document.read","args":{"documentId":"c"}}]}),
    );
    let reply = f.send(ask.clone());
    assert_eq!(reply["exitCode"], 0);
    f.ws.select(f.root.clone()).unwrap();
    let q = json!({"v":2,"command":"request.get","requestId":"lookup","sessionId":f.svc.id.to_string(),"args":{"targetRequestId":ask["requestId"]}});
    assert_eq!(f.send(q)["exitCode"], 6);
    assert_eq!(f.send(ask)["exitCode"], 6);
}
#[test]
fn interrupted_replacement_is_recovered_before_reading() {
    let f = Fixture::new();
    let path = f.root.join("자료/석유 공급망 설계.md");
    let original = fs::read(&path).unwrap();
    let r=f.run("change.apply",json!({"operations":[{"op":"update","id":"supply","documentVersion":f.version("supply"),"body":"interrupted"}]}));
    let dir = f
        ._tmp
        .path()
        .join("local/history")
        .join(crate::personal::identity(&f.root.canonicalize().unwrap()).unwrap());
    fs::rename(
        dir.join(format!("{}.json", r["changeId"].as_str().unwrap())),
        dir.join("pending.json"),
    )
    .unwrap();
    let v = f.run("document.read", json!({"documentId":"supply"}));
    assert!(!v["documents"][0]["content"]
        .as_str()
        .unwrap()
        .contains("interrupted"));
    assert_eq!(fs::read(path).unwrap(), original);
}

#[test]
fn control_can_open_a_note_and_identifies_source_lines() {
    let f = Fixture::new();
    let r = f.run("document.open", json!({"documentId":"supply"}));
    assert_eq!(r["documentId"], "supply");
    let mock = tauri::test::mock_builder()
        .manage(Workspace::default())
        .build(tauri::test::mock_context(tauri::test::noop_assets()))
        .unwrap();
    use tauri::Manager;
    let main = tauri::WebviewWindowBuilder::new(&mock, "main", Default::default())
        .build()
        .unwrap();
    let view = mock.state::<Workspace>().select(f.root.clone()).unwrap();
    let p = serde_json::to_value(view).unwrap()["project"]
        .as_str()
        .unwrap()
        .to_string();
    let key = tauri::async_runtime::block_on(crate::workspace::open_article(
        main,
        p,
        "supply".into(),
        None,
        None,
    ))
    .unwrap();
    let w = mock.get_webview_window(&key).unwrap();
    let detail = tauri::async_runtime::block_on(crate::workspace::read_article(w, 0))
        .unwrap()
        .unwrap();
    let value = serde_json::to_value(detail).unwrap();
    assert_eq!(value["doc"]["kind"], "note");
    assert!(value["html"].as_str().unwrap().contains("운송"));
    assert!(value["sourceBlocks"].as_array().unwrap().len() > 0);
}

#[test]
fn failed_screen_refresh_does_not_hide_or_repeat_a_commit() {
    struct NoSync;
    impl Ui for NoSync {
        fn call(&self, cmd: &str, _a: &Value, _p: Option<&str>) -> Result<Value, String> {
            if cmd == "sync" {
                return Err("APPLY_UNCONFIRMED".into());
            }
            Ok(json!({"sheetId":"main","selected":[],"windows":["main"]}))
        }
    }
    let f = Fixture::new();
    let q=f.raw("change.apply",json!({"operations":[{"op":"update","id":"supply","documentVersion":f.version("supply"),"appendParagraph":"single delivery"}]}));
    let answer = f.svc.handle(&f.ws, &NoSync, q.clone());
    assert_eq!(answer["exitCode"], 7);
    assert_eq!(answer["result"]["documentCount"], 1);
    assert_eq!(answer["result"]["outcome"], "partial");
    assert!(answer["result"]["changeId"].is_string());
    assert_eq!(answer, f.send(q));
    let text = f.run("document.read", json!({"documentId":"supply"}));
    assert_eq!(
        text["documents"][0]["content"]
            .as_str()
            .unwrap()
            .matches("single delivery")
            .count(),
        1
    );
}
#[test]
fn invalid_followup_does_not_open_the_requested_folder_first() {
    let request = json!({"v":2,"command":"plan.apply","requestId":Uuid::new_v4().to_string(),
    "args":{"actions":[{"command":"session.open","args":{"mode":"prod","folder":"work"}},
                       {"command":"system.run","args":{}}]}});
    assert!(api::validate(&request).is_err());
    let mut second = request;
    second["args"]["actions"][1] =
        json!({"command":"node.show","args":{"ids":["t"]},"sessionId":"other"});
    assert!(api::validate(&second).is_err());
}

#[test]
fn data_authoring_starts_with_the_same_guide_for_agents_and_cli() {
    for start in [include_str!("../../AGENTS.md"), include_str!("../../README.md")] {
        let first = start.split("\n## ").next().unwrap();
        assert!(first.contains("docs/ai-data-guide.md"), "missing first data guide");
    }
    assert_eq!(crate::ai_data_guide(), include_str!("../../docs/ai-data-guide.md"));
    let guide = &api::index()["dataGuide"];
    assert_eq!(guide["command"], "gamerules help data --json");
    assert!(guide["readFirst"].as_str().unwrap().contains("먼저"));
    assert_eq!(guide["requiresSession"], false);
    assert!(api::help("data").is_none(), "the guide is not a wire command");
}

#[test]
fn offline_help_examples_match_the_wire_parser() {
    let all = api::index();
    for cmd in all["commands"].as_array().unwrap() {
        let key = cmd.as_str().unwrap();
        let help = api::help(key).unwrap();
        let sample = help
            .get("example")
            .unwrap_or_else(|| panic!("no example for {key}"));
        assert_eq!(sample["command"], key);
        api::validate(sample).unwrap_or_else(|error| panic!("{key}: {error}"));
        assert!(help["completion"].is_string());
        assert!(help["effects"].is_object());
    }
}

#[test]
fn snapshot_sees_sibling_edits_before_poll_and_ignores_identical_rescans() {
    let f = Fixture::new();
    let original = f.send(f.raw("app.state", json!({})));
    let p = f.root.join("자료/석유 공급망 설계.md");
    let source = fs::read_to_string(&p).unwrap();
    fs::write(&p, format!("{source}\nSibling edit")).unwrap();
    std::thread::sleep(std::time::Duration::from_millis(180));
    let next = f.send(f.raw("app.state", json!({})));
    assert_ne!(next["revision"], original["revision"]);
    let repeated = f.send(f.raw("app.state", json!({})));
    assert_eq!(next["revision"], repeated["revision"]);
    let mut stale = f.raw("document.open", json!({"documentId":"c"}));
    stale["ifRevision"] = original["revision"].clone();
    assert_eq!(f.send(stale)["error"]["code"], "STALE_STATE");
}

#[test]
fn review_resolves_names_only_after_opening_the_target_folder() {
    let f = Fixture::new();
    let other = f._tmp.path().join("other");
    fs::create_dir(&other).unwrap();
    for (id, name) in [("c", "전혀 다른 항목"), ("target", "출력 상한")] {
        fs::write(
            other.join(format!("{id}.md")),
            format!("---\nID: {id}\n종류: 세부문서\n이름: {name}\n---\n{name}\n"),
        )
        .unwrap();
    }
    let out = f.run(
        "plan.apply",
        json!({"resolve":{"doc":{"name":"출력 상한","count":1}},"actions":[
            {"command":"folder.open","args":{"folder":other}},
            {"command":"document.read","args":{"documentId":{"ref":"doc"}}}
        ]}),
    );
    assert_eq!(
        out["steps"][1]["result"]["documents"][0]["documentId"],
        "target"
    );
}

#[test]
fn review_recovery_between_displacement_and_install() {
    let f = Fixture::new();
    let path = f.root.join("자료/석유 공급망 설계.md");
    let original = fs::read(&path).unwrap();
    let saved=f.run("change.apply",json!({"operations":[{"op":"update","id":"supply","documentVersion":f.version("supply"),"body":"future"}]}));
    let id = saved["changeId"].as_str().unwrap();
    let dir = f
        ._tmp
        .path()
        .join("local/history")
        .join(crate::personal::identity(&f.root.canonicalize().unwrap()).unwrap());
    let backup = path
        .parent()
        .unwrap()
        .join(format!(".rulegraph-id-{id}.bak"));
    fs::create_dir(&backup).unwrap();
    fs::write(&path, &original).unwrap();
    fs::rename(&path, backup.join(path.file_name().unwrap())).unwrap();
    fs::rename(dir.join(format!("{id}.json")), dir.join("pending.json")).unwrap();
    let answer = f.run("document.read", json!({"documentId":"supply"}));
    assert_eq!(
        answer["documents"][0]["source"]
            .as_str()
            .unwrap()
            .as_bytes(),
        original
    );
    assert!(!dir.join("pending.json").exists());
    assert!(!backup.exists());
}

#[test]
fn review_launch_is_not_inherited_by_rebuilt_process() {
    let dir = tempfile::tempdir().unwrap();
    let ticket = Uuid::new_v4().to_string();
    let (first, next) = (Uuid::new_v4(), Uuid::new_v4());
    let meta = json!({"mode":"dev","launch":ticket});
    let a = crate::pipe::Server::bind(dir.path(), first, meta.clone()).unwrap();
    assert_eq!(
        crate::pipe::metadata(dir.path(), first).unwrap()["meta"]["launch"],
        ticket
    );
    drop(a);
    let _b = crate::pipe::Server::bind(dir.path(), next, meta).unwrap();
    assert!(crate::pipe::metadata(dir.path(), next).unwrap()["meta"]["launch"].is_null());
}

#[test]
fn review_case_variant_links_block_image_removal() {
    let f = Fixture::new();
    let path = "자료/설비.PNG";
    let one = Uuid::new_v4().to_string();
    let two = Uuid::new_v4().to_string();
    f.run("change.apply",json!({"operations":[
        {"op":"create","id":one,"path":"one.md","fields":{"종류":"세부문서","이름":"first"},"body":"![A](자료/설비.PNG)"},
        {"op":"asset.create","path":path,"data":"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII="}
    ]}));
    f.run("change.apply",json!({"operations":[{"op":"create","id":two,"path":"two.md","fields":{"종류":"세부문서","이름":"second"},"body":"![B](자료/설비.png)"}]}));
    let image = f.run("asset.read", json!({"documentId":one,"path":path}));
    let r = f.send(f.raw(
        "change.apply",
        json!({"operations":[
          {"op":"update","id":one,"documentVersion":f.version(&one),"body":"removed"},
          {"op":"asset.delete","path":path,"sha256":image["sha256"]}
        ]}),
    ));
    assert_eq!(r["error"]["code"], "BROKEN_REFERENCE");
    assert!(f.root.join(path).is_file());
}

#[test]
fn review_paged_plan_keeps_progress_and_final_receipt() {
    let f = Fixture::new();
    let path = f.root.join("자료/석유 공급망 설계.md");
    let text = fs::read_to_string(&path).unwrap() + "\n" + &"본문".repeat(15000);
    fs::write(path, text).unwrap();
    let mut f = f;
    f.project = serde_json::to_value(f.ws.select(f.root.clone()).unwrap()).unwrap()["project"]
        .as_str()
        .unwrap()
        .to_owned();
    let req = f.raw(
        "plan.apply",
        json!({"actions":[
          {"command":"document.read","args":{"documentId":"supply"}},
          {"command":"document.open","by":"agent","limit":{"documentId":"c"}}
        ]}),
    );
    let id = req["requestId"].clone();
    let first = f.send(req);
    assert_eq!(first["result"]["encoding"], "base64-json");
    let get = || f.run("request.get", json!({"targetRequestId":id}));
    assert_eq!(get()["status"], "waitingForAgent");
    assert_eq!(first["result"]["nextStep"], 2);
    let done=f.run("plan.step",json!({"planId":id,"step":2,"action":{"command":"document.open","args":{"documentId":"c"}}}));
    assert_eq!(done["status"], "completed");
    assert_eq!(get()["response"]["result"], done);
    assert_eq!(f.ui.0.get(), 1);
}

#[test]
fn review_pending_run_is_part_of_the_revision() {
    let f = Fixture::new();
    f.run(
        "verification.begin",
        json!({"runId":Uuid::new_v4().to_string()}),
    );
    let stale = f.raw(
        "verification.begin",
        json!({"runId":Uuid::new_v4().to_string()}),
    );
    let sibling = Uuid::new_v4().to_string();
    f.run("verification.begin", json!({"runId":sibling}));
    assert_eq!(f.send(stale)["error"]["code"], "STALE_STATE");
    assert_eq!(f.run("verification.get", json!({}))["runId"], sibling);
}

#[test]
fn review_large_deletion_must_fit_recovery_budget_before_staging() {
    use sha2::{Digest, Sha256};
    let mut f = Fixture::new();
    let image = vec![0_u8; 10 * 1024 * 1024];
    let sha = format!("{:x}", Sha256::digest(&image));
    let mut text = String::from("---\nID: collection\n종류: 세부문서\n이름: 자료\n---\n");
    let mut ops = vec![];
    for i in 0..5 {
        let filename = format!("sample{i}.png");
        fs::write(f.root.join(&filename), &image).unwrap();
        text += &format!("![image]({filename})\n");
        ops.push(json!({"op":"asset.delete","path":filename,"sha256":sha}));
    }
    fs::write(f.root.join("links.md"), text).unwrap();
    f.project = serde_json::to_value(f.ws.select(f.root.clone()).unwrap()).unwrap()["project"]
        .as_str()
        .unwrap()
        .to_owned();
    ops.push(json!({"op":"delete","id":"collection","documentVersion":f.version("collection")}));
    let reply = f.send(f.raw("change.stage", json!({"operations":ops})));
    assert_eq!(reply["error"]["code"], "REQUEST_TOO_LARGE");
    assert_eq!(fs::read(f.root.join("sample0.png")).unwrap(), image);
}

#[test]
fn review_multi_file_gap_recovers_later_backup_before_reverting_earlier_file() {
    let f = Fixture::new();
    let file_a = f.root.join("자료/강화율별 시뮬레이션.md");
    let file_b = f.root.join("자료/석유 공급망 설계.md");
    let a = fs::read(&file_a).unwrap();
    let b = fs::read(&file_b).unwrap();
    let saved=f.run("change.apply",json!({"operations":[
      {"op":"update","id":"simulation","documentVersion":f.version("simulation"),"body":"future A"},
      {"op":"update","id":"supply","documentVersion":f.version("supply"),"body":"future B"}
    ]}));
    let id = saved["changeId"].as_str().unwrap();
    let dir = f
        ._tmp
        .path()
        .join("local/history")
        .join(crate::personal::identity(&f.root.canonicalize().unwrap()).unwrap());
    let backup = file_b
        .parent()
        .unwrap()
        .join(format!(".rulegraph-id-{id}.bak"));
    fs::create_dir(&backup).unwrap();
    fs::write(&file_b, &b).unwrap();
    fs::rename(&file_b, backup.join(file_b.file_name().unwrap())).unwrap();
    fs::rename(dir.join(format!("{id}.json")), dir.join("pending.json")).unwrap();
    f.run("document.read", json!({"documentId":"supply"}));
    assert_eq!(fs::read(file_a).unwrap(), a);
    assert_eq!(fs::read(file_b).unwrap(), b);
    assert!(!backup.exists());
    assert!(!dir.join("pending.json").exists());
}

#[test]
fn review_publisher_checks_the_run_after_the_ui_step() {
    struct Interleaved<'a> {
        file: PathBuf,
        other: &'a str,
        ui: &'a Surface,
    }
    impl Ui for Interleaved<'_> {
        fn call(&self, cmd: &str, a: &Value, p: Option<&str>) -> Result<Value, String> {
            if cmd == "document.open" {
                fs::write(
                    &self.file,
                    json!({"v":2,"state":"pending","runId":self.other}).to_string(),
                )
                .unwrap();
            }
            self.ui.call(cmd, a, p)
        }
    }
    let f = Fixture::new();
    f.run(
        "verification.begin",
        json!({"runId":Uuid::new_v4().to_string()}),
    );
    let path = f.root.join(".gamerules/verification.json");
    let other = Uuid::new_v4().to_string();
    let q = f.raw(
        "plan.apply",
        json!({"actions":[
          {"command":"document.open","args":{"documentId":"c"}},
          {"command":"verification.begin","args":{"v":2,"runId":Uuid::new_v4().to_string()}}
        ]}),
    );
    let receipt = f.svc.handle(
        &f.ws,
        &Interleaved {
            file: path.clone(),
            other: &other,
            ui: &f.ui,
        },
        q,
    );
    assert_eq!(receipt["exitCode"], 6, "{receipt}");
    assert_eq!(receipt["result"]["outcome"], "partial");
    assert_eq!(
        serde_json::from_slice::<Value>(&fs::read(path).unwrap()).unwrap()["runId"],
        other
    );
}

#[test]
fn review_unreadable_report_keeps_folder_and_document_access() {
    let f = Fixture::new();
    let other = f._tmp.path().join("oversized");
    fs::create_dir_all(other.join(".gamerules")).unwrap();
    fs::write(
        other.join("note.md"),
        "---\nID: n\n종류: 세부문서\n이름: 문서\n---\n읽기 가능\n",
    )
    .unwrap();
    fs::File::create(other.join(".gamerules/verification.json"))
        .unwrap()
        .set_len(crate::storage::MAX_REPORT + 1)
        .unwrap();
    let opened = f.run("folder.open", json!({"folder":other}));
    let mut f = f;
    f.project = opened["project"].as_str().unwrap().into();
    assert_eq!(f.run("app.state", json!({}))["report"]["state"], "invalid");
    assert_eq!(
        f.run("document.read", json!({"documentId":"n"}))["documents"][0]["content"],
        "읽기 가능\n"
    );
    let write = f.raw(
        "verification.begin",
        json!({"runId":Uuid::new_v4().to_string()}),
    );
    assert_ne!(f.send(write)["exitCode"], 0);
    assert_eq!(
        other
            .join(".gamerules/verification.json")
            .metadata()
            .unwrap()
            .len(),
        crate::storage::MAX_REPORT + 1
    );
    assert!(f.run("folder.open", json!({"folder":f.root}))["applied"]
        .as_bool()
        .unwrap());
}

#[test]
fn codex_controls_the_bound_app_and_edits_the_original_by_version() {
    use crate::workspace::codex::agent::dispatch;
    let f = Fixture::new();
    let call = |cmd: &str, args: Value, rev: Value| {
        dispatch(
            f.svc.id,
            &f.project,
            &json!({"command":cmd,"argsJson":args.to_string(),"revision":rev}),
            |q| Ok(f.send(q)),
        )
    };
    let old = f.version("supply");
    let state = call("app.state", json!({}), Value::Null);
    let shown = call(
        "document.open",
        json!({"documentId":"c"}),
        state["revision"].clone(),
    );
    assert_eq!(shown["result"]["windowId"], "reader-1");
    let edit = json!({"operations":[{"op":"update","id":"supply","documentVersion":old,"appendParagraph":"조작 검증"}]});
    let saved = call("change.apply", edit.clone(), shown["revision"].clone());
    assert_eq!(saved["exitCode"], 0);
    assert_ne!(old, f.version("supply"));
    let stale = call("change.apply", edit, saved["revision"].clone());
    assert_ne!(stale["exitCode"], 0);
    let result = call(
        "change.restore",
        json!({"changeId":saved["result"]["changeId"]}),
        saved["revision"].clone(),
    );
    assert_eq!(result["exitCode"], 0);
    assert_eq!(f.version("supply"), old);
    f.ws.select(f.root.clone()).unwrap();
    assert_eq!(
        call("app.state", json!({}), Value::Null)["error"]["code"],
        "TARGET_CHANGED"
    );
}

#[test]
fn codex_rejects_foreign_targets_and_unversioned_writes() {
    use crate::workspace::codex::agent::dispatch;
    for args in [
        json!({"command":"verification.clear","argsJson":"{\"runId\":\"x\"}","revision":0}),
        json!({"command":"folder.open","argsJson":"{}","revision":0}),
        json!({"command":"plan.apply","argsJson":"{}","revision":0}),
        json!({"command":"node.show","argsJson":"{}","sessionId":"other","revision":0}),
        json!({"command":"node.show","argsJson":"{\"ids\":[\"t\"]}"}),
    ] {
        let denied = dispatch(Uuid::new_v4(), "project", &args, |_| {
            panic!("unexpected control")
        });
        assert_ne!(denied["exitCode"], 0);
    }
}
