use crate::{
    catalog::{digest, Catalog},
    markdown,
    report::Report,
    storage,
};
use serde_json::{json, Value};
use std::{
    collections::{BTreeMap, BTreeSet},
    fs,
    path::Path,
};
use tempfile::{tempdir, TempDir};

fn put(dir: &TempDir, file: &str, body: &str) {
    let p = dir.path().join(file);
    fs::create_dir_all(p.parent().unwrap()).unwrap();
    fs::write(p, body).unwrap()
}
fn scan(d: &TempDir) -> Catalog {
    Catalog::read(&d.path().canonicalize().unwrap()).unwrap()
}
fn fixture() -> &'static Path {
    Path::new(env!("CARGO_MANIFEST_DIR")).parent().unwrap()
}
const HEADER: &str = "ID: t\n종류: 노드\n이름: 증기터빈\n분류: 설비";
const CLAIM: &str = "ID: def-t\n종류: 정의명제\n이름: 터빈 정의\n소유노드: t\n명제: 설비다.";
fn packet() -> Value {
    json!({"v":1,"runId":"6f385092-5035-43c5-a6ee-ff454f995af2","state":"complete",
        "sources":{"t":digest(HEADER),"def-t":digest(CLAIM)},"checks":{"def-t":{"status":"verified"}},"issues":[]})
}
fn minimal() -> TempDir {
    let d = tempdir().unwrap();
    put(&d, "nodes/t.md", &format!("---\n{HEADER}\n---\n"));
    put(&d, "def.md", &format!("---\n{CLAIM}\n---\n설계 이유"));
    put(&d, ".gamerules/verification.json", &packet().to_string());
    d
}

#[test]
fn ai_guide_examples_form_one_complete_unverified_folder() {
    use crate::catalog::Kind;
    let dir = tempdir().unwrap();
    let guide = include_str!("../../docs/ai-data-guide.md").replace("\r\n", "\n");
    let files = [
        "요소/증기터빈.md", "요소/석유 발전기.md", "명제/증기터빈 정의.md",
        "명제/출력 상한.md", "명제/출력 한도 설계.md", "자료/석유 공급망 설계.md",
    ];
    let mut ids = BTreeSet::new();
    for path in files {
        let heading = format!("### `{path}`\n\n```markdown\n");
        let (_, example) = guide.split_once(&heading).expect(path);
        let (source, _) = example.split_once("\n```").unwrap();
        let doc = crate::catalog::parse(Path::new(path), source).unwrap().unwrap();
        assert!(crate::api::uuid(&doc.id).is_ok() && ids.insert(doc.id));
        put(&dir, path, source);
    }
    let folder = scan(&dir);
    assert_eq!(folder.docs.len(), files.len());
    assert!(folder.warnings.is_empty(), "{:?}", folder.warnings);
    assert_eq!(folder.report.state, "none");
    let get = |name: &str, kind| folder.docs.iter()
        .find(|d| d.name == name && d.kind == kind).unwrap();
    let turbine = get("증기터빈", Kind::Node);
    let oil = get("석유 발전기", Kind::Node);
    let note = get("석유 공급망 설계", Kind::Note);
    let cap = get("출력 상한", Kind::Relation);
    assert_eq!(get("증기터빈 정의", Kind::Definition).nodes, [turbine.id.as_str()]);
    assert_eq!(cap.nodes, [turbine.id.as_str(), oil.id.as_str()]);
    let limit = get("출력 한도 설계", Kind::Note);
    assert_eq!(cap.notes, [limit.id.as_str(), note.id.as_str()]);
    assert_eq!(limit.tab_owner.as_deref(), Some(cap.id.as_str()));
    assert_eq!(limit.tab_order, 0);
    assert!(serde_json::to_value(cap).unwrap().get("legacyNoteId").is_none());
    assert!(folder.docs.iter().all(|d| d.kind == Kind::Note || d.body.trim().is_empty()));
    assert!(limit.body.contains("125 kW"));
    assert!(!note.body.trim().is_empty());
}

