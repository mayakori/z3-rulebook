use super::*;
use serde_json::{json, Value};

fn example(name: &str) -> Value {
    let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../docs/verification-examples")
        .join(format!("{name}.json"));
    serde_json::from_slice(&std::fs::read(path).unwrap()).unwrap()
}

fn read(raw: &str, source: &Value) -> Report {
    let sources = serde_json::from_value(source["sources"].clone()).unwrap();
    let ids = source["checks"]
        .as_object()
        .unwrap()
        .keys()
        .cloned()
        .collect();
    Report::parse(Some(raw.as_bytes()), &sources, &ids)
}

fn parse(doc: &Value) -> Report {
    read(&doc.to_string(), doc)
}

#[test]
fn real_files_cover_legacy_and_all_four_question_types() {
    let old = parse(&example("power-v1"));
    assert!(old.z3.is_none());
    assert_eq!(old.issues.len(), 1);
    assert_eq!(old.message, "문제 1건 · 검증 미완료 1개");
    let mut legacy = example("power-v1");
    legacy["checks"]["c"] = json!(["verified"]);
    assert_eq!(parse(&legacy).state, "invalid");
    for (name, id, status, label, count) in [
        ("power-v2", "c", "failed", "제약 위반 1건", 1),
        ("forced-v2", "c", "failed", "명제 간 모순 1건", 1),
        ("energy-v2", "goal", "failed", "명제 간 모순 1건", 1),
        ("unknown-v2", "c", "unknown", "미판정 1건", 0),
        ("inactive-v2", "c", "inactive", "전제 불충족 1건", 0),
        ("pass-v2", "c", "satisfied", "검사 범위 내 이상 없음", 0),
    ] {
        let doc = example(name);
        let r = parse(&doc);
        assert_eq!(r.state, "complete", "{name} {}", r.message);
        assert_eq!(r.message, label);
        assert_eq!(r.issues.len(), count);
        assert_eq!(r.checks[id].status, status);
        let ui = serde_json::to_value(r).unwrap();
        for key in ["engine", "scopes", "queries", "runId"] {
            assert_eq!(ui["z3"][key], doc[key]);
        }
        assert_eq!(ui["z3"]["bindings"], doc["checks"]);
        assert_eq!(ui["issues"], doc["issues"]);
    }
}

#[test]
fn v2_rejects_missing_duplicate_unbound_and_unreproducible_results() {
    let base = example("power-v2");
    let invalid = |doc: &Value| {
        let r = read(&doc.to_string(), &base);
        assert_eq!(r.state, "invalid", "{doc} -> {}", r.message);
        assert!(r.issues.is_empty() && r.checks.is_empty() && r.z3.is_none());
    };
    for (path, value) in [
        ("/v", json!(3)),
        ("/runId", json!("bad")),
        ("/engine/name", json!("lean")),
        ("/engine", json!(["z3", "4.15.4", "ref"])),
        ("/scopes/equal", json!(["scope", "bounds"])),
        ("/checks/b", json!(["constraint", ["equal"]])),
        ("/checks/b/role", json!({"constraint":null})),
        ("/queries/q-all", json!(["equal", "consistency", "sat"])),
        ("/queries/q-all/result", json!({"sat":null})),
        ("/queries/q-cap/model/steam", json!(["출력", "Int", "130"])),
        (
            "/issues/0",
            json!(["violation", "q-cap", ["c"], ["b"], "문제", "근거"]),
        ),
        ("/engine/modelRef", json!(" ")),
        ("/checks/b/scopes", json!(["equal", "equal"])),
        ("/checks/c/when", Value::Null),
        ("/queries/q-cap/target", json!("b")),
        ("/queries/q-cap/model/steam/nodeId", json!("b")),
        ("/queries/q-cap/model/steam/value", json!(130)),
        ("/queries/q-cap/scope", json!("other")),
        ("/queries/q-cap/model", json!({})),
        ("/queries/q-cap/model", Value::Null),
        ("/queries/q-when/result", json!("unsat")),
        ("/issues/0/related", json!(["c"])),
        ("/issues/0/targets", json!(["missing"])),
        ("/issues/0/kind", json!("self_conflict")),
        ("/issues/0/queryId", json!("q-when")),
        ("/issues", json!([])),
        ("/checks", json!({})),
    ] {
        let mut doc = base.clone();
        *doc.pointer_mut(path).unwrap() = value;
        invalid(&doc);
    }
    let mut doc = base.clone();
    doc["queries"]["other"] = doc["queries"]["q-input"].clone();
    invalid(&doc);
    let mut doc = base.clone();
    doc["queries"].as_object_mut().unwrap().remove("q-when");
    invalid(&doc);
    let mut doc = base.clone();
    doc["queries"]["q-cap"]["reason"] = json!("모델과 사유가 중복");
    invalid(&doc);
    let mut doc = example("unknown-v2");
    doc["queries"]["q-cap"]["model"] = base["queries"]["q-cap"]["model"].clone();
    invalid(&doc);
    let mut doc = example("forced-v2");
    doc["queries"]["q-all"]["core"][0] = json!(["BOOST", "b"]);
    invalid(&doc);
    let mut doc = example("forced-v2");
    doc["queries"]["q-when"] = base["queries"]["q-when"].clone();
    invalid(&doc);
    let mut doc = example("forced-v2");
    doc["queries"]["q-all"]["core"][1]["label"] = json!("BOOST");
    invalid(&doc);
    for key in [
        "v", "engine", "scopes", "equal", "checks", "c", "queries", "q-cap", "model", "steam",
        "value", "issues", "queryId",
    ] {
        let raw = base.to_string();
        let token = format!("\"{key}\":");
        let value = match key {
            "equal" => &base["scopes"]["equal"],
            "c" => &base["checks"]["c"],
            "q-cap" => &base["queries"]["q-cap"],
            "model" => &base["queries"]["q-cap"]["model"],
            "steam" => &base["queries"]["q-cap"]["model"]["steam"],
            "value" => &json!("duplicate"),
            "queryId" => &json!("q-cap"),
            _ => &base[key],
        };
        let bad = raw.replacen(&token, &format!("{token}{value},{token}"), 1);
        assert_ne!(bad, raw);
        assert_eq!(read(&bad, &base).state, "invalid", "duplicate {key}");
    }
}

