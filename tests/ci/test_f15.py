from .windows_cases import validate


def test_f15_caption_evidence():
    case = "WIN.F15.CAPTION"
    views = ["main", "reader", "settings"]
    data = [
        {
            "name": view,
            "percent": percent,
            "scale": 2,
            "dpr": percent / 50,
            "hits": [2, 8, 9, 20],
            "hit": True,
            "bar": [0, 0, 1000, 64],
            "buttons": [[736 + i * 88, 0, 88, 64] for i in range(3)],
        }
        for percent in (200, 100, 50)
        for view in views
    ]
    row = {"remaining": 0, "controls": views, "measurements": data}
    assert validate(case, row) == "PASS"
    assert validate(case, dict(row, measurements=data[:-1])) == "BLOCKED"
    for changed in [
        {"hits": [2, 8, 1, 20]},
        {"hit": False},
        {"bar": [0, 0, 1000, 128]},
        {"dpr": 2},
        {"buttons": [[736 + i * 88, 0, 44, 64] for i in range(3)]},
    ]:
        broken = [dict(data[0], **changed), *data[1:]]
        assert validate(case, dict(row, measurements=broken)) == "FAIL"
    assert validate(case, dict(row, remaining=1)) == "FAIL"