#[test]
fn no_file_or_partial_report_is_implicitly_successful() {
    let d = minimal();
    assert_eq!(scan(&d).report.state, "complete");
    for (text, state) in [
        ("{}", "invalid"),
        ("{\"v\":1", "invalid"),
        (
            r#"{"v":1,"runId":"6f385092-5035-43c5-a6ee-ff454f995af2","state":"pending"}"#,
            "pending",
        ),
    ] {
        put(&d, ".gamerules/verification.json", text);
        let data = scan(&d);
        assert_eq!(data.report.state, state);
        assert!(data.report.checks.is_empty());
        assert_eq!(data.docs.len(), 2)
    }
    fs::remove_file(d.path().join(".gamerules/verification.json")).unwrap();
    assert_eq!(scan(&d).report.state, "none");
    assert!(scan(&tempdir().unwrap()).docs.is_empty());
}

#[test]
fn preserves_body_bom_endings_comments_and_id_on_reload() {
    let d = tempdir().unwrap();
    for (i, slot) in ["", "ID: # reserved\r\n", "ID: \"\"\r\n"]
        .into_iter()
        .enumerate()
    {
        let f = format!("새 문서/{i}.md");
        let input = format!(
            "\u{feff}---\r\n{slot}종류: 노드\r\n이름: 석유\r\n---\r\n\r\n# 설계\r\n\r\n---\r\n끝"
        );
        put(&d, &f, &input);
        let result = scan(&d);
        assert!(result.warnings.is_empty(), "{:?}", result.warnings);
        let id = result.docs.iter().find(|x| x.file == f).unwrap().id.clone();
        assert_eq!(uuid::Uuid::parse_str(&id).unwrap().get_version_num(), 4);
        let after = fs::read_to_string(d.path().join(&f)).unwrap();
        assert!(after.contains(&format!("ID: {id}")));
        assert!(after.starts_with("\u{feff}---\r\n"));
        assert!(after.ends_with("종류: 노드\r\n이름: 석유\r\n---\r\n\r\n# 설계\r\n\r\n---\r\n끝"));
        if i == 1 {
            assert!(after.contains("# reserved"))
        }
        assert_eq!(scan(&d).find(&id).unwrap().file, f);
        assert_eq!(fs::read_to_string(d.path().join(f)).unwrap(), after);
    }
    assert_eq!(scan(&d).docs.len(), 3)
}

#[test]
fn ignores_memos_blocks_invalid_claims_and_never_overwrites_concurrent_edit() {
    let d = tempdir().unwrap();
    let examples = [
        ("일반.md", "일반 메모"),
        ("memo.md", "---\n이름: 일반\n---\n"),
        ("absent.md", "---\n종류: 노드\n---\n"),
        (
            "bad.md",
            "---\n종류: 관계명제\n이름: x\n명제: same\n연결노드: [a, a]\n---",
        ),
        ("open.md", "---\n종류: 노드\n이름: a"),
    ];
    for (f, value) in examples {
        put(&d, f, value)
    }
    let data = scan(&d);
    assert!(data.docs.is_empty());
    assert_eq!(data.warnings.len(), 3);
    for (f, value) in examples {
        assert_eq!(fs::read_to_string(d.path().join(f)).unwrap(), value)
    }
    let root = d.path().canonicalize().unwrap();
    let rel = Path::new("memo.md");
    put(&d, "memo.md", "바뀐 내용");
    assert!(storage::register(&root, rel, b"old", b"incorrect").is_err());
    assert_eq!(fs::read_to_string(root.join(rel)).unwrap(), "바뀐 내용");
}

#[test]
fn conflict_breaks_binding_without_guessing_and_clears_after_repair() {
    let d = minimal();
    let original = fs::read(d.path().join("nodes/t.md")).unwrap();
    fs::write(d.path().join("dup.md"), &original).unwrap();
    let result = scan(&d);
    assert_eq!(result.docs.iter().filter(|doc| doc.conflict).count(), 2);
    assert!(result.find("t").is_none());
    assert_eq!(result.report.state, "invalid");
    fs::remove_file(d.path().join("nodes/t.md")).unwrap();
    assert_eq!(scan(&d).report.state, "complete");
    fs::remove_file(d.path().join("dup.md")).unwrap();
    assert_eq!(scan(&d).report.state, "invalid");
    assert!(scan(&d).warnings.iter().any(|s| s.contains("연결할 노드")));
}

