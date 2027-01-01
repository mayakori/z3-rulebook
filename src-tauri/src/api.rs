//! The console and desktop share the same version, parser and public command list.
use serde::{
    de::{self, MapAccess, SeqAccess, Visitor},
    Deserialize, Deserializer,
};
use serde_json::{json, Value as V};
use uuid::Uuid;
pub const MAX: usize = 65536;
pub const DATA_GUIDE: &str = include_str!("../../docs/ai-data-guide.md");
pub const GUIDE_HELP: &str = "gamerules help data --json";
pub type Res<T> = Result<T, String>;

pub fn uuid(s: &str) -> Res<Uuid> {
    Uuid::parse_str(s)
        .ok()
        .filter(|u| {
            u.get_version_num() == 4
                && u.get_variant() == uuid::Variant::RFC4122
                && u.to_string() == s
        })
        .ok_or("INVALID_REQUEST".into())
}
pub fn string<'a>(v: &'a V, key: &str) -> Res<&'a str> {
    v[key]
        .as_str()
        .filter(|s| !s.is_empty() && !s.contains('\0'))
        .ok_or("INVALID_REQUEST".into())
}
pub fn code(reason: &str) -> i32 {
    match reason.split(':').next().unwrap_or_default() {
        "INVALID_REQUEST"
        | "TARGET_REQUIRED"
        | "UNSUPPORTED_COMMAND"
        | "UNSUPPORTED_VERSION"
        | "REQUEST_TOO_LARGE" => 3,
        "REQUEST_NOT_FOUND" | "SESSION_UNAVAILABLE" => 4,
        "DENIED" | "CANCELLED" => 5,
        "TARGET_CHANGED" | "STALE_STATE" | "ID_REUSED" | "BUSY" | "BROKEN_REFERENCE"
        | "SCOPE_MISMATCH" | "WORKTREE_IN_USE" | "RECOVERY_REQUIRED" => 6,
        _ => 7,
    }
}
pub fn error(msg: &str) -> V {
    let (name, detail) = msg.split_once(':').unwrap_or((msg, ""));
    let key = if name.chars().all(|c| c.is_ascii_uppercase() || c == '_') {
        name
    } else {
        "EXECUTION_ERROR"
    };
    json!({"v":2,"exitCode":code(msg),"error":{"code":key,"message":if detail.is_empty(){msg}else{detail}}})
}

// Reject duplicate JSON keys before converting to a map, including nested actions.
struct Input(V);
impl<'de> Deserialize<'de> for Input {
    fn deserialize<D: Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        struct Check;
        impl<'de> Visitor<'de> for Check {
            type Value = Input;
            fn expecting(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result {
                f.write_str("JSON")
            }
            fn visit_unit<E: de::Error>(self) -> Result<Input, E> {
                Ok(Input(V::Null))
            }
            fn visit_bool<E: de::Error>(self, x: bool) -> Result<Input, E> {
                Ok(Input(x.into()))
            }
            fn visit_str<E: de::Error>(self, x: &str) -> Result<Input, E> {
                Ok(Input(x.into()))
            }
            fn visit_i64<E: de::Error>(self, x: i64) -> Result<Input, E> {
                Ok(Input(x.into()))
            }
            fn visit_u64<E: de::Error>(self, x: u64) -> Result<Input, E> {
                Ok(Input(x.into()))
            }
            fn visit_f64<E: de::Error>(self, x: f64) -> Result<Input, E> {
                Ok(Input(x.into()))
            }
            fn visit_seq<S: SeqAccess<'de>>(self, mut s: S) -> Result<Input, S::Error> {
                let mut a = vec![];
                while let Some(Input(v)) = s.next_element()? {
                    a.push(v)
                }
                Ok(Input(V::Array(a)))
            }
            fn visit_map<M: MapAccess<'de>>(self, mut m: M) -> Result<Input, M::Error> {
                let mut obj = serde_json::Map::new();
                while let Some((k, Input(v))) = m.next_entry::<String, Input>()? {
                    if obj.insert(k, v).is_some() {
                        return Err(de::Error::custom("duplicate key"));
                    }
                }
                Ok(Input(V::Object(obj)))
            }
        }
        d.deserialize_any(Check)
    }
}
pub fn decode(bytes: &[u8]) -> Res<V> {
    if bytes.len() > MAX {
        return Err("REQUEST_TOO_LARGE".into());
    }
    serde_json::from_slice::<Input>(bytes)
        .map(|v| v.0)
        .map_err(|_| "INVALID_REQUEST".into())
}

