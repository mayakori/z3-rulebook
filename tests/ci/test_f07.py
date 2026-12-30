from .windows_cases import validate


def test_canvas_multiselect_requires_every_observation():
    name = "WIN.F07.MULTI"
    row = {
        "appZoom": 200,
        "labelPush": True,
        "labelGap": 6,
        "labelUndo": True,
        "snap": [16, 32],
        "gridAligned": True,
        "snapReleased": True,
        "snapUndo": True,
        "cardsStationary": True,
        "listOrder": ["u", "o", "t"],
        "listDrop": ["o", "t"],
        "selected": ["o", "t"],
        "moved": ["o", "t"],
        "deltas": [[12, 8], [12, 8]],
        "mixed": ["o", "t"],
        "claim": "true",
        "hidden": 0,
        "restored": ["o", "t"],
        "remaining": 0,
    }
    assert validate(name, row) == "PASS"
    for key in row:
        without = row.copy()
        del without[key]
        assert validate(name, without) == "BLOCKED"
    assert validate(name, {**row, "deltas": [[11, 8], [12, 9]]}) == "PASS"
    for key, bad in (
        ("appZoom", 100),
        ("labelPush", False),
        ("labelGap", 4),
        ("labelGap", float("nan")),
        ("labelUndo", False),
        ("snap", [15, 32]),
        ("gridAligned", False),
        ("snapReleased", False),
        ("snapUndo", False),
        ("cardsStationary", False),
        ("listOrder", ["u", "t", "o"]),
        ("listDrop", ["t"]),
        ("selected", ["t"]),
        ("moved", ["o", "u"]),
        ("deltas", [[12, 8], [10, 8]]),
        ("deltas", [[12, 8]]),
        ("deltas", [[12, 8], [12, float("nan")]]),
        ("mixed", []),
        ("claim", "false"),
        ("hidden", 1),
        ("restored", ["t"]),
        ("remaining", 1),
    ):
        assert validate(name, {**row, key: bad}) == "FAIL"