#[test]
fn normalized_frontmatter_only_and_full_folder_invalidation() {
    let d = minimal();
    put(
        &d,
        "def.md",
        &format!(
            "\u{feff}---\r\n{}\r\n---\r\n새 설명",
            CLAIM.replace('\n', "\r\n")
        ),
    );
    assert_eq!(scan(&d).report.state, "complete");
    put(
        &d,
        "def.md",
        &format!("---\n{CLAIM}\n---\n설명만 변경\n---\n다음 문단"),
    );
    assert_eq!(scan(&d).report.state, "complete");
    put(&d, "def.md", &format!("---\n{CLAIM} \n---\n설명만 변경"));
    assert_eq!(scan(&d).report.state, "stale");
    put(&d, "def.md", &format!("---\n{CLAIM}\n---\n"));
    put(&d, "s.md", "---\nID: s\n종류: 노드\n이름: 증기\n---");
    assert_eq!(scan(&d).report.state, "stale");
}

#[test]
fn invalid_yaml_in_a_general_memo_does_not_hide_a_matching_result() {
    let d = minimal();
    put(&d, "memo.md", "---\n[나중에 정리할 메모\n---\n한글");
    let clean = scan(&d);
    assert_eq!(clean.report.state, "complete");
    assert!(clean.warnings.is_empty());
    put(&d, "broken.md", "---\n종류: 노드\n이름: [미완성\n---\n");
    let broken = scan(&d);
    assert_eq!(broken.report.state, "invalid");
    assert!(broken.warnings.iter().any(|s| s.contains("broken.md")));
}

#[test]
fn strict_report_structure_and_cross_references() {
    let sources = BTreeMap::from([
        ("def-t".to_owned(), digest(CLAIM)),
        ("t".to_owned(), digest(HEADER)),
    ]);
    let ids = BTreeSet::from(["def-t".to_string()]);
    let parse = |s: &str| Report::parse(Some(s.as_bytes()), &sources, &ids);
    let report = packet().to_string();
    for bad in [
        report.replace("\"v\":1", "\"v\":1,\"v\":1"),
        report.replace(
            "\"checks\":{",
            "\"checks\":{\"def-t\":{\"status\":\"verified\"},",
        ),
        report.replace("\"verified\"", "\"incomplete\""),
        report.replace("\"complete\"", "\"pending\""),
        report.replace("\"v\":1", "\"v\":2"),
        report.replace("\"v\":1", "\"v\":1,\"extra\":true"),
        report.replace("\"status\":", "\"detail\":null,\"status\":"),
        report.replace("def-t", " "),
    ] {
        assert_eq!(parse(&bad).state, "invalid", "{bad}")
    }
    let mut p = packet();
    for (a, b) in [
        (json!(["def-t"]), json!(["def-t"])),
        (json!(["no-id"]), json!([])),
        (json!(["def-t", "def-t"]), json!([])),
    ] {
        p["issues"] =
            json!([{"kind":"violation","targets":a,"related":b,"message":"x","evidence":"y"}]);
        assert_eq!(parse(&p.to_string()).state, "invalid");
    }
    p["issues"] = json!([]);
    p["checks"] = json!({});
    assert_eq!(parse(&p.to_string()).state, "invalid")
}

#[test]
fn node_description_keeps_original_markdown_and_separate_claims() {
    let dir = minimal();
    let header = format!("{HEADER}\n정의: 터빈의 짧은 정의\n설명: 설명 요약\n추가문서: [extra]");
    put(
        &dir,
        "extra.md",
        "---\nID: extra\n종류: 세부문서\n이름: 자료\n---\n추가 설명",
    );
    put(
        &dir,
        "nodes/t.md",
        &format!(
            "---\n{header}\n---\n## 설명\n\n**회전축**과 [발전기](https://example.org)\n\n{}",
            "증기".repeat(300)
        ),
    );
    let catalog = scan(&dir);
    let node = catalog.find("t").unwrap();
    let intro = node.intro.as_ref().unwrap();
    assert_eq!(intro.definition, "터빈의 짧은 정의");
    assert_eq!(intro.description, "설명 요약");
    assert!(intro.excerpt.starts_with("회전축과 발전기\n"));
    assert!(intro.excerpt.ends_with('…'));
    assert!(intro.excerpt.chars().count() <= 221);
    assert!(!intro.excerpt.contains("https://"));
    assert!(node.body.contains(&"증기".repeat(300)));
    assert_eq!(node.notes, ["extra"]);
    assert_eq!(node.hash, digest(&header));
    assert!(catalog.find("def-t").unwrap().intro.is_none());
    assert!(!serde_json::to_value(node)
        .unwrap()
        .as_object()
        .unwrap()
        .contains_key("body"));
}

