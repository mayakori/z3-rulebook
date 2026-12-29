"""Deterministic policy boundaries. No live releases, user data or desktop windows."""

import json
from copy import deepcopy

from . import policy as p


def test_native_gate_requires_inactive_desktop_and_complete_attempts():
    from .win_dev import validate

    case = {"case": "WIN_DEV.KILL", "repeats": 3}
    observations = [
        {
            "case": "WIN_DEV.KILL",
            "attempt": i,
            "status": "PASS",
            "interruption": {"syncedPending": 4, "pickerReleasedMs": 80},
            "leftoverFiles": [],
            "leftoverAfterOpen": 0,
            "restoredSelection": True,
            "forced": {"elapsed": 100, "remaining": 0},
            "restartExit": {"elapsed": 100, "remaining": 0},
            "siblingExit": {"elapsed": 100, "remaining": 0},
        }
        for i in range(1, 4)
    ]
    isolated = {
        "before": "Default",
        "after": "Default",
        "id": "QA",
        "samples": 8,
        "testInput": 0,
        "remoteDrives": 0,
        "notReadable": 0,
        "changedInput": 0,
        "testPidsForeground": 0,
        "desktopAbsent": True,
        "desktopHandleClosed": True,
        "activeAfterDriver": 0,
        "exit": 0,
        "teardownMs": 23.5,
    }
    events = [
        {"role": role, "desktop": "QA", "inputDesktop": "Default", "pid": i}
        for i, role in enumerate(
            ["automation", "Tauri", "WebView2 child", "folder picker"], 1
        )
    ]
    assert validate(case, isolated, events, observations) == "PASS"
    for count in [False, None, 1, -1, "0"]:
        assert (
            validate(case, dict(isolated, remoteDrives=count), events, observations)
            == "BLOCKED"
        )
    assert (
        validate(
            case,
            isolated,
            events,
            [dict(a, restoredSelection=False) for a in observations],
        )
        == "FAIL"
    )
    assert (
        validate(case, isolated, events, [dict(a, forced=None) for a in observations])
        == "BLOCKED"
    )
    for key in ["forced", "restartExit", "siblingExit"]:
        for bad in [
            {"elapsed": 10001, "remaining": 0},
            {"elapsed": 50, "remaining": 1},
        ]:
            assert (
                validate(
                    case, isolated, events, [{**a, key: bad} for a in observations]
                )
                == "FAIL"
            )

    def with_release(ms):
        return [
            dict(a, interruption={"syncedPending": 4, "pickerReleasedMs": ms})
            for a in observations
        ]

    assert validate(case, isolated, events, with_release(None)) == "BLOCKED"
    assert validate(case, isolated, events, with_release(10000)) == "PASS"
    assert validate(case, isolated, events, with_release(10001)) == "FAIL"
    incomplete = dict(isolated)
    del incomplete["teardownMs"]
    assert validate(case, incomplete, events, observations) == "BLOCKED"
    for bad in [None, -1, float("nan"), False]:
        assert (
            validate(case, dict(isolated, teardownMs=bad), events, observations)
            == "BLOCKED"
        )
    assert (
        validate(case, dict(isolated, teardownMs=10000), events, observations) == "PASS"
    )
    assert (
        validate(case, dict(isolated, teardownMs=10001), events, observations) == "FAIL"
    )
    assert (
        validate(
            case, isolated, events, [dict(a, interruption={}) for a in observations]
        )
        == "BLOCKED"
    )
    assert (
        validate(
            case, isolated, events, [dict(a, leftoverAfterOpen=1) for a in observations]
        )
        == "FAIL"
    )
    assert (
        validate(case, dict(isolated, changedInput=1), events, observations)
        == "BLOCKED"
    )
    assert (
        validate(case, dict(isolated, after="Other"), events, observations) == "BLOCKED"
    )
    assert validate(case, isolated, events, observations[:2]) == "BLOCKED"
    assert validate(case, isolated, events[:2], observations) == "BLOCKED"
    assert (
        validate(case, dict(isolated, activeAfterDriver=1), events, observations)
        == "FAIL"
    )
    assert (
        validate(case, dict(isolated, testPidsForeground=1), events, observations)
        == "FAIL"
    )
    assert (
        validate(case, isolated, events, [dict(observations[0], status="FAIL")])
        == "FAIL"
    )
    assert (
        validate(
            case,
            isolated,
            [dict(events[0], desktop="Default"), *events[1:]],
            observations,
        )
        == "FAIL"
    )


