"""Case-specific evidence for native Rulegraph tests, independent of desktop isolation."""

import math
import shutil
from statistics import median
from unittest.mock import patch

from .policy import memory, verdict


def suite_timeout(name):
    """Watchdog only. Each reader still has 10 s to open and 10 s to close."""
    cycles = 10 + 5 * 10 if name == "heap" else 0
    return 300 + cycles * (10 + 10 + 0.25)


def prepare_reports(root):
    """Run the real solver on disposable copies. Limit only the unknown witness query."""
    from docs.examples import verify_z3 as writer

    answer = writer.answer

    def limited(report, scope, kind, solver, **kwargs):
        if kind == "counterexample":
            solver.set(rlimit=1)
        return answer(report, scope, kind, solver, **kwargs)

    for target, outcome in (("unsat", 0), ("sat", 1), ("unknown", 2)):
        folder = root / "data" / ("report-" + target)
        shutil.copytree(root / "B/docs/examples/발전 설비 예시", folder)
        if target == "unsat":
            for name, old, new in [
                ("요소/증기터빈.md", "130 kW", "120 kW"),
                ("요소/출력 강화.md", "30%", "20%"),
                ("명제/강화 효과.md", "30%", "20%"),
            ]:
                file = folder / name
                file.write_text(file.read_text("utf-8").replace(old, new), "utf-8")
        with (folder / "명제/출력 상한.md").open("a", encoding="utf-8") as note:
            note.write("\n\nD05 규칙 설명\n\n<script>window.__rgUnsafe=1</script>\n")
        if target == "unknown":
            with patch.object(writer, "answer", limited):
                result = writer.publish(folder)
        else:
            result = writer.publish(folder)
        check_solver_result(result, target, outcome)


def check_solver_result(result, target, outcome):
    from docs.examples import verify_z3 as writer

    q = result.get("queries", {}).get("all/counterexample/c", {})
    if (
        writer.outcome(result) != outcome
        or q.get("result") != target
        or q.get("target") != "c"
        or (target == "unknown" and not q.get("reason"))
    ):
        raise AssertionError("unexpected Z3 witness result: " + target)


def medians(blocks):
    fields = ("app", "control", "appHandles", "controlHandles")
    return {k: [median(p[k] for p in block) for block in blocks] for k in fields}


