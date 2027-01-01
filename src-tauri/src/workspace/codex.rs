//! One writer per open Folder. The webview cannot choose an executable,
// working directory, account or arbitrary existing Codex thread.
use super::*;
pub(crate) mod agent;
mod transport;
use transport::Session;
#[cfg(test)]
use transport::{identity, Answer};

pub(super) type Connection = Arc<Mutex<Option<Session>>>;
const BUSY: &str = "이 폴더의 Codex가 이미 처리 중입니다.";
const CHANGED: &str = "폴더 또는 첨부 원본이 변경되었습니다. 대상을 다시 확인하세요.";
const LOST: &str = "Codex 연결이 바뀌었습니다. 다시 연결하세요.";

fn with_folder<T>(
    ws: &Workspace,
    label: &str,
    project: &str,
    run: impl FnOnce(&Folder) -> Result<T, String>,
) -> Result<T, String> {
    let state = ws.current.lock().map_err(|_| LOCK_ERROR)?;
    let folder = state
        .as_ref()
        .filter(|f| f.id == project && !f.unavailable)
        .ok_or(CHANGED)?;
    if label != "main" && ws.binding(label)?.project != project {
        return Err(CHANGED.into());
    }
    validate_binding(folder).map_err(|_| CHANGED)?;
    run(folder)
}

fn connection(ws: &Workspace, label: &str, project: &str) -> Result<Connection, String> {
    with_folder(ws, label, project, |f| Ok(f.codex.clone()))
}

fn thread_url(active: &str, requested: &str) -> Result<String, String> {
    let id = Uuid::parse_str(active).map_err(|_| LOST)?;
    if active != requested || id.to_string() != active {
        return Err(LOST.into());
    }
    Ok(format!("codex://threads/{id}"))
}

fn thread_name(root: &Path) -> String {
    let folder = root.file_name().unwrap_or_default().to_string_lossy();
    let name: String = folder
        .chars()
        .filter(|c| !c.is_control())
        .take(80)
        .collect();
    format!("Rulegraph · {name}")
}

#[tauri::command]
pub async fn codex_open(
    window: WebviewWindow,
    project: String,
    thread_id: String,
) -> Result<(), String> {
    let url = {
        let conn = connection(&window.state::<Workspace>(), window.label(), &project)?;
        let session = conn.try_lock().map_err(|_| BUSY)?;
        thread_url(&session.as_ref().ok_or(LOST)?.id, &thread_id)?
    };
    #[cfg(all(windows, feature = "desktop", not(test)))]
    if std::env::var_os("RULEGRAPH_CI_DATA_ROOT").is_none() {
        return tauri::async_runtime::spawn_blocking(move || {
            use windows::{
                core::{w, HSTRING, PCWSTR},
                Win32::{
                    System::Com::{
                        CoInitializeEx, CoUninitialize, COINIT_APARTMENTTHREADED,
                        COINIT_DISABLE_OLE1DDE,
                    },
                    UI::{Shell::ShellExecuteW, WindowsAndMessaging::SW_SHOWNORMAL},
                },
            };
            const ERROR: &str = "Codex 앱에서 대화를 열 수 없습니다.";
            // Use a private STA and only the internally constructed URI.
            std::thread::spawn(move || {
                let target = HSTRING::from(url);
                let result = unsafe {
                    CoInitializeEx(None, COINIT_APARTMENTTHREADED | COINIT_DISABLE_OLE1DDE)
                        .ok()
                        .map_err(|_| ERROR)?;
                    let handle = ShellExecuteW(
                        None,
                        w!("open"),
                        &target,
                        PCWSTR::null(),
                        PCWSTR::null(),
                        SW_SHOWNORMAL,
                    );
                    CoUninitialize();
                    handle.0 as isize
                };
                if result > 32 {
                    Ok(())
                } else {
                    Err(ERROR.to_owned())
                }
            })
            .join()
            .map_err(|_| ERROR)?
        })
        .await
        .map_err(|_| LOST)?;
    }
    let _ = url;
    Err("현재 환경에서는 Codex 앱을 열 수 없습니다.".into())
}

#[tauri::command]
pub async fn codex_status(window: WebviewWindow, project: String) -> Result<Value, String> {
    let conn = connection(&window.state::<Workspace>(), window.label(), &project)?;
    let Ok(lock) = conn.try_lock() else {
        return Ok(json!({"busy":true}));
    };
    Ok(lock
        .as_ref()
        .map_or(Value::Null, |s| json!({"threadId":s.id})))
}

