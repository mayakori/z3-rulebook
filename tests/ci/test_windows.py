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
        "remoteDrives": 0,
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


def test_q14_warning_insets_in_both_tabs():
    panel = {"library": 108, "divider": 9, "offset": 108, "canvas": 498, "inspector": 112,
             "expanded": "true", "tab": "favorites-tab"}
    measure = {
        "flagInset": 8, "textStart": 32, "groupStart": 32, "counters": 0,
        "fonts": ["13px", "12px", "12px"], "tabFits": True,
    }
    row = {
        "appZoom": 200, "mixed": ["t", "c"], "undo": ["t"],
        "position": True, "restored": True, "folder": True, "remaining": 0,
        "readCaretHidden": True, "moved": ["t", "c"], "placed": 1, "rowsFit": True,
        "listEllipsis": True, "toggleKeys": 1, "readerZoom": 200, "listStars": 0,
        "badges": ["연결된 명제의 제약 위반", "제약 위반"], "positionWarning": "제약 위반",
        "footer": {"height": 36, "bottomGap": 0, "viewportGap": 0, "helpInside": True, "maxShift": 0},
        "elementsLabel": {"narrow": deepcopy(measure), "wide": deepcopy(measure)},
        "favoritesLabel": {"narrow": deepcopy(measure), "wide": deepcopy(measure)},
        "sidebar": {
            "before": panel, "edge": True, "reopened": deepcopy(panel),
            "hidden": {**panel, "library": 0, "divider": 0, "offset": 0, "canvas": 606, "expanded": "false"},
        },
    }
    assert validate("Q14.PINS", row) == "PASS"
    for tab in ("elementsLabel", "favoritesLabel"):
        for width in ("narrow", "wide"):
            bad = deepcopy(row)
            bad[tab][width]["flagInset"] = 1 if tab == "elementsLabel" else 3
            assert validate("Q14.PINS", bad) == "FAIL"
            del bad[tab][width]["flagInset"]
            assert validate("Q14.PINS", bad) == "BLOCKED"
    for name, value in (("textStart", 40), ("counters", 1), ("fonts", ["12px", "11px", "11px"])):
        bad = deepcopy(row)
        bad["favoritesLabel"]["narrow"][name] = value
        assert validate("Q14.PINS", bad) == "FAIL"
    for name in ("library", "divider", "offset", "canvas"):
        bad = deepcopy(row)
        bad["sidebar"]["hidden"][name] += 1
        assert validate("Q14.PINS", bad) == "FAIL"
    for edge in (False, "false", 1):
        bad = deepcopy(row)
        bad["sidebar"]["edge"] = edge
        assert validate("Q14.PINS", bad) == "FAIL"
    bad = deepcopy(row)
    del bad["sidebar"]
    assert validate("Q14.PINS", bad) == "BLOCKED"


def test_native_folder_transactions():
    row = {
        "window": {"label": "F13 단축키 설정", "title": "F13 단축키 설정"},
        "titleAfterSwitch": "F13 단축키 설정",
        "cancelPreserved": True,
        "knownId": "t",
        "addedId": "external",
        "switched": True,
        "reportStates": ["complete", "pending", "complete"],
        "reportTarget": "c",
    }
    assert validate("OPEN", row) == "PASS"
    assert (
        validate(
            "OPEN", dict(row, titleAfterSwitch="Rulegraph [F13 단축키 설정 · 1421]")
        )
        == "FAIL"
    )
    assert validate("OPEN", dict(row, window={"label": "F13 단축키 설정"})) == "BLOCKED"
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