def test_current_contract():
    data = p.catalog()
    reviewed = json.loads((p.HERE / "reviewed.json").read_text("utf-8"))
    issues = p.audit(data, p.decisions(), reviewed)
    # The CI gate reports pending design reviews as BLOCKED, not a product failure.
    assert not [s for s in issues if not s.endswith(": review required")]
    assert reviewed
    assert set(p.AUTOMATED) <= {c["runner"] for c in p.expand(data)}


def test_omitted_or_replaced_mapping():
    data, records = p.catalog(), p.decisions()
    original = p.fingerprints(data, records)
    group = data["behavior"][0]
    group["decisions"].append("Q99-999")
    group["cases"].append(deepcopy(group["cases"][0]))
    problems = p.audit(data, records, original)
    for note in ["unknown decision", "duplicate case", "review required"]:
        assert any(note in issue for issue in problems)
    del data["behavior"][0]
    assert f"{group['id']}: review required" in p.audit(data, records, original)


def test_changed_decision_invalidates_affected_tests():
    data, records = p.catalog(), p.decisions()
    approved = p.fingerprints(data, records)
    records["B00-006"] = ["변경", "공유 폴더 조건 변경"]
    issues = p.audit(data, records, approved)
    assert "SESSION: review required" in issues
    assert "CURVE: review required" not in issues
    records = p.decisions()
    records["B00-900"] = ["변경 B00-006", "대체 결정"]
    records["Q10-900"] = ["변경 B00-900", "연쇄 변경"]
    assert "Q10-900" in p.affected(["B00-006"], records)
    assert "SESSION: review required" in p.audit(data, records, approved)


def test_mixed_builds_never_pass():
    before = {"commit": "v1", "inputs": "app"}
    assert p.unchanged(before, dict(before))
    assert not p.unchanged(before, dict(before, inputs="local-edit"))
    assert not p.unchanged(before, dict(before, commit="v2"))
    assert not p.unchanged(None, None)


def test_runner_reports_keep_only_safe_fields(tmp_path):
    from .run import junit, rust, vitest

    report = tmp_path / "report"
    report.write_text(
        '<testsuite><testcase classname="abc" name="skip"><skipped/></testcase>'
        '<testcase classname="abc" name="error"><failure>private-text</failure>'
        "</testcase></testsuite>",
        encoding="utf-8",
    )
    results = list(junit(report, "pytest"))
    assert [r[1] for r in results] == ["BLOCKED", "FAIL"]
    assert "private-text" not in str(results)
    assert list(rust("test a::case ... ignored\ntest result: ok")) == [
        ("a::case", "BLOCKED", None, {})
    ]
    payload = {
        "testResults": [
            {
                "name": str(p.ROOT / "example.js"),
                "assertionResults": [
                    {
                        "fullName": "drag",
                        "status": "passed",
                        "meta": {"x": 305, "user": "private-text"},
                    }
                ],
            }
        ]
    }
    report.write_text(json.dumps(payload), encoding="utf-8")
    assert list(vitest(report)) == [("example.js::drag", "PASS", None, {"x": 305})]


def test_skip_missing_and_unregistered():
    cases = list(p.expand(p.catalog()))[:2]
    first = cases[0]
    entries = {
        (first["runner"], p.test_key(first)): [{"status": "BLOCKED"}],
        ("node", "unmapped"): [{"status": "PASS"}],
    }
    report, unknown = p.reconcile(cases, entries)
    assert [c["status"] for c in report] == ["BLOCKED", "BLOCKED"]
    assert all(c["reason"] for c in report)
    assert unknown == ["node: unregistered test unmapped"]


