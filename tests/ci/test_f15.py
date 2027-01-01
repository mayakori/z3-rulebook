from .windows_cases import validate


def test_f15_caption_evidence():
    case = "WIN.F15.CAPTION"
    views = ["main", "reader", "settings"]
    def sample(view, percent):
        scale = percent / 50
        return {
            "name": view,
            "percent": percent,
            "scale": 2,
            "dpr": scale,
            "hits": [2, 8, 9, 20],
            "hit": True,
            "bar": [0, 0, 1800, 41 * scale],
            "contentTop": 41 * scale,
            "logo": False,
            "instanceVisible": False,
            "heading": "발전 설비 예시",
            "glyph": [1800 - 73.5 * scale, 13 * scale, 15 * scale, 15 * scale],
            "buttons": [[1800 - (3 - i) * 44 * scale, 0, 44 * scale, 41 * scale] for i in range(3)],
        }
    data = [sample(view, percent) for percent in (200, 100, 50) for view in views]
    row = {"remaining": 0, "controls": views, "measurements": data, "readerToolCounts": [3, 4]}
    assert validate(case, row) == "BLOCKED"
    row["activation"] = [
        {"active": str(i + 1), "focus": str(i + 4), "states": [i == j for j in range(3)]}
        for i in range(3)
    ]
    assert validate(case, row) == "PASS"
    wrong = [dict(row["activation"][0], states=[False, True, False]), *row["activation"][1:]]
    assert validate(case, dict(row, activation=wrong)) == "FAIL"
    for counts in ([4, 4], [3, 3], [4, 3]):
        assert validate(case, dict(row, readerToolCounts=counts)) == "FAIL"
    assert validate(case, {k: v for k, v in row.items() if k != "readerToolCounts"}) == "BLOCKED"
    assert validate(case, dict(row, measurements=data[:-1])) == "BLOCKED"
    for changed in [
        {"hits": [2, 8, 1, 20]},
        {"hit": False},
        {"bar": [0, 0, 1800, 128]},
        {"bar": [0, 0, 1800, 82]},
        {"contentTop": 292},
        {"logo": True},
        {"instanceVisible": True},
        {"heading": ""},
        {"dpr": 2},
        {"buttons": [[1272 + i * 176, 0, 88, 164] for i in range(3)]},
        {"buttons": [[1272 + i * 176, 0, 176, 128] for i in range(3)]},
    ]:
        broken = [dict(data[0], **changed), *data[1:]]
        assert validate(case, dict(row, measurements=broken)) == "FAIL"
    assert validate(case, dict(row, remaining=1)) == "FAIL"
    assert validate(case, dict(row, remaining=None)) == "BLOCKED"
    del data[0]["glyph"]
    assert validate(case, row) == "BLOCKED"
