"""Only the private desktop can provide native application evidence."""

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
        "remoteDrives": 0,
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
            "windows": ["401", "402"],
            "sessionIds": ["one", "two", "three", "four"],
            "restoredOwners": [
                {"pid": 103, "hwnd": "403", "sessionId": "three"},
                {"pid": 104, "hwnd": "404", "sessionId": "four"},
            ],
            "folders": ["발전 설비", "발전 설비"],
            "restored": ["발전 설비", "발전 설비"],
            "cancelled": 0,
            "independentViews": True,
            "externalChanges": [True, True],
            "reportChanges": [True, True],
            "siblingUpdated": True,
            "restoredChildInput": True,
            "folderSwitch": True,
            "missing": True,
            "remaining": 0,
        }
        for i in range(1, 4)
    ]

    def result():
        return win_dev.validate(case, state, events, [dict(row) for row in runs])

    assert result() == "PASS"
    owners = runs[0].pop("restoredOwners")
    assert result() == "BLOCKED"
    runs[0]["restoredOwners"] = owners
    for key, bad in (("pid", 103), ("hwnd", "403"), ("sessionId", "one")):
        original = owners[1][key]
        owners[1][key] = bad
        assert result() == "FAIL", key
        owners[1][key] = original
    for key, bad in [
        ("pids", [101, 101]),
        ("windows", ["401", "401"]),
        ("sessionIds", ["one", "two", "one", "four"]),
        ("folders", ["발전 설비", "재료"]),
        ("restored", ["발전 설비"]),
        ("cancelled", 1),
        ("externalChanges", [True, False]),
        ("reportChanges", [False, True]),
        ("independentViews", False),
        ("folderSwitch", False),
        ("siblingUpdated", False),
        ("restoredChildInput", False),
        ("missing", False),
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