def test_empty_or_incomplete_harness():
    report = {
        "status": "PASS",
        "checks": [{"name": k, "required": True, "status": "PASS"} for k in p.REQUIRED],
    }
    assert p.harness_verdict(report) == "PASS"
    report["checks"].pop()
    assert p.harness_verdict(report) == "BLOCKED"
    assert p.harness_verdict({}) == "BLOCKED"
    report["checks"][0]["status"] = "FAIL"
    assert p.harness_verdict(report) == "FAIL"


def test_three_consecutive_runs():
    passed = {"status": "PASS"}
    assert p.evaluate([passed] * 2, 3) == "BLOCKED"
    assert p.evaluate([passed] * 3, 3) == "PASS"
    assert p.evaluate([{"status": "FAIL"}] + [passed] * 3, 3) == "FAIL"
    assert p.evaluate([passed, {"status": "BLOCKED"}, passed], 3) == "BLOCKED"


def test_timeout_boundary():
    for limit in (30000, 10000, 5000, 3000):
        assert p.duration(limit - 1, limit, limit) == "PASS"
        assert p.duration(limit + 1, limit + 1, limit) == "FAIL"
    assert p.duration(4960, 5080, 5000) == "BLOCKED"


def test_release_resources():
    assert p.cleanup(0) == "PASS"
    assert p.cleanup(1) == "FAIL"
    assert p.cleanup(None) == "BLOCKED"
    assert p.cleanup(0, forced=True) == "FAIL"
    assert p.cleanup(0, forced=True, planned=True) == "PASS"


def test_memory_suspicion_and_retention():
    baseline = [100] * 5
    assert p.memory(baseline, baseline, 0) == "PASS"
    assert p.memory(baseline, baseline, 1) == "FAIL"
    assert p.memory([120, 125, 128, 129, 130], baseline, 0) == "PASS"
    assert p.memory([120, 128, 129, 128, 129], baseline, 0) == "PASS"
    assert p.memory([120, 125, 128, 129, 130], baseline, 1) == "FAIL"
    assert p.memory([120, 128], baseline, 0) == "BLOCKED"


def test_mutation_review():
    assert p.mutation(True, False) == "PASS"
    assert p.mutation(False, True) == "PASS"
    assert p.mutation(False, False) == "FAIL"
    assert p.mutation(False, None) == "BLOCKED"


def test_release_identity_and_smoke():
    assert p.artifact("A", "A", "PASS", True) == "PASS"
    assert p.artifact("A", "B", "BLOCKED", False) == "FAIL"
    assert p.artifact(None, None, "PASS", True) == "BLOCKED"
    assert p.artifact("A", "A", "PASS", False) == "BLOCKED"
    assert p.artifact("A", "A", "FAIL", True) == "FAIL"


def test_reuse_only_reviewed_windows_evidence():
    prior = {
        "kind": "windows",
        "status": "PASS",
        "dependencies": "app-v1",
        "runtime": "win-v1",
        "criteria": "check-v1",
        "behavior": "D01",
        "build": "artifact-A",
        "expected": "one",
        "observed": "one",
        "source": "previous-run",
    }
    current = dict(prior, reviewed=True, reuse_reason="관련 코드·환경·기준 동일")
    assert p.reusable(prior, current)
    assert not p.reusable(prior, dict(current, expected="two"))
    assert not p.reusable(prior, dict(current, reuse_reason=""))
    for field in ("runtime", "criteria", "dependencies", "behavior", "kind"):
        assert not p.reusable(prior, dict(current, **{field: "changed"}))
    assert not p.reusable(prior, dict(current, reviewed=False))
    assert not p.reusable(dict(prior, observed=None), current)
    assert not p.reusable(dict(prior, kind="smoke"), dict(current, kind="smoke"))


def test_failure_precedes_incomplete_evidence():
    assert p.verdict(["PASS", "BLOCKED", "FAIL"]) == "FAIL"
    assert p.verdict(["PASS", "BLOCKED"]) == "BLOCKED"
    assert p.verdict(["PASS", "SKIPPED"]) == "BLOCKED"
    assert p.verdict([]) == "BLOCKED"
    assert p.verdict(["PASS", "PASS"]) == "PASS"