#[test]
fn documents_and_report_examples_interoperate() {
    let root = fixture()
        .join("docs/examples/발전 설비 예시")
        .canonicalize()
        .unwrap();
    // Only read the repository's data into an isolated sandbox before importing.
    let d = tempdir().unwrap();
    for f in walkdir::WalkDir::new(&root)
        .into_iter()
        .map(Result::unwrap)
        .filter(|f| f.file_type().is_file())
    {
        let to = d.path().join(f.path().strip_prefix(&root).unwrap());
        fs::create_dir_all(to.parent().unwrap()).unwrap();
        fs::copy(f.path(), to).unwrap();
    }
    let r = scan(&d);
    assert!(r.warnings.is_empty(), "{:?}", r.warnings);
    assert_eq!(r.report.state, "complete", "{}", r.report.message);
    assert_eq!(r.report.checks.len(), 9);
    assert_eq!(r.report.issues[0].targets, ["c"]);
    assert!(r.report.z3.is_some());
    assert_eq!(r.report.issues[0].related, ["b"]);
    assert_eq!(r.report.message, "제약 위반 1건");
    let c = r.find("c").unwrap();
    assert_eq!(c.nodes, ["t", "o"]);
    let html = markdown::render(&d.path().canonicalize().unwrap(), c, &mut (1024 * 1024));
    assert!(html.contains("data:image/jpeg;base64,"));
    assert!(html.contains("<strong>석유 공급망에 투자할 이유</strong>"));
    // The live example above can change. Replay v1 only with its original cap.
    fs::copy(
        fixture().join("tests/fixtures/power-cap/original.md"),
        d.path().join("명제/출력 상한.md"),
    )
    .unwrap();
    let legacy = fs::read(d.path().join(".gamerules/verification.v1.json")).unwrap();
    fs::write(d.path().join(".gamerules/verification.json"), &legacy).unwrap();
    let r = scan(&d);
    assert_eq!(r.report.state, "complete");
    assert!(r.report.z3.is_none());
    assert_eq!(r.report.checks.len(), 9);
    assert_eq!(r.report.issues[0].targets, ["c"]);
    let mut p: Value = serde_json::from_slice(&legacy).unwrap();
    p["issues"][0]["kind"] = json!("contradiction");
    p["issues"][0]["targets"] = json!(["c", "b"]);
    p["issues"][0]["related"] = json!([]);
    put(&d, ".gamerules/verification.json", &p.to_string());
    let r = scan(&d);
    assert_eq!(r.report.issues.len(), 1);
    assert_eq!(r.report.issues[0].targets, ["c", "b"]);
}

#[test]
fn markdown_does_not_execute_html_or_read_outside_the_folder() {
    let d = minimal();
    let root = d.path().canonicalize().unwrap();
    let data = scan(&d);
    let mut doc = data.find("def-t").unwrap().clone();
    doc.body="<script>alert(1)</script>\n\n[x](javascript:alert) ![x](../secret.png) ![x](https://example.org/a.png) ![x](%2e%2e/hidden.jpg)\n\n**원본**".to_string();
    let html = markdown::render(&root, &doc, &mut 1_000);
    assert!(!html.contains("<script>") && !html.contains("javascript:") && !html.contains("<img"));
    assert!(html.contains("<strong>원본</strong>"));
    for bad in [
        "../escape.md",
        "C:/outside/a.md",
        "//server/a.md",
        "nonexistent:a",
    ] {
        assert!(storage::read(&root, Path::new(bad), 1024).is_err());
    }
}