#[tauri::command]
pub async fn codex_connect(window: WebviewWindow, project: String) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let ws = window.state::<Workspace>();
        let label = window.label();
        let (conn, root) = with_folder(&ws, label, &project, |f| {
            Ok((f.codex.clone(), f.root.clone()))
        })?;
        let mut lock = conn.try_lock().map_err(|_| BUSY)?;
        if lock.is_none() {
            if cfg!(test) || std::env::var_os("RULEGRAPH_CI_DATA_ROOT").is_some() {
                return Err("격리 검사에서는 Codex 연결을 시작하지 않습니다.".to_owned());
            }
            let session = Session::connect(&root, &thread_name(&root))?;
            connection(&ws, label, &project)?;
            *lock = Some(session);
        }
        Ok(json!({"threadId":lock.as_ref().unwrap().id}))
    })
    .await
    .map_err(|_| LOST)?
}

// Accept only compact locators. Never forward a DOM snippet or renderer-supplied
// path without checking it against this folder's current catalog.
fn validate_refs(folder: &Folder, refs: &[Value], versions: &Value) -> Result<(), String> {
    for r in refs {
        let id = r["id"].as_str().ok_or(CHANGED)?;
        let doc = folder.catalog.find(id).ok_or(CHANGED)?;
        let kind = r["kind"].as_str().ok_or(CHANGED)?;
        let extra: &[&str] = match kind {
            "check" => &["queryId", "field", "runId", "mock"],
            "cell" => &["from", "to", "column"],
            "excerpt" | "row" => &["from", "to"],
            _ => &[],
        };
        if !r.as_object().is_some_and(|obj| {
            obj.keys().all(|k| {
                matches!(k.as_str(), "id" | "kind" | "name" | "file") || extra.contains(&k.as_str())
            })
        }) {
            return Err(CHANGED.into());
        }
        if kind == "cell" && !r["column"].as_str().is_some_and(|v| v.len() <= 512) {
            return Err(CHANGED.into());
        }
        if kind == "check" {
            let z = serde_json::to_value(&folder.catalog.report.z3).map_err(|_| CHANGED)?;
            let q = r["queryId"].as_str().ok_or(CHANGED)?;
            let query = &z["queries"][q];
            let target = query["target"].as_str().unwrap_or("");
            let field = r["field"].as_str().ok_or(CHANGED)?;
            let label = match query["kind"].as_str() {
                Some("domain") => "입력 가능성",
                Some("consistency") => "전체 제약",
                Some("feasibility") => "적용 조건",
                Some("counterexample") => "반례 탐색",
                _ => return Err(CHANGED.into()),
            };
            if (!target.is_empty() && target != id)
                || !matches!(field, "계산 근거" | "판정")
                || (!r["mock"].is_null() && !r["mock"].is_boolean())
                || (r["name"] != format!("{} · {field}", doc.name)
                    && r["name"] != format!("{label} · {field}"))
                || r["file"] != ".gamerules/verification.json"
                || r["runId"].is_null()
                || z["runId"] != r["runId"]
                || z["queries"][q].is_null()
            {
                return Err(CHANGED.into());
            }
            continue;
        }
        if r["file"] != doc.file || r["name"] != doc.name {
            return Err(CHANGED.into());
        }
        if matches!(kind, "excerpt" | "cell" | "row") {
            if versions[id] != doc.source_version {
                return Err(CHANGED.into());
            }
            let point = |p: &Value| -> Result<(usize, usize), String> {
                if !p.as_object().is_some_and(|o| o.len() == 2) {
                    return Err(CHANGED.into());
                }
                let line = p["line"].as_u64().ok_or(CHANGED)? as usize;
                let col = p["column"].as_u64().ok_or(CHANGED)? as usize;
                let row = doc
                    .body
                    .split('\n')
                    .nth(line.checked_sub(doc.body_start).ok_or(CHANGED)?)
                    .ok_or(CHANGED)?;
                if col == 0 || col > row.chars().count() + 1 {
                    return Err(CHANGED.into());
                }
                Ok((line, col))
            };
            if point(&r["from"])? >= point(&r["to"])? {
                return Err(CHANGED.into());
            }
        } else if json!(doc.kind) != kind {
            return Err(CHANGED.into());
        }
    }
    Ok(())
}