def dpi_sample():
    combos = [(100, 1), (50, 1), (200, 1), (100, 0.04), (100, 3), (120, 1.1)]
    rows = [
        {
            "app": app,
            "graph": z,
            "dpi": 96,
            "emulated": False,
            "deviceScale": app / 100,
            "nativeBefore": {"dpi": 96, "work": [0, 0, 1920, 1080]},
            "nativeAfter": {"dpi": 96, "work": [0, 0, 1920, 1080]},
            "error": [1, -1],
            "click": True,
            "drag": True,
            "shortDistance": 4,
            "threshold": 5,
            "beforeClick": None,
            "afterClick": "t",
            "downTargets": ["t", "t"],
            "cancelled": True,
            "captureReleased": True,
        }
        for app, z in combos
    ]
    for factor in (1.5, 2):
        rows.append(
            dict(rows[0], emulated=True, requestedScale=factor, deviceScale=factor)
        )
    return {"scales": rows, "resetPreservedGraph": True}


def test_dpi_drag_and_capture():
    row = dpi_sample()
    rows = row["scales"]
    assert validate("DPI", row) == "PASS"
    assert (
        validate(
            "DPI", dict(row, scales=[*rows, dict(rows[2], downTargets=[None, "t"])])
        )
        == "FAIL"
    )
    missing = deepcopy(row)
    del missing["scales"][2]["downTargets"]
    assert validate("DPI", missing) == "BLOCKED"
    for i in range(len(rows)):
        assert validate("DPI", dict(row, scales=rows[:i] + rows[i + 1 :])) == "BLOCKED"
    assert validate("DPI", dict(row, scales=rows[:-1] + [rows[-2]])) == "BLOCKED"
    assert (
        validate("DPI", dict(row, scales=rows[:-1] + [dict(rows[-1], deviceScale=1.5)]))
        == "FAIL"
    )
    assert (
        validate("DPI", {"scales": rows[:-1], "resetPreservedGraph": False}) == "FAIL"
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


def test_distinct_windows_dpi_requires_a_real_transfer():
    from .windows_cases import compatibility

    row = dpi_sample()
    assert compatibility(row)["status"] == "BLOCKED"
    assert "96" in compatibility(row)["reason"]
    first = row["scales"][0]
    other = {"work": [1920, 0, 3840, 1080], "dpi": 144}
    moved = dict(first, dpi=144, deviceScale=1.5, nativeBefore=other, nativeAfter=other)
    row["scales"].insert(6, moved)
    assert compatibility(row)["status"] == "BLOCKED"
    moved["transferFrom"] = first["nativeAfter"]
    assert compatibility(row)["status"] == "PASS"
    moved["error"] = [2, 0]
    assert compatibility(row)["status"] == validate("DPI", row) == "FAIL"
    moved["error"] = [0, 0]
    moved["transferFrom"] = other
    assert compatibility(row)["status"] != "PASS"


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


def test_native_driver_does_not_inherit_user_drives(monkeypatch):
    import sys

    import pytest

    if sys.platform != "win32":
        pytest.skip("Win32 process creation")

    from . import desktop

    def capture(user, domain, password, mode, exe, command, flags, env, cwd, si, out):
        assert user == "RGTest-0123456789ab" and domain == "." and not password
        assert mode == 2
        assert flags == 0x08000404
        assert env and exe == "node" and cwd == "win-dev-test"
        assert si._obj.lpDesktop == r"WinSta0\RGTest-0123456789ab"
        assert out._obj is process
        return False

    start, process = desktop.Startup(), desktop.Process()
    start.lpDesktop = r"WinSta0\RGTest-0123456789ab"
    monkeypatch.setattr(desktop, "create_isolated", capture)
    with pytest.raises(OSError):
        desktop.start_driver("node", "driver", "win-dev-test", start, process)
    for invalid in [
        r"WinSta0\Default",
        "RGTest-0123456789ab",
        r"X\RGTest-0123456789ab",
    ]:
        start.lpDesktop = invalid
        with pytest.raises(ValueError):
            desktop.start_driver("node", "driver", "win-dev-test", start, process)


def test_full_native_memory_budget():
    from .windows_cases import suite_timeout

    assert suite_timeout("heap") >= 300 + (10 + 5 * 10) * (10 + 10 + 0.25)
    assert suite_timeout("detail") == suite_timeout("kill") == 300


def heap_sample():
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
    row["release"] = {
        "readersClosed": 60,
        "targetsGone": 60,
        "watchedFolders": 2,
        "hostsExited": 2,
        "locksReacquired": 2,
        "pathsUnlocked": 2,
        "probeHandlesClosed": 2,
        "childrenRemaining": 0,
        "mainTimersRemaining": 0,
        "mainListenersRemaining": 0,
    }
    return row


def test_paired_native_memory_blocks_missing_or_suspect_evidence():
    row = heap_sample()
    assert validate("HEAP", row) == "PASS"
    partial = deepcopy(row)
    partial["blocks"][4].pop()
    assert validate("HEAP", partial) == "BLOCKED"
    assert validate("HEAP", dict(partial, additional=row["blocks"])) == "BLOCKED"
    for i, block in enumerate(row["blocks"]):
        for item in block:
            item["app"] += 4096 * i
            item["appHandles"] += i
    assert validate("HEAP", row) == "PASS"
    assert validate("HEAP", dict(row, release={})) == "BLOCKED"
    for key, bad in {
        "childrenRemaining": 1,
        "readersClosed": 59,
        "targetsGone": 59,
        "hostsExited": 1,
        "locksReacquired": 1,
        "pathsUnlocked": 1,
        "probeHandlesClosed": 1,
        "mainTimersRemaining": 1,
        "mainListenersRemaining": 1,
    }.items():
        assert (
            validate("HEAP", dict(row, release=dict(row["release"], **{key: bad})))
            == "FAIL"
        )
    row["blocks"][0][0]["retained"] = 1
    assert validate("HEAP", row) == "FAIL"


def test_memory_trend_is_separate_and_needs_reproducible_excess():
    from .trend import assess, summarize

    def sample(slope, control=0):
        row = heap_sample()
        for i, b in enumerate(row["blocks"]):
            for point in b:
                point["app"] += i * 10 * (slope + control)
                point["control"] += i * 10 * control
        return summarize(row)

    old = [sample(s) for s in (95, 100, 105)]
    quiet = [sample(s) for s in (101, 99, 102)]
    spike = [sample(s) for s in (99, 105, 100000)]
    persistent = [sample(s) for s in (4096, 8192, 4096)]
    assert assess(quiet, old)["status"] == "PASS"
    assert assess(spike, old)["status"] == "PASS"
    assert assess([sample(0, 8192)] * 3, old)["status"] == "PASS"
    assert assess(persistent, None)["status"] == "BLOCKED"
    assert assess(persistent, None)["warning"]
    regression = assess(persistent, old)
    assert regression["status"] == "BLOCKED" and regression["warning"]
    assert regression["pValue"] == 0.05
    assert regression["regression"]
    # An inter-build regression need not grow at each step inside a run.
    uneven = [dict(s, risingSteps=2) for s in persistent]
    assert assess(uneven, old)["persistentRuns"] == 0
    assert (
        assess(uneven, old)["regression"] and assess(uneven, old)["status"] == "BLOCKED"
    )
    assert assess([sample(106)] * 3, old)["status"] == "PASS"
    assert not assess([*persistent[:2], quiet[0]], old)["regression"]
    assert assess(quiet[:2], old)["status"] == "BLOCKED"
    assert assess([{"status": "FAIL"}], None)["status"] == "FAIL"
    assert summarize(heap_sample())["slope"] == 0


def test_extended_results_do_not_mask_real_failures():
    from .run import gate_status

    core = {"runner": "windows", "status": "PASS"}
    compat = {"runner": "compatibility", "status": "BLOCKED"}
    trend = {"case": "TREND.MEMORY", "runner": "trend", "status": "BLOCKED"}
    assert gate_status(["PASS"], [core, compat, trend]) == (
        "PASS",
        "BLOCKED",
        "BLOCKED",
        "BLOCKED",
    )
    for item in [core, compat, trend]:
        assert gate_status(["PASS"], [dict(item, status="FAIL")])[0] == "FAIL"
    assert gate_status(
        ["PASS"], [core, dict(compat, status="PASS"), dict(trend, status="PASS")]
    ) == ("PASS", "PASS", "PASS", "PASS")
    assert gate_status(
        ["PASS"], [dict(core, status="FAIL"), compat, dict(trend, status="PASS")]
    ) == ("FAIL", "BLOCKED", "PASS", "FAIL")
    ready = [core, dict(compat, status="PASS")]
    assert gate_status(["PASS"], [*ready, trend]) == ("PASS", "PASS", "BLOCKED", "PASS")
    assert gate_status(["PASS"], [*ready, dict(trend, status="FAIL")]) == (
        "FAIL", "PASS", "FAIL", "FAIL"
    )
    held = dict(trend, status="PASS", release_hold="other-hold")
    assert gate_status(["PASS"], [core, dict(compat, status="PASS"), held]) == (
        "PASS",
        "PASS",
        "PASS",
        "BLOCKED",
    )


def test_unavailable_extra_desktop_keeps_basic_verdict():
    import pytest

    from .win_dev import native_observations

    def unavailable(*args):
        raise OSError("unavailable")

    args = (unavailable, None, None, "heap", {}, "previous")
    with pytest.raises(OSError):
        native_observations(*args, extra=False)
    assert native_observations(*args, extra=True)[0] == "BLOCKED"


def test_unreadable_driver_report_cannot_hide_host_failure(tmp_path):
    from .win_dev import native_observations

    (tmp_path / "observations.json").write_text("{", "utf8")
    for extra in (False, True):
        for bad in (
            {"desktopAbsent": False},
            {"desktopHandleClosed": False},
            {"teardownMs": 10001},
            {"aborted": True},
            {"activeAfterDriver": 1},
            {"testInput": 1},
            {"exit": 1},
        ):

            def run(*_, state=bad):
                return state

            assert (
                native_observations(
                    run, None, tmp_path, "heap", {}, "commit", extra=extra
                )[0]
                == "FAIL"
            )


def test_baseline_requires_an_independent_comparable_build():
    from .trend import baseline, summarize

    env = {"protocol": "v1", "webview": ["159", "159"]}
    prior = {"commit": "a" * 40, "inputs": "clean"}
    samples = [
        dict(summarize(heap_sample()), desktop="old" + str(i), webview=env["webview"])
        for i in range(3)
    ]
    report = {
        "checkout": {"before": prior, "after": prior},
        "ci": "PASS",
        "memory": {
            "environment": env,
            "samples": samples,
            "regression": False,
            "status": "PASS",
        },
    }
    assert baseline(report, "b" * 40, env) == samples
    mixed = deepcopy(report)
    mixed["memory"]["samples"][1]["webview"] = ["160", "160"]
    assert baseline(mixed, "b" * 40, env) is None
    mixed["memory"].update(
        status="BLOCKED", reason="측정 환경 또는 독립 실행 증거 불일치"
    )
    assert baseline(mixed, "b" * 40, env) is None
    mixed["memory"]["samples"][1]["webview"] = env["webview"]
    assert baseline(mixed, "b" * 40, env) is None
    assert baseline(report, "a" * 40, env) is None
    assert baseline(report, "b" * 40, dict(env, webview="160")) is None
    assert baseline(dict(report, ci="BLOCKED"), "b" * 40, env) is None
    assert (
        baseline(
            dict(report, memory=dict(report["memory"], regression=True)), "b" * 40, env
        )
        is None
    )
    assert (
        baseline(dict(report, checkout={"before": prior, "after": {}}), "b" * 40, env)
        is None
    )
    samples[2]["desktop"] = "old0"
    assert baseline(report, "b" * 40, env) is None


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

    assert "배율" in explain("WIN.DPI", [{"scales": [{"dpi": 96}]}], "BLOCKED")
    assert "해제" in explain("WIN.HEAP", [{}], "BLOCKED")
    assert validate("HEAP", {"warmup": 0, "blocks": [[{"retained": 1}]]}) == "FAIL"
