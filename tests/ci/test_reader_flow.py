from .windows_cases import validate


def test_reader_flow_requires_complete_matching_observations():
    tag = "WIN.F16.READING"
    complete = {
        "order": ["c", "simulation", "supply"],
        "query": ["c", "supply", "supply"],
        "found": "supply",
        "roundtrip": "c",
        "warning": True,
        "typing": True,
        "compared": ["o", "t"],
        "unchanged": True,
        "saved": "simulation",
        "restored": True,
        "remaining": 0,
    }
    assert validate(tag, complete) == "PASS"
    for key in complete:
        partial = complete.copy()
        del partial[key]
        assert validate(tag, partial) == "BLOCKED"
        assert validate(tag, {**complete, key: None}) == "FAIL"