// Use the same authenticated process endpoint and state checks as the CLI.
#[cfg(all(windows, feature = "desktop", not(test)))]
fn control_app(window: &WebviewWindow, project: &str, input: &Value) -> Value {
    let id = window
        .try_state::<crate::dev::Profile>()
        .map(|p| p.session_id)
        .or_else(|| {
            window
                .try_state::<crate::sessions::StartupScript>()
                .map(|s| s.1)
        });
    let Some(id) = id else {
        return crate::api::error("SESSION_UNAVAILABLE");
    };
    if connection(&window.state::<Workspace>(), window.label(), project).is_err() {
        return crate::api::error("TARGET_CHANGED");
    }
    let result = agent::dispatch(id, project, input, |q| {
        crate::pipe::exchange(&crate::pipe::directory()?, id, &q)
    });
    if connection(&window.state::<Workspace>(), window.label(), project).is_err() {
        return crate::api::error("TARGET_CHANGED");
    }
    result
}

#[cfg(not(all(windows, feature = "desktop", not(test))))]
fn control_app(_: &WebviewWindow, _: &str, _: &Value) -> Value {
    crate::api::error("SESSION_UNAVAILABLE")
}

#[derive(Default)]
struct Changes {
    saved: Vec<String>,
    partial: bool,
    modified: bool,
}
impl Changes {
    fn observe(&mut self, cmd: &str, out: &Value) {
        if let Some(id) = out["result"]["changeId"].as_str() {
            self.saved.push(id.to_string());
        }
        self.partial |=
            out["result"]["outcome"] == "partial" || out["error"]["code"] == "APPLY_UNCONFIRMED";
        self.modified |= crate::api::mutates(cmd) && out["exitCode"] == 0;
    }
    fn summary(&self) -> String {
        let mut text = String::new();
        if !self.saved.is_empty() {
            text.push_str(&format!("저장된 변경 ID · {}", self.saved.join(", ")))
        }
        if self.partial {
            text.push_str(" · 화면 반영과 저장 상태를 확인하세요.")
        }
        text
    }
    fn failure(&self, error: &str) -> String {
        if self.modified || self.partial || !self.saved.is_empty() {
            format!(
                "{error} 이미 실행된 작업이 있을 수 있습니다. 다시 요청하기 전에 확인하세요. {}",
                self.summary()
            )
        } else {
            error.to_owned()
        }
    }
}