#[test]
fn v2_pending_stale_and_missing_evidence_never_pass() {
    let mut p = example("power-v2");
    let pending = json!({"v":2,"state":"pending","runId":p["runId"]});
    assert_eq!(read(&pending.to_string(), &p).state, "pending");
    p["state"] = json!("pending");
    assert_eq!(parse(&p).state, "invalid");
    let mut p = example("power-v2");
    assert_eq!(read(&p.to_string(), &example("pass-v2")).state, "stale");
    p["issues"] = json!([]);
    p["queries"]["q-cap"]
        .as_object_mut()
        .unwrap()
        .remove("model");
    assert_eq!(parse(&p).state, "invalid");
    p["queries"]["q-cap"]["reason"] = json!("재현 실패");
    let out = parse(&p);
    assert_eq!(out.message, "근거 미확인 1건");
    assert_eq!(out.checks["c"].status, "unverified");
    p["queries"]["q-cap"]["result"] = json!("error");
    assert_eq!(parse(&p).message, "오류 1건");
    let mut p = example("forced-v2");
    p["queries"]["q-all"] =
        json!({"kind":"consistency","scope":"equal","result":"blocked","reason":"미연결"});
    p["issues"] = json!([]);
    p["checks"]["b"] = json!({"role":"unlinked","scopes":["equal"],"reason":"수식 없음"});
    let out = parse(&p);
    assert_eq!(out.message, "미연결 1개");
    assert_eq!(out.checks["c"].status, "blocked");
}

#[test]
fn impossible_domain_is_not_a_tool_failure() {
    let mut p = example("forced-v2");
    p["queries"]["q-input"] =
        json!({"kind":"domain","scope":"equal","result":"unsat","reason":"입력 없음"});
    p["queries"]["q-all"] =
        json!({"kind":"consistency","scope":"equal","result":"blocked","reason":"입력 확인 불가"});
    p["issues"] = json!([]);
    let r = parse(&p);
    assert_eq!(r.message, "입력 조건 불가 1건");
    assert_eq!(r.checks["c"].status, "impossible");
    assert_eq!(r.checks["b"].status, "impossible");
}

#[test]
fn one_claim_with_two_core_labels_is_one_self_conflict() {
    let mut p = example("forced-v2");
    p["queries"]["q-all"]["core"][0]["claimId"] = json!("c");
    assert_eq!(parse(&p).state, "invalid");
    p["issues"][0]["kind"] = json!("self_conflict");
    p["issues"][0]["targets"] = json!(["c"]);
    let r = parse(&p);
    assert_eq!(r.message, "명제 자체 모순 1건");
    assert_eq!(r.checks["b"].status, "blocked");
    assert_eq!(r.issues.len(), 1);
}

#[test]
fn every_scope_retains_its_own_answer() {
    let mut p = example("power-v2");
    let other = example("unknown-v2");
    p["scopes"]["two"] = other["scopes"]["equal"].clone();
    for key in ["b", "c"] {
        p["checks"][key]["scopes"] = json!(["equal", "two"]);
    }
    for (name, query) in other["queries"].as_object().unwrap() {
        let mut q = query.clone();
        q["scope"] = json!("two");
        p["queries"][format!("two-{name}")] = q;
    }
    let r = parse(&p);
    assert_eq!(r.message, "제약 위반 1건 · 미판정 1건");
    assert_eq!(r.issues[0].targets, ["c"]);
    assert_eq!(r.checks["c"].status, "unknown");
    assert_eq!(r.checks["b"].status, "consistent");
}
