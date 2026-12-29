"""F04 isolation and evidence. This test never starts a native application."""

from . import policy, win_dev


def test_installed_session_evidence():
    case = next(
        c for c in policy.expand(policy.catalog()) if c["case"] == "F04_NATIVE.SESSIONS"
    )
    assert win_dev.SUITES.get(case["test"]) == "installed"
    state = {
        "id": "QA",
        "before": "Default",
        "after": "Default",
        "samples": 8,
        "notReadable": 0,
        "testInput": 0,
        "changedInput": 0,
        "testPidsForeground": 0,
        "clipboardChanges": 0,
        "desktopAbsent": True,
        "desktopHandleClosed": True,
        "exit": 0,
        "activeAfterDriver": 0,
        "teardownMs": 40,
    }
    events = [
        {"role": role, "desktop": "QA", "inputDesktop": "Default"}
        for role in ("automation", "Tauri", "WebView2 child", "folder picker")
    ]
    runs = [
        {
            "attempt": i,
            "case": case["case"],
            "status": "PASS",
            "pids": [101, 102],
            "profileIds": ["A", "B"],
            "sessionIds": ["1", "2", "3"],
            "webviews": ["profiles/A/webview", "profiles/B/webview"],
            "startCount": 1,
            "cancelled": 0,
            "activated": True,
            "targetHwnd": "321",
            "activeHwnd": "321",
            "focusRoot": "321",
            "siblingUpdated": True,
            "sequential": ["A"],
            "together": ["A", "B"],
            "missing": ["B"],
            "remaining": 0,
        }
        for i in range(1, 4)
    ]

    def result():
        return win_dev.validate(case, state, events, [dict(row) for row in runs])

    assert result() == "PASS"
    for key, bad in [
        ("pids", [101, 101]),
        ("profileIds", ["A", "A"]),
        ("sessionIds", ["1", "2", "1"]),
        ("webviews", ["profiles/A/webview", "profiles/A/webview"]),
        ("startCount", 2),
        ("cancelled", 1),
        ("activated", False),
        ("activeHwnd", "456"),
        ("focusRoot", "456"),
        ("siblingUpdated", False),
        ("sequential", ["A", "B"]),
        ("together", ["A"]),
        ("missing", []),
        ("remaining", 1),
    ]:
        value = runs[0].pop(key)
        assert result() == "BLOCKED", key
        runs[0][key] = bad
        assert result() == "FAIL", key
        runs[0][key] = value
    state["clipboardChanges"] = 1
    assert result() != "PASS"
    state["clipboardChanges"] = 0
    runs.pop()
    assert result() == "BLOCKED"