def heap_verdict(row):
    blocks = row.get("blocks", [])
    release = row.get("release", {})
    expected = {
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
    if any(k in release and release[k] != v for k, v in expected.items()):
        return "FAIL"
    if any(
        point.get("retained")
        for part in ("blocks", "additional")
        for block in row.get(part, [])
        for point in block
    ):
        return "FAIL"
    if row.get("warmup") != 10 or not expected.keys() <= release.keys():
        return "BLOCKED"
    if len(blocks) != 5 or any(len(b) != 10 for b in blocks):
        return "BLOCKED"
    for block in blocks:
        for point in block:
            if point.get("retained") != 0 or not all(
                type(point.get(key)) is int and point[key] > 0
                for key in ("app", "control", "appHandles", "controlHandles")
            ):
                return "BLOCKED"
    m = medians(blocks)
    row["measurements"] = [{"medians": m, "finding": "recorded"}]
    return memory(m["app"], m["control"], 0)


def scale_verdict(item):
    needed = {
        "app",
        "graph",
        "dpi",
        "error",
        "click",
        "drag",
        "cancelled",
        "captureReleased",
        "threshold",
        "shortDistance",
        "beforeClick",
        "afterClick",
        "downTargets",
        "emulated",
        "deviceScale",
    }
    if not needed <= item.keys() or type(item["emulated"]) is not bool:
        return "BLOCKED"
    if len(item["error"]) != 2 or not item["dpi"]:
        return "BLOCKED"
    if item["emulated"]:
        if item.get("requestedScale") not in (1.5, 2):
            return "BLOCKED"
        expected = item["requestedScale"]
    else:
        expected = item["dpi"] / 96 * item["app"] / 100
    if (
        item["threshold"] != 5
        or item["shortDistance"] != 4
        or item["beforeClick"] is not None
        or item["afterClick"] != "t"
        or item["downTargets"] != ["t", "t"]
        or not math.isfinite(item["deviceScale"])
        or abs(item["deviceScale"] - expected) >= 0.01
        or any(not math.isfinite(e) or abs(e) > 1 for e in item["error"])
        or not all(
            item[k] is True for k in ("click", "drag", "cancelled", "captureReleased")
        )
    ):
        return "FAIL"
    return "PASS"


def dpi_verdict(row):
    required = {(100, 1), (50, 1), (200, 1), (100, 0.04), (100, 3), (120, 1.1)}
    virtual = {1.5, 2}
    reset = row.get("resetPreservedGraph")
    states = ["PASS" if reset is True else "FAIL" if reset is False else "BLOCKED"]
    for item in row.get("scales", []):
        status = scale_verdict(item)
        states.append(status)
        if status != "PASS":
            continue
        if item["emulated"]:
            if (item["app"], item["graph"]) == (100, 1):
                virtual.discard(item["requestedScale"])
        elif "transferFrom" not in item:
            required.discard((item["app"], item["graph"]))
    if required or virtual:
        states.append("BLOCKED")
    return verdict(states)


def compatibility(row):
    """A device scale override cannot supply either end of a Windows DPI transfer."""
    native = [s for s in row.get("scales", []) if s.get("emulated") is False]
    readings = sorted({s["dpi"] for s in native if s.get("dpi")})
    transfers = []
    states = []
    previous = None
    for item in native:
        before = item.get("nativeBefore", {})
        after = item.get("nativeAfter", {})
        source = item.get("transferFrom")
        if source:
            states.append(scale_verdict(item))
            if (
                not previous
                or not source.get("work")
                or not before.get("work")
                or source.get("work") != previous.get("work")
                or source.get("dpi") != previous.get("dpi")
            ):
                states.append("BLOCKED")
            elif (
                before.get("dpi") != item.get("dpi")
                or after.get("dpi") != item.get("dpi")
                or before["work"] != after.get("work")
                or before["work"] == source["work"]
            ):
                states.append("FAIL")
            elif source.get("dpi") != item["dpi"]:
                transfers.append([source["dpi"], item["dpi"]])
        previous = after
    if not transfers:
        states.append("BLOCKED")
    status = verdict(states)
    reason = ""
    if status == "BLOCKED":
        reason = f"실제 Windows DPI 전환 미검증 · 관측값 {readings}"
    if status == "FAIL":
        reason = "실제 모니터 이동 또는 배율 동작 오류"
    return {"status": status, "reason": reason, "dpi": readings, "transfers": transfers}


def caption_verdict(row):
    views = ["main", "reader", "settings"]
    required = {(v, p) for v in views for p in (50, 100, 200)}
    if not {"remaining", "controls", "measurements", "readerToolCounts"} <= row.keys():
        return "BLOCKED"
    activation = row.get("activation")
    if not isinstance(activation, list) or len(activation) != 3:
        return "BLOCKED"
    seen = set()
    for i, sample in enumerate(activation):
        if not isinstance(sample, dict) or not {"active", "focus", "states"} <= sample.keys():
            return "BLOCKED"
        hwnd = sample["active"]
        if not isinstance(hwnd, str) or not hwnd or hwnd in seen or not sample["focus"]:
            return "FAIL"
        seen.add(hwnd)
        if sample["states"] != [j == i for j in range(3)]:
            return "FAIL"
    if row["readerToolCounts"] != [3, 4]:
        return "FAIL"
    if type(row["remaining"]) is not int:
        return "BLOCKED"
    if row["remaining"] != 0 or row["controls"] != views:
        return "FAIL"
    fields = {
        "name", "percent", "scale", "dpr", "hits", "hit", "bar", "buttons",
        "logo", "instanceVisible", "heading", "glyph", "contentTop",
    }
    for item in row["measurements"]:
        if not fields <= item.keys():
            return "BLOCKED"
        key = item["name"], item["percent"]
        scale = item["scale"]
        if key not in required or not math.isfinite(scale) or scale <= 0:
            return "FAIL"
        required.remove(key)
        # Coordinates are physical pixels. WebView zoom and screen DPI both
        # apply to the single toolbar and its window controls.
        scale *= key[1] / 100
        if (
            item["hits"] != [2, 8, 9, 20]
            or item["hit"] is not True
            or item["logo"] is not False
            or item["instanceVisible"] is not False
            or not isinstance(item["heading"], str)
            or not item["heading"].strip()
            or not abs(item["dpr"] - scale) < 0.01
            or len(item["bar"]) != 4
            or item["bar"][:2] != [0, 0]
            or len(item["glyph"]) != 4
            or not all(abs(v - scale * 15) <= 1 for v in item["glyph"][2:])
            or not abs(item["glyph"][1] + item["glyph"][3] / 2 - scale * 20.5) <= 1
            or not abs(item["bar"][3] - scale * 41) <= 1
            or not abs(item["contentTop"] - scale * 41) <= 1
            or len(item["buttons"]) != 3
        ):
            return "FAIL"
        button_width = max(24 * scale, min(44 * scale, item["bar"][2] * 0.11))
        for i, box in enumerate(item["buttons"]):
            x = item["bar"][2] - button_width * (3 - i)
            target = (x, 0, button_width, scale * 41)
            if len(box) != 4 or not all(abs(a - b) <= 1 for a, b in zip(box, target)):
                return "FAIL"
    return "BLOCKED" if required else "PASS"


def validate(name, row):
    if name == "WIN.F16.READING":
        expected = {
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
        if not expected.keys() <= row.keys():
            return "BLOCKED"
        return "PASS" if all(row[k] == v for k, v in expected.items()) else "FAIL"
    if name == "WIN.F18.CANVASES":
        expected = {
            "selected": 2, "restored": "2", "detached": True, "after": 0,
            "openedBatch": 2, "ordered": True, "remaining": 0,
        }
        if not expected.keys() <= row.keys():
            return "BLOCKED"
        return "PASS" if all(row[k] == v for k, v in expected.items()) else "FAIL"
    if name == "WIN.F08.UNDO":
        expected = {"original": True, "separate": True, "errors": 0, "remaining": 0}
        if not expected.keys() <= row.keys():
            return "BLOCKED"
        return "PASS" if all(row[k] == v for k, v in expected.items()) else "FAIL"
    if name == "WIN.F09B.PALETTE":
        expected = {
            "closedAfterDrag": True, "textSelection": "공급망",
            "matches": ["d", "m", "def-f"], "first": ["f", "o"], "second": ["s", "t"],
            "readable": True,
            "modes": ["find", "codex", "command"], "cancel": [], "aligned": True,
            "restored": True, "committed": ["f", "o"], "undone": [], "remaining": 0,
        }
        if not expected.keys() <= row.keys():
            return "BLOCKED"
        return "PASS" if all(row[k] == v for k, v in expected.items()) else "FAIL"
    if name == "WIN.Q15.NAV":
        expected = {
            "appZoom": 200, "sheets": True, "link": True, "remaining": 0,
            "reading": 44, "returned": True, "shared": True, "childReturned": True,
            "inline": [[True, True], [False, False], [True, True]],
            "visits": ["t", "c"], "restored": ["t", "c"], "after": ["t"],
        }
        if not expected.keys() <= row.keys():
            return "BLOCKED"
        return "PASS" if all(row[k] == v for k, v in expected.items()) else "FAIL"
    if name == "WIN.Q14.PINS":
        expected = {
            "appZoom": 200, "mixed": ["t", "c"], "undo": ["t"],
            "position": True, "restored": True, "folder": True, "remaining": 0,
            "readCaretHidden": True, "moved": ["t", "c"], "placed": 1, "rowsFit": True,
            "listEllipsis": True, "toggleKeys": 1, "readerZoom": 200, "listStars": 0,
            "badges": ["연결된 명제의 제약 위반", "제약 위반"], "positionWarning": "제약 위반",
        }
        footer = row.get("footer", {})
        bounds = {"height": 36, "bottomGap": 0, "viewportGap": 0, "helpInside": True, "maxShift": 0}
        if not isinstance(footer, dict) or not bounds.keys() <= footer.keys() or not expected.keys() <= row.keys():
            return "BLOCKED"
        if any(footer[k] != v for k, v in bounds.items()):
            return "FAIL"
        columns = None
        fields = {"flagInset", "textStart", "groupStart", "fonts", "tabFits", "counters"}
        for tab in ("elementsLabel", "favoritesLabel"):
            labels = row.get(tab)
            if not isinstance(labels, dict):
                return "BLOCKED"
            for width in ("narrow", "wide"):
                size = labels.get(width)
                if not isinstance(size, dict) or not fields <= size.keys():
                    return "BLOCKED"
                if size["flagInset"] != 8 or size["counters"] != 0 or not size["tabFits"]:
                    return "FAIL"
                if size["textStart"] != size["groupStart"]:
                    return "FAIL"
                if not isinstance(size["fonts"], list) or len(size["fonts"]) != 3:
                    return "BLOCKED"
                measured = (size["textStart"], size["fonts"])
                if columns is not None and columns != measured:
                    return "FAIL"
                columns = measured
        sidebar = row.get("sidebar")
        if not isinstance(sidebar, dict) or "edge" not in sidebar:
            return "BLOCKED"
        before, hidden, reopened = (sidebar.get(k) for k in ("before", "hidden", "reopened"))
        measurements = {"library", "divider", "offset", "canvas", "inspector"}
        for frame in (before, hidden, reopened):
            if not isinstance(frame, dict) or not measurements.union({"expanded", "tab"}) <= frame.keys():
                return "BLOCKED"
            if not all(isinstance(frame[k], (int, float)) for k in measurements):
                return "BLOCKED"
        if (
            sidebar["edge"] is not True or before != reopened or before["tab"] != "favorites-tab"
            or before["expanded"] != "true" or before["library"] <= 0 or before["divider"] <= 0
            or hidden["expanded"] != "false" or any(hidden[k] for k in ("library", "divider", "offset"))
            or hidden["canvas"] != before["canvas"] + before["library"]
            or hidden["inspector"] != before["inspector"]
        ):
            return "FAIL"
        return "PASS" if all(row[k] == v for k, v in expected.items()) else "FAIL"
    if name == "WIN.F07.MULTI":
        expected = {
            "appZoom": 200,
            "labelPush": True,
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
            "mixed": ["o", "t"],
            "claim": "true",
            "hidden": 0,
            "restored": ["o", "t"],
            "remaining": 0,
        }
        if not expected.keys() <= row.keys() or not {"deltas", "labelGap"} <= row.keys():
            return "BLOCKED"
        gap = row["labelGap"]
        if type(gap) not in (int, float) or not math.isfinite(gap) or gap < 5.5:
            return "FAIL"
        deltas = row["deltas"]
        if not isinstance(deltas, list) or len(deltas) != 2:
            return "FAIL"
        for delta in deltas:
            if not isinstance(delta, list) or len(delta) != 2 or any(
                type(n) not in (int, float) or not math.isfinite(n) or abs(n - want) > 1
                for n, want in zip(delta, (12, 8))
            ):
                return "FAIL"
        return "PASS" if all(row[k] == v for k, v in expected.items()) else "FAIL"
    if name == "WIN.F15.CAPTION":
        return caption_verdict(row)
    if name == "WIN.F14.CLI":
        expected = {
            "sessions": 2, "readers": 1, "line": 15, "batch": 1,
            "documents": 1, "unchanged": True, "restored": True, "remaining": 0,
            "edited": 2, "violation": "c",
        }
        if not expected.keys() <= row.keys():
            return "BLOCKED"
        return "PASS" if all(row[k] == v for k, v in expected.items()) else "FAIL"
    if name == "WIN.F13.SETTINGS":
        if type(row.get("exitEditMs")) is not int:
            return "BLOCKED"
        if not 0 <= row["exitEditMs"] < 300:
            return "FAIL"
        expected = {
            "corner": [True, True],
            "mapWidths": [1080, 1080],
            "defaultDistance": 12,
            "restoredDistance": 18,
            "themes": ["dark", "dark", "dark"],
            "extraKeys": ["F7"],
            "search": ["app.zoomReset"],
            "conflict": 2,
            "focus": "settings",
            "zoom": "115%",
            "afterReset": "115%",
            "remaining": 0,
        }
        if not expected.keys() <= row.keys():
            return "BLOCKED"
        for size in ("desktop", "narrow"):
            view = row.get(size)
            if not isinstance(view, dict) or not {"overflow", "keys", "tab"} <= view.keys():
                return "BLOCKED"
            if view["overflow"] > 1 or view["keys"] <= 50 or view["tab"] != "단축키":
                return "FAIL"
        return "PASS" if all(row[k] == v for k, v in expected.items()) else "FAIL"
    if name == "WIN.F05.KEYS":
        expected = {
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
        if not expected.keys() <= row.keys():
            return "BLOCKED"
        return "PASS" if all(row[k] == v for k, v in expected.items()) else "FAIL"
    if name == "WIN.OPEN":
        wanted = {
            "cancelPreserved": True,
            "knownId": "t",
            "addedId": "external",
            "switched": True,
            "reportStates": ["complete", "pending", "complete"],
            "reportTarget": "c",
        }
        if not wanted.keys() <= row.keys():
            return "BLOCKED"
        if any(row[k] != v for k, v in wanted.items()):
            return "FAIL"
        window = row.get("window") or {}
        task = window.get("label")
        if not task or "title" not in window or "titleAfterSwitch" not in row:
            return "BLOCKED"
        return "PASS" if window["title"] == row["titleAfterSwitch"] == task else "FAIL"
    if name == "WIN.DETAIL":
        if not all(
            len(row.get(key, [])) == 2 for key in ("handles", "labels", "ids", "openMs")
        ):
            return "BLOCKED"
        if not {"closedMs", "peerAlive", "remaining"} <= row.keys():
            return "BLOCKED"
        ok = (
            len(set(row["handles"])) == 2
            and len(set(row["labels"])) == 2
            and row["ids"] == ["c", "c"]
            and row["peerAlive"]
            and row["remaining"] == 0
            and all(0 <= ms <= 10000 for ms in [*row["openMs"], row["closedMs"]])
        )
        return "PASS" if ok else "FAIL"
    if name == "WIN.DPI":
        return dpi_verdict(row)
    if name == "WIN.REPORT":
        expected = {"unsat", "sat", "unknown"}
        for report in row.get("reports", []):
            if not {"status", "claim", "htmlInert", "matches"} <= report.keys():
                return "BLOCKED"
            if (
                not report["matches"]
                or not report["htmlInert"]
                or report["claim"] != "c"
                or report["status"] not in expected
            ):
                return "FAIL"
            if report["status"] == "sat" and not (
                report.get("steam") and report.get("oil")
            ):
                return "BLOCKED"
            if report["status"] == "unknown" and not report.get("reason"):
                return "BLOCKED"
            expected.remove(report["status"])
        return "BLOCKED" if expected else "PASS"
    if name == "WIN.HEAP":
        return heap_verdict(row)
    return "BLOCKED"


def explain(name, attempts, status):
    if status == "FAIL":
        return next(
            (a["failure"] for a in attempts if a.get("failure")),
            "native check or desktop isolation failed",
        )
    if status == "BLOCKED" and attempts:
        if name == "WIN.DPI":
            return "앱·그래프 배율 또는 WebView2 150%·200% 증거 부족"
        if name == "WIN.HEAP":
            return "자원 해제 또는 측정 증거 부족"
    return "native check or desktop evidence incomplete"