// Prefix ! marks required args. Names here are the wire names, not UI labels.
const COMMANDS: &[(&str, &str, &str, &str)] = &[
    ("sessions", "local", "", "연결 가능한 전체 실행 ID와 작업명"),
    (
        "session.open",
        "start",
        "!mode !folder worktree",
        "새 실행을 시작해 폴더 열기",
    ),
    (
        "startup.get",
        "local",
        "!targetRequestId",
        "기동 요청의 실행 ID 확인",
    ),
    ("commands.list", "read", "", "지원 명령과 활성 조건"),
    (
        "request.get",
        "read",
        "!targetRequestId",
        "원래 요청의 진행 상태와 종료 결과",
    ),
    (
        "app.state",
        "read",
        "",
        "현재 실행, 프로젝트, 상태 번호와 창",
    ),
    (
        "folder.open",
        "write",
        "!folder",
        "지정한 실행에서만 폴더 전환",
    ),
    ("window.get", "read", "", "창 목록과 현재 상태"),
    ("window.focus", "ui", "", "지정한 창 활성화"),
    ("window.close", "ui", "", "지정한 창 닫기"),
    ("window.minimize", "ui", "", "지정한 창 최소화"),
    ("window.restore", "ui", "", "최소화한 창 복원"),
    ("sheet.get", "read", "sheetId", "배치·선택·배율·숨김 조회"),
    ("node.show", "ui", "!ids", "지정한 노드 표시"),
    (
        "node.hide",
        "ui",
        "id ids",
        "id 또는 ids로 지정한 노드만 함께 숨기기",
    ),
    ("node.move", "ui", "!id !x !y", "시트 좌표로 이동"),
    (
        "selection.set",
        "ui",
        "id ids claims",
        "id 또는 ids로 노드 선택 교체, 마지막 ID가 대표. claims로 명제도 지정. 빈 배열은 해제",
    ),
    (
        "claim.highlight",
        "ui",
        "id ids",
        "노드 선택 유지, id 또는 ids로 명제 강조 교체. 빈 배열은 해제",
    ),
    ("search.set", "ui", "!query", "현재 창의 고급 검색어 설정"),
    (
        "category.set",
        "ui",
        "!category !folded",
        "목록 분류 접기 또는 펼치기",
    ),
    ("settings.open", "ui", "", "외형·단축키 설정 창 열기 또는 재호출"),
    ("help.open", "ui", "", "도움말 열기"),
    (
        "dialog.close",
        "ui",
        "!dialog",
        "지정한 설정 또는 도움말 닫기",
    ),
    ("graph.fit", "ui", "", "노드 뷰 맞춤"),
    ("graph.zoomSet", "ui", "!percent", "노드 뷰 배율 설정"),
    ("app.zoomSet", "ui", "!percent", "앱 배율 설정"),
    ("verification.show", "ui", "", "검증 결과 펼치기"),
    (
        "document.open",
        "ui",
        "!documentId line documentVersion",
        "새 상세 창 ID와 실제 문서·위치 확인",
    ),
    (
        "catalog.search",
        "read",
        "query kind",
        "노드·명제·추가 문서 검색",
    ),
    ("data.get", "read", "!id", "문서 정보와 수정용 버전"),
    ("document.links", "read", "!documentId", "연결 ID와 역참조"),
    (
        "document.read",
        "read",
        "!documentId range includeLinked",
        "본문과 연결 설명 조회",
    ),
    (
        "asset.read",
        "read",
        "!documentId !path",
        "문서에 연결된 로컬 이미지",
    ),
    ("personal.get", "read", "", "현재 개인 작업 공간과 설정"),
    (
        "personal.apply",
        "write",
        "!change",
        "현재 작업 공간 설정 저장",
    ),
    (
        "model.export",
        "read",
        "scope fields",
        "전체 검증 입력과 지문",
    ),
    ("verification.get", "read", "", "보고서와 현재 판정 확인"),
    (
        "verification.begin",
        "write",
        "!runId v",
        "새 대기 회차 게시",
    ),
    (
        "verification.publish",
        "write",
        "!runId report uploadId",
        "현재 입력과 일치하는 외부 검증 결과 게시",
    ),
    (
        "verification.clear",
        "write",
        "!runId",
        "해당 회차 결과 제거",
    ),
    ("id.allocate", "read", "count", "새 문서 UUID 생성"),
    (
        "change.stage",
        "write",
        "!operations",
        "쓰기 전 변경안 만들기",
    ),
    (
        "change.preview",
        "read",
        "stageId operations",
        "버전·참조·변경 영향 검사",
    ),
    (
        "change.commit",
        "write",
        "!previewId runId",
        "검사한 변경 묶음 저장",
    ),
    (
        "change.apply",
        "write",
        "!operations runId",
        "변경안 검사와 저장",
    ),
    (
        "change.restore",
        "write",
        "!changeId runId",
        "이전 내용과 위치 복원",
    ),
    (
        "plan.apply",
        "write",
        "!actions resolve",
        "명시한 순서로 작업 묶음 실행",
    ),
    (
        "plan.step",
        "write",
        "!planId !step !action",
        "외부 AI가 작성한 단계의 입력 제출",
    ),
    ("plan.cancel", "write", "!planId", "남은 작업 중단"),
    ("page.get", "read", "!cursor", "긴 결과의 나머지 청크"),
    (
        "upload.part",
        "write",
        "!uploadId !index !data",
        "바이너리 청크 제출",
    ),
    (
        "upload.finish",
        "write",
        "!uploadId !length !sha256",
        "파일 길이와 지문 확인",
    ),
];
pub fn kind(cmd: &str) -> Option<&'static str> {
    COMMANDS.iter().find(|c| c.0 == cmd).map(|c| c.1)
}
pub fn mutates(cmd: &str) -> bool {
    matches!(kind(cmd), Some("write" | "ui"))
}
fn sample(cmd: &str) -> V {
    let run = "6f385092-5035-43c5-a6ee-ff454f995af2";
    let folder = r"D:\예시\발전 설비";
    let change = "f085daa9-abf9-44b1-a5dd-58c8ce4d6bed";
    let note = json!({"op":"update","id":"supply","documentVersion":"<data.get>","appendParagraph":"운송 비용을 고려한다."});
    let args = match cmd {
        "session.open" => json!({"mode":"prod","folder":folder}),
        "startup.get" | "request.get" => json!({"targetRequestId":run}),
        "folder.open" => json!({"folder":folder}),
        "node.show" => json!({"ids":["t","o"]}),
        "node.hide" => json!({"ids":["t","o"]}),
        "selection.set" => json!({"ids":["t","o"],"claims":["c"]}),
        "claim.highlight" => json!({"ids":["b","c"]}),
        "data.get" => json!({"id":"c"}),
        "node.move" => json!({"id":"t","x":300,"y":180}),
        "category.set" => json!({"category":"설비","folded":false}),
        "dialog.close" => json!({"dialog":"settings"}),
        "search.set" => json!({"query":"증기"}),
        "catalog.search" => json!({"query":"출력 상한"}),
        "graph.zoomSet" | "app.zoomSet" => json!({"percent":110}),
        "document.open" => json!({"documentId":"c","line":15}),
        "document.read" => json!({"documentId":"c","range":"full","includeLinked":true}),
        "document.links" => json!({"documentId":"c"}),
        "asset.read" => json!({"documentId":"c","path":"자료/증기터빈.jpg"}),
        "personal.apply" => json!({"change":{"keybindings":[]}}),
        "verification.begin" | "verification.clear" => json!({"runId":run}),
        "verification.publish" => json!({"runId":run,"uploadId":change}),
        "change.apply" | "change.stage" => json!({"operations":[note]}),
        "change.preview" => json!({"stageId":change}),
        "change.commit" => json!({"previewId":change}),
        "change.restore" => json!({"changeId":change}),
        "plan.apply" => json!({"actions":[{"command":"document.open","args":{"documentId":"c"}}]}),
        "plan.step" => {
            json!({"planId":"edit-01","step":3,"action":{"command":"change.stage","args":{"operations":[note]}}})
        }
        "plan.cancel" => json!({"planId":"edit-01"}),
        "page.get" => json!({"cursor":"<nextCursor>"}),
        "upload.part" => json!({"uploadId":change,"index":0,"data":"YWJj"}),
        "upload.finish" => {
            json!({"uploadId":change,"length":3,"sha256":"ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"})
        }
        _ => json!({}),
    };
    let mut q =
        json!({"v":2,"command":cmd,"args":args,"requestId":"e5e72cc1-ddf6-4a44-a783-45ca8175127a"});
    if !matches!(kind(cmd), Some("local" | "start")) {
        q["sessionId"] = json!("29bbd17e-43a8-4b20-9ecc-bcf328378203");
    }
    if mutates(cmd) {
        q["ifRevision"] = json!(17);
        q["project"] = json!("folder-a-17");
    }
    if cmd.starts_with("window.") {
        q["windowId"] = json!("reader-01");
    }
    q
}
pub fn help(cmd: &str) -> Option<V> {
    let (_, k, args, purpose) = COMMANDS.iter().find(|c| c.0 == cmd)?;
    let mut fields = json!({});
    let mut required = vec![];
    for field in args.split_whitespace() {
        let key = field.trim_start_matches('!');
        if field.starts_with('!') {
            required.push(key)
        }
        let ty = match key {
            "operations" | "actions" | "ids" | "claims" | "fields" => "array",
            "resolve" | "action" | "change" | "report" => "object",
            "line" | "count" | "index" | "length" | "step" | "v" | "percent" => "integer",
            "x" | "y" => "number",
            "includeLinked" | "folded" => "boolean",
            _ => "string",
        };
        fields[key] = json!({"type":ty});
    }
    let mut schema = json!({"type":"object","properties":fields,"required":required,"additionalProperties":false});
    if multi_target(cmd) {
        schema["oneOf"] = json!([{"required":["id"]},{"required":["ids"]}]);
        schema["properties"]["id"]["minLength"] = json!(1);
        for key in ["ids", "claims"] {
            if let Some(list) = schema["properties"].get_mut(key) {
                list["items"] = json!({"type":"string","minLength":1});
                list["uniqueItems"] = json!(true);
                if cmd == "node.hide" {
                    list["minItems"] = json!(1);
                }
            }
        }
    }
    let completion = match cmd {
        "sheet.get" | "selection.set" | "claim.highlight" | "node.hide" => {
            "selected[], representative, marks[], mark, placed[], hidden[], board"
        }
        "document.open" => "documentId, windowId, line, highlighted, focused",
        "change.commit" | "change.apply" | "change.restore" => {
            "changeId, documentCount, documentIds, verificationPending"
        }
        "request.get" => "status, exitCode, response",
        "verification.publish" => "runId, state, issueCount",
        "session.open" => "sessionId, result.project, result.steps",
        "document.read" => "documents[].documentVersion, content, nextCursor",
        "plan.apply" | "plan.step" => "status, planId, steps, nextStep",
        _ => purpose,
    };
    Some(
        json!({"v":2,"id":cmd,"purpose":purpose,"execution":"direct","kind":k,
        "completion":completion,"example":sample(cmd),
        "effects":{"opensWindow":matches!(cmd,"session.open"|"document.open"|"settings.open"),
            "writesSource":matches!(cmd,"change.apply"|"change.commit"|"change.restore"|"folder.open"|"session.open"),
            "returnsContent":matches!(cmd,"document.read"|"asset.read"|"model.export"|"change.preview"|"page.get"),
            "dependsOnSteps":cmd.starts_with("plan.")},
        "requiresSession":!matches!(*k,"local"|"start"),"requiresRevision":mutates(cmd),
        "argsSchema":schema,
        "resultFields":["sessionId","requestId","revision","exitCode","result","error"],
        "onDisconnect":"request.get with original requestId, startup.get before sessionId"}),
    )
}
pub fn index() -> V {
    json!({
        "v":2, "maxBytes":MAX, "execution":"direct",
        "dataGuide":{
            "readFirst":"게임 데이터를 생성·변환·수정하기 전에 먼저 작성 안내의 markdown을 읽으세요.",
            "command": GUIDE_HELP,
            "requiresSession":false
        },
        "commands":COMMANDS.iter().map(|x|x.0).collect::<Vec<_>>()
    })
}
fn multi_target(cmd: &str) -> bool {
    matches!(cmd, "selection.set" | "claim.highlight" | "node.hide")
}
pub fn check_args(cmd: &str, args: &V) -> Res<()> {
    let h = help(cmd).ok_or("UNSUPPORTED_COMMAND")?;
    let schema = &h["argsSchema"];
    for key in schema["required"].as_array().unwrap() {
        if args.get(key.as_str().unwrap()).is_none() {
            return Err("INVALID_REQUEST".into());
        }
    }
    for (key, v) in args.as_object().ok_or("INVALID_REQUEST")? {
        let valid = match schema["properties"][key]["type"].as_str() {
            Some("integer") => v.is_u64(),
            Some("number") => v.is_number(),
            Some("string") => v.is_string(),
            Some("object") => v.is_object(),
            Some("array") => v.is_array(),
            Some("boolean") => v.is_boolean(),
            _ => false,
        };
        if !valid {
            return Err(format!("INVALID_REQUEST:{cmd}.{key}"));
        }
    }
    if multi_target(cmd) {
        if args.get("id").is_some() == args.get("ids").is_some() {
            return Err("INVALID_REQUEST".into());
        }
        if args.get("id").is_some() {
            string(args, "id")?;
        }
        for key in ["ids", "claims"] {
            if let Some(ids) = args[key].as_array() {
                let mut seen = std::collections::HashSet::new();
                if (cmd == "node.hide" && ids.is_empty())
                    || !ids.iter().all(|v| {
                        v.as_str()
                            .is_some_and(|s| !s.is_empty() && !s.contains('\0') && seen.insert(s))
                    })
                {
                    return Err("INVALID_REQUEST".into());
                }
            }
        }
    }
    Ok(())
}
pub fn validate(q: &V) -> Res<()> {
    if q["v"] != 2 {
        return Err("UNSUPPORTED_VERSION".into());
    }
    if q.as_object().ok_or("INVALID_REQUEST")?.keys().any(|k| {
        !matches!(
            k.as_str(),
            "v" | "command"
                | "args"
                | "sessionId"
                | "requestId"
                | "project"
                | "windowId"
                | "ifRevision"
        )
    }) {
        return Err("INVALID_REQUEST".into());
    }
    let cmd = string(q, "command")?;
    check_args(cmd, &q["args"])?;
    if cmd == "plan.apply" {
        let actions = q["args"]["actions"].as_array().ok_or("INVALID_REQUEST")?;
        if actions.is_empty() || actions.len() > 64 {
            return Err("INVALID_REQUEST".into());
        }
        for (i, step) in actions.iter().enumerate() {
            let action = string(step, "command")?;
            if step
                .as_object()
                .unwrap()
                .keys()
                .any(|k| !matches!(k.as_str(), "command" | "args" | "by" | "limit"))
                || action.starts_with("plan.")
                || matches!(action, "commands.list" | "request.get" | "page.get")
                || matches!(kind(action), None | Some("local"))
                || i > 0 && matches!(action, "session.open" | "folder.open")
            {
                return Err("INVALID_REQUEST".into());
            }
            if step["by"] == "agent" {
                if !step["limit"].is_object()
                    || step.get("args").is_some()
                    || matches!(action, "session.open" | "folder.open")
                {
                    return Err("INVALID_REQUEST".into());
                }
            } else if step.get("by").is_some() || step.get("limit").is_some() {
                return Err("INVALID_REQUEST".into());
            } else if step["args"]["documentId"]["ref"].is_string() {
                let mut args = step["args"].clone();
                args["documentId"] = json!("reference");
                check_args(action, &args)?;
            } else {
                check_args(action, &step["args"])?;
            }
        }
    }
    let id = string(q, "requestId")?;
    if id.len() > 64
        || !id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"._-".contains(&b))
    {
        return Err("INVALID_REQUEST".into());
    }
    if !matches!(kind(cmd), Some("start" | "local")) && !starting(q) {
        uuid(string(q, "sessionId")?)?;
        if mutates(cmd) && (!q["ifRevision"].is_u64() || q.get("project").is_none()) {
            return Err("INVALID_REQUEST".into());
        }
    } else if q.get("sessionId").is_some()
        || q.get("project").is_some()
        || q.get("ifRevision").is_some()
    {
        return Err("INVALID_REQUEST".into());
    }
    if q.get("project")
        .is_some_and(|p| !p.is_string() && !p.is_null())
        || q.get("windowId").is_some_and(|p| !p.is_string())
    {
        return Err("INVALID_REQUEST".into());
    }
    Ok(())
}
pub fn starting(q: &V) -> bool {
    q["command"] == "session.open"
        || q["command"] == "folder.open" && q.get("sessionId").is_none()
        || q["command"] == "plan.apply" && q["args"]["actions"][0]["command"] == "session.open"
}
pub fn arguments(argv: &[&str]) -> Res<V> {
    let (cmd, flags) = argv.split_first().ok_or("INVALID_REQUEST")?;
    let mut q = json!({"v":2,"command":cmd,"args":{}});
    for pair in flags.chunks(2) {
        let key = pair[0].strip_prefix("--").ok_or("INVALID_REQUEST")?;
        let raw = *pair.get(1).ok_or("INVALID_REQUEST")?;
        let (dst, k) = match key {
            "session" => (&mut q, "sessionId"),
            "project" => (&mut q, "project"),
            "window" => (&mut q, "windowId"),
            "id" => (&mut q, "requestId"),
            "if-revision" => (&mut q, "ifRevision"),
            "document" => (&mut q["args"], "documentId"),
            "target" => (&mut q["args"], "targetRequestId"),
            "node" => (&mut q["args"], "id"),
            "sheet" => (&mut q["args"], "sheetId"),
            other => (&mut q["args"], other),
        };
        if dst.get(k).is_some() {
            return Err("INVALID_REQUEST".into());
        }
        dst[k] = match k {
            "ifRevision" | "line" | "percent" | "count" | "index" | "step" | "v" | "length"
            | "x" | "y" | "ids" | "claims" | "operations" | "includeLinked" | "folded" => {
                decode(raw.as_bytes())?
            }
            "project" if raw == "null" => V::Null,
            _ => json!(raw),
        }
    }
    if q.get("requestId").is_none() && (!mutates(cmd) || starting(&q)) {
        q["requestId"] = json!(Uuid::new_v4().to_string())
    }
    validate(&q)?;
    Ok(q)
}
