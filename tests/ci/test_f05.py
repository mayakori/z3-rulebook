from . import windows_cases


def test_f05_native_evidence():
    row = {
        "filter": "증",
        "composing": True,
        "selected": 1,
        "focus": "c",
        "held": {"repeats": 1, "clicks": 0, "focus": "c"},
        "reader": "c",
        "modalZoom": 100,
        "readerZoom": 110,
        "reloadZoom": 120,
        "hidden": 0,
        "remaining": 0,
    }
    validate = windows_cases.validate
    assert validate("WIN.F05.KEYS", row) == "PASS"
    for key in row:
        missing = row.copy()
        del missing[key]
        assert validate("WIN.F05.KEYS", missing) == "BLOCKED"
    for key, wrong in [
        ("composing", False),
        ("selected", 0),
        ("focus", "b"),
        ("held", {"repeats": 1, "clicks": 1, "focus": "c"}),
        ("modalZoom", 110),
        ("reloadZoom", 130),
        ("remaining", 1),
    ]:
        assert validate("WIN.F05.KEYS", {**row, key: wrong}) == "FAIL"