#[tauri::command]
pub async fn codex_send(
    window: WebviewWindow,
    project: String,
    thread_id: String,
    question: String,
    references: Vec<Value>,
    versions: Value,
    revision: u64,
    receipt: tauri::ipc::Channel<String>,
) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let ws = window.state::<Workspace>();
        let label = window.label();
        if question.trim().is_empty()
            || question.encode_utf16().count() > 1024
            || references.len() > 256
        {
            return Err("질문과 첨부 개수를 확인하세요. 첨부는 최대 256개입니다.".into());
        }
        let text = if references.is_empty() {
            question
        } else {
            format!("{}\n\nRulegraph 참조\n{}", question, json!(references))
        };
        if text.len() > 128 * 1024 {
            return Err("첨부 범위를 줄여 주세요.".into());
        }
        let conn = connection(&ws, label, &project)?;
        let mut lock = conn.try_lock().map_err(|_| BUSY)?;
        let session = lock.as_mut().filter(|s| s.id == thread_id).ok_or(LOST)?;
        let mut writer = session.resume()?;
        // Validate after the network preflight. Hold the folder lock only until
        // the request enters the writer queue, never while waiting for the model.
        let sent = with_folder(&ws, label, &project, |f| {
            if f.revision != revision || f.dirty.load(Ordering::Acquire) {
                return Err(CHANGED.into());
            }
            if !references.is_empty() && ws.draft_owner(None).is_some() {
                return Err("세부 문서 저장을 마친 뒤 첨부를 다시 확인하세요.".into());
            }
            validate_refs(f, &references, &versions)?;
            Ok(writer.start_turn(&text))
        })?;
        let mut changes = Changes::default();
        let result = sent.and_then(|_| writer.receipt()).and_then(|turn| {
            let _ = receipt.send(turn.clone());
            writer.finish(&turn, |args| {
                let result = control_app(&window, &project, args);
                changes.observe(args["command"].as_str().unwrap_or(""), &result);
                result
            })
        });
        match result {
            Ok(answer) => {
                connection(&ws, label, &project)?;
                Ok(json!({"threadId":thread_id,"answer":answer,"changes":changes.summary()}))
            }
            Err(e) => Err(changes.failure(e)),
        }
    })
    .await
    .map_err(|_| LOST)?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn opens_only_the_bound_codex_conversation() {
        let id = Uuid::new_v4().to_string();
        assert_eq!(
            thread_url(&id, &id).unwrap(),
            format!("codex://threads/{id}")
        );
        assert!(thread_url(&id, &Uuid::new_v4().to_string()).is_err());
        assert!(thread_url("../../bad", "../../bad").is_err());
        assert_eq!(
            thread_name(Path::new("docs/examples/발전 설비 예시")),
            "Rulegraph · 발전 설비 예시"
        );
    }

    #[test]
    fn full_access_resumes_only_the_named_thread() {
        let path = std::env::current_dir().unwrap().canonicalize().unwrap();
        let cwd = path.to_str().unwrap();
        let start = transport::thread_params(cwd, None);
        assert_eq!(start["sandbox"], "danger-full-access");
        assert!(start.get("environments").is_none() && start.get("config").is_none());
        assert_eq!(start["dynamicTools"][0]["name"], "rulegraph");
        let resume = transport::thread_params(cwd, Some("same"));
        assert_eq!(resume["threadId"], "same");
        assert_eq!(resume["sandbox"], "danger-full-access");
        assert!(resume.get("dynamicTools").is_none());
        let mut result = json!({"thread":{"id":"same"},"modelProvider":"openai","sandbox":{"type":"dangerFullAccess"},
            "serviceTier":"default","approvalPolicy":"never","cwd":cwd});
        assert!(transport::check_thread(&result, &path, Some("same")).is_ok());
        assert!(transport::check_thread(&result, &path, Some("other")).is_err());
        result["sandbox"]["type"] = json!("workspaceWrite");
        assert!(transport::check_thread(&result, &path, Some("same")).is_err());
    }

    #[test]
    fn only_included_chatgpt_usage() {
        let account = json!({"account":{"type":"chatgpt"},"userId":"u"});
        let mut limits = json!({"accountId":"a","ordinaryUsageAllowed":true,"rateLimits":{"primary":{"usedPercent":22}}});
        assert!(identity(&account, &limits).is_ok());
        assert!(identity(&json!({"account":{"type":"apiKey"}}), &limits).is_err());
        let mut missing = limits.clone();
        missing["rateLimits"] = Value::Null;
        assert!(identity(&account, &missing).is_err());
        limits["rateLimits"]["primary"]["usedPercent"] = json!(100);
        assert!(identity(&account, &limits).is_err());
        limits["rateLimits"]["primary"]["usedPercent"] = json!(22);
        for value in [Value::Null, json!(false)] {
            limits["ordinaryUsageAllowed"] = value;
            assert!(identity(&account, &limits).is_err());
        }
    }

    #[test]
    fn separate_projects_and_reject_stale_targets() {
        let dir = tempfile::tempdir().unwrap();
        let ws = Workspace::default();
        let a = ws.select(dir.path().to_owned()).unwrap();
        let first = connection(&ws, "main", &a.project).unwrap();
        assert!(connection(&ws, "reader-missing", &a.project).is_err());
        assert!(first.try_lock().unwrap().is_none());
        ws.readers.lock().unwrap().insert(
            "detail".into(),
            Reader::new(a.project.clone(), "t".into(), Kind::Node, vec![], None),
        );
        assert!(Arc::ptr_eq(
            &first,
            &connection(&ws, "detail", &a.project).unwrap()
        ));
        let b = ws.select(dir.path().to_owned()).unwrap();
        assert!(connection(&ws, "main", &a.project).is_err());
        assert!(!Arc::ptr_eq(
            &first,
            &connection(&ws, "main", &b.project).unwrap()
        ));
    }

    #[test]
    fn validates_reference_shape_and_location() {
        let temp = tempfile::tempdir().unwrap();
        let src = Path::new(env!("CARGO_MANIFEST_DIR"))
            .parent()
            .unwrap()
            .join("docs/examples/발전 설비 예시");
        for file in walkdir::WalkDir::new(&src)
            .into_iter()
            .map(Result::unwrap)
            .filter(|e| e.file_type().is_file())
        {
            let to = temp.path().join(file.path().strip_prefix(&src).unwrap());
            std::fs::create_dir_all(to.parent().unwrap()).unwrap();
            std::fs::copy(file.path(), to).unwrap();
        }
        let folder = Folder::new(temp.path().to_owned()).unwrap();
        let node = folder.source("t").unwrap();
        let mut n = json!({"id":node.id,"name":node.name,"file":node.file,"kind":"node"});
        assert!(validate_refs(&folder, &[n.clone()], &Value::Null).is_ok());
        n["column"] = json!({"text":"unexpected"});
        assert!(validate_refs(&folder, &[n], &Value::Null).is_err());
        let doc = folder.source("simulation").unwrap();
        let versions = json!({"simulation":doc.source_version});
        let line = doc.body_start + doc.body.lines().position(|s| s.contains("130 kW")).unwrap();
        let mut r = json!({"id":doc.id,"name":doc.name,"file":doc.file,"kind":"cell","column":"증기터빈",
            "from":{"line":line,"column":9},"to":{"line":line,"column":12}});
        assert!(validate_refs(&folder, &[r.clone()], &versions).is_ok());
        assert!(validate_refs(&folder, &[r.clone()], &Value::Null).is_err());
        r["to"]["text"] = json!("unexpected");
        assert!(validate_refs(&folder, &[r], &versions).is_err());
        let z = json!(folder.catalog.report.z3);
        let mut check = json!({"id":"c","kind":"check","name":"출력 상한 · 계산 근거",
          "file":".gamerules/verification.json","queryId":"all/counterexample/c","runId":z["runId"],"field":"계산 근거","mock":true});
        assert!(validate_refs(&folder, &[check.clone()], &versions).is_ok());
        check["runId"] = json!("older");
        assert!(validate_refs(&folder, &[check], &versions).is_err());
    }

    #[test]
    fn retains_partial_edits_when_the_answer_fails() {
        let mut log = Changes::default();
        log.observe(
            "change.apply",
            &json!({"exitCode":7,"result":{"changeId":"change-1","outcome":"partial"}}),
        );
        let notice = log.failure("응답 중단");
        assert!(notice.contains("change-1") && notice.contains("저장") && notice.contains("화면"));
    }

    #[test]
    fn only_current_turn_can_execute_a_tool_once() {
        let mut seen = std::collections::HashSet::new();
        let msg = json!({"id":1,"params":{"threadId":"t","turnId":"v","callId":"cmd1","tool":"rulegraph","arguments":{}}});
        let reject = |_: &Value| panic!("misdirected call");
        assert_eq!(
            transport::tool_reply(&msg, "other", "v", &mut seen, reject)["result"]["success"],
            false
        );
        assert_eq!(
            transport::tool_reply(&msg, "t", "old", &mut seen, reject)["result"]["success"],
            false
        );
        assert_eq!(
            transport::tool_reply(&msg, "t", "v", &mut seen, |_| json!({"exitCode":0}))["result"]
                ["success"],
            true
        );
        assert_eq!(
            transport::tool_reply(&msg, "t", "v", &mut seen, reject)["result"]["success"],
            false
        );
    }

    #[test]
    fn only_matching_final_answer_completes() {
        let mut result = Answer::default();
        let event = |thread, turn, text| {
            json!({"method":"item/completed","params":{"threadId":thread,"turnId":turn,
            "item":{"type":"agentMessage","phase":"final_answer","text":text}}})
        };
        for e in [
            event("t", "v", "ok"),
            event("other", "v", "late"),
            event("t", "old", "late"),
        ] {
            assert!(!result.accept(&e, "t", "v").unwrap());
        }
        let mut done = json!({"method":"turn/completed","params":{"threadId":"t","turn":{"id":"v","status":"failed"}}});
        assert!(result.accept(&done, "t", "v").is_err());
        done["params"]["turn"]["status"] = json!("completed");
        assert!(result.accept(&done, "t", "v").unwrap());
        assert_eq!(result.text, "ok");
    }
}
