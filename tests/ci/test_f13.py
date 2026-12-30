from .windows_cases import validate


def test_f13_native_evidence():
    row = {
        "desktop": {"overflow": 0, "keys": 61, "tab": "단축키"},
        "narrow": {"overflow": 1, "keys": 61, "tab": "단축키"},
        "search": ["app.zoomReset"],
        "conflict": 2,
        "focus": "settings",
        "zoom": "115%",
        "afterReset": "115%",
        "exitEditMs": 25,
        "remaining": 0,
    }
    case = "WIN.F13.SETTINGS"
    assert validate(case, row) == "PASS"
    for key in row:
        missing = row.copy()
        del missing[key]
        assert validate(case, missing) == "BLOCKED"
    assert validate(case, dict(row, desktop={})) == "BLOCKED"
    assert validate(case, dict(row, narrow=dict(row["narrow"], overflow=2))) == "FAIL"
    assert validate(case, dict(row, conflict=1)) == "FAIL"
    assert validate(case, dict(row, zoom="132%")) == "FAIL"
    assert validate(case, dict(row, afterReset="132%")) == "FAIL"
    assert validate(case, dict(row, exitEditMs=300)) == "FAIL"
    assert validate(case, dict(row, remaining=1)) == "FAIL"
