"""Negative cases for the five Windows evidence gates. No native windows here."""

from copy import deepcopy

from . import policy as p
from . import win_dev


def validate(name, row):
    cases = [c for c in p.expand(p.catalog()) if c["case"] == "WIN." + name]
    assert len(cases) == 1
    case = cases[0]
    assert case["runner"] in p.CI_RUNNERS and case["test"] in win_dev.SUITES
    state = {
        "id": "QA",
        "before": "Default",
        "after": "Default",
        "samples": 9,
        "notReadable": 0,
        "testInput": 0,
        "changedInput": 0,
        "testPidsForeground": 0,
        "desktopAbsent": True,
        "desktopHandleClosed": True,
        "exit": 0,
        "activeAfterDriver": 0,
        "teardownMs": 9,
    }
    events = [
        {"role": role, "desktop": "QA", "inputDesktop": "Default"}
        for role in ("automation", "Tauri", "WebView2 child", "folder picker", "reader")
    ]
    runs = [
        {**row, "attempt": i + 1, "case": case["case"], "status": "PASS"}
        for i in range(case["repeats"])
    ]
    return win_dev.validate(case, state, events, runs)


def test_native_folder_transactions():
    row = {
        "cancelPreserved": True,
        "knownId": "t",
        "addedId": "external",
        "switched": True,
        "reportStates": ["complete", "pending", "complete"],
        "reportTarget": "c",
    }
    assert validate("OPEN", row) == "PASS"
    assert validate("OPEN", dict(row, addedId="wrong")) == "FAIL"
    assert validate("OPEN", dict(row, cancelPreserved=False)) == "FAIL"
    assert validate("OPEN", {}) == "BLOCKED"


def test_distinct_native_readers():
    row = {
        "handles": ["101", "102"],
        "labels": ["reader-a", "reader-b"],
        "ids": ["c", "c"],
        "openMs": [10000, 350],
        "closedMs": 900,
        "peerAlive": True,
        "remaining": 0,
    }
    assert validate("DETAIL", row) == "PASS"
    assert validate("DETAIL", dict(row, handles=["101", "101"])) == "FAIL"
    assert validate("DETAIL", dict(row, openMs=[10001, 300])) == "FAIL"
    assert validate("DETAIL", dict(row, remaining=1)) == "FAIL"
    assert validate("DETAIL", dict(row, labels=[])) == "BLOCKED"


def test_dpi_drag_and_capture():
    combos = [(100, 1), (50, 1), (200, 1), (100, 0.04), (100, 3), (120, 1.1)]
    rows = [
        {
            "app": app,
            "graph": z,
            "dpi": 96,
            "error": [1, -1],
            "click": True,
            "drag": True,
            "shortDistance": 4,
            "threshold": 5,
            "beforeClick": None,
            "afterClick": "t",
            "cancelled": True,
            "captureReleased": True,
        }
        for app, z in combos
    ]
    rows.append(dict(rows[0], dpi=144))
    row = {"scales": rows, "resetPreservedGraph": True}
    assert validate("DPI", row) == "PASS"
    assert validate("DPI", dict(row, scales=rows[:-1])) == "BLOCKED"
    assert (
        validate("DPI", {"scales": rows[:-1], "resetPreservedGraph": False}) == "FAIL"
    )
    assert (
        validate("DPI", dict(row, scales=[*rows[:-1], dict(rows[-1], emulated=True)]))
        == "BLOCKED"
    )
    assert (
        validate("DPI", dict(row, scales=[*rows, dict(rows[0], threshold=6)])) == "FAIL"
    )
    assert (
        validate("DPI", dict(row, scales=[*rows, dict(rows[0], beforeClick="t")]))
        == "FAIL"
    )
    assert (
        validate("DPI", dict(row, scales=[*rows, dict(rows[0], error=[1.01, 0])]))
        == "FAIL"
    )
    rows[0]["captureReleased"] = False
    assert validate("DPI", row) == "FAIL"


def test_real_report_evidence():
    results = [
        {"status": status, "claim": "c", "htmlInert": True, "matches": True}
        for status in ("unsat", "sat", "unknown")
    ]
    row = {"reports": results}
    assert validate("REPORT", row) == "BLOCKED"
    results[1].update(steam="130 kW", oil="120 kW")
    assert validate("REPORT", row) == "BLOCKED"
    results[2]["reason"] = "max. resource limit exceeded"
    assert validate("REPORT", row) == "PASS"
    assert validate("REPORT", {"reports": results[:2]}) == "BLOCKED"
    assert (
        validate("REPORT", {"reports": [*results, dict(results[0], htmlInert=False)]})
        == "FAIL"
    )
    results[0]["claim"] = "other"
    assert validate("REPORT", row) == "FAIL"


def test_full_native_memory_budget():
    from .windows_cases import suite_timeout

    assert suite_timeout("heap") >= 300 + (10 + 2 * 5 * 10) * (10 + 10 + 0.1)
    assert suite_timeout("detail") == suite_timeout("kill") == 300


def test_paired_native_memory_blocks_missing_or_suspect_evidence():
    sample = {
        "app": 20000,
        "control": 19000,
        "appHandles": 500,
        "controlHandles": 400,
        "retained": 0,
    }
    row = {
        "warmup": 10,
        "blocks": [[sample.copy() for _ in range(10)] for _ in range(5)],
    }
    assert validate("HEAP", row) == "PASS"
    partial = deepcopy(row)
    partial["blocks"][4].pop()
    assert validate("HEAP", partial) == "BLOCKED"
    assert validate("HEAP", dict(partial, additional=row["blocks"])) == "BLOCKED"
    unsure = deepcopy(row)
    for block, amount in zip(unsure["blocks"], [20400, 20420, 20420, 20410, 20410]):
        for item in block:
            item["app"] = amount
    assert validate("HEAP", unsure) == "BLOCKED"
    assert validate("HEAP", dict(unsure, additional=row["blocks"])) == "PASS"
    handles = deepcopy(row)
    for i, block in enumerate(handles["blocks"]):
        for item in block:
            item["appHandles"] += i
    assert validate("HEAP", dict(handles, additional=row["blocks"])) == "BLOCKED"
    for i, block in enumerate(row["blocks"]):
        for item in block:
            item["app"] += i
    assert validate("HEAP", row) == "BLOCKED"
    row["blocks"][0][0]["retained"] = 1
    assert validate("HEAP", row) == "FAIL"


def test_bad_report_is_a_failure_not_an_unavailable_desktop():
    import pytest

    from . import windows_cases

    with pytest.raises(AssertionError):
        windows_cases.check_solver_result(
            {
                "queries": {
                    "all/counterexample/c": {"target": "other", "result": "sat"}
                },
                "issues": [{}],
            },
            "sat",
            1,
        )


def test_missing_win_evidence_never_claims_success():
    from .windows_cases import explain

    assert "DPI" in explain("WIN.DPI", [{"scales": [{"dpi": 96}]}], "BLOCKED")
    assert "메모리" in explain(
        "WIN.HEAP", [{"measurements": [{"finding": "growth:app"}]}], "BLOCKED"
    )
    assert "핸들" in explain(
        "WIN.HEAP", [{"measurements": [{"finding": "growth:appHandles"}]}], "BLOCKED"
    )
    assert validate("HEAP", {"warmup": 0, "blocks": [[{"retained": 1}]]}) == "FAIL"
