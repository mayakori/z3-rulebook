"""Case-specific evidence for native Rulegraph tests, independent of desktop isolation."""

import math
import shutil
from statistics import median
from unittest.mock import patch

from .policy import memory, verdict


def suite_timeout(name):
    """Watchdog only. Each reader still has 10 s to open and 10 s to close."""
    cycles = 10 + 2 * 5 * 10 if name == "heap" else 0
    return 300 + cycles * (10 + 10 + 0.1)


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


def _memory(blocks):
    if not isinstance(blocks, list) or len(blocks) != 5:
        return "BLOCKED", "missing", {}
    fields = ("app", "control", "appHandles", "controlHandles")
    for block in blocks:
        if len(block) != 10:
            return "BLOCKED", "missing", {}
        for point in block:
            if point.get("retained"):
                return "FAIL", "retained", {}
            if point.get("retained") != 0 or not all(
                type(point.get(key)) is int and point[key] > 0 for key in fields
            ):
                return "BLOCKED", "missing", {}
    m = {k: [median(p[k] for p in block) for block in blocks] for k in fields}

    def increasing(series):
        return series[0] < series[2] < series[4]

    for app, control in (("app", "control"), ("appHandles", "controlHandles")):
        difference = [a - b for a, b in zip(m[app], m[control])]
        if increasing(m[app]) and increasing(difference):
            return "BLOCKED", "growth:" + app, m
        if increasing(m[control]):
            return "BLOCKED", "growth:" + control, m
    status = memory(m["app"], m["control"], 0)
    return status, "stable" if status == "PASS" else "ambiguous", m


def heap_verdict(row):
    first, reason, medians = _memory(row.get("blocks"))
    row["measurements"] = [{"medians": medians, "finding": reason}]
    if "additional" in row:
        second, finding, medians = _memory(row["additional"])
        row["measurements"].append({"medians": medians, "finding": finding})
        # Only an ambiguous warm-up pattern can be resolved by further measurement.
        if reason == "ambiguous":
            return second
        return verdict([first, second])
    return first


def validate(name, row):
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
        return "PASS" if all(row[k] == v for k, v in wanted.items()) else "FAIL"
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
        required = {(100, 1), (50, 1), (200, 1), (100, 0.04), (100, 3), (120, 1.1)}
        displayed = set()
        for r in row.get("scales", []):
            if (
                not {
                    "app",
                    "graph",
                    "dpi",
                    "error",
                    "click",
                    "drag",
                    "cancelled",
                    "captureReleased",
                }
                <= r.keys()
            ):
                return "BLOCKED"
            if len(r["error"]) != 2 or not r["dpi"]:
                return "BLOCKED"
            if (
                r.get("threshold") != 5
                or r.get("shortDistance") != 4
                or r.get("beforeClick", "missing") is not None
                or r.get("afterClick") != "t"
            ):
                return "FAIL"
            if not r.get("emulated"):
                displayed.add(r["dpi"])
            if any(not math.isfinite(e) or abs(e) > 1 for e in r["error"]) or not all(
                r[k] is True for k in ("click", "drag", "cancelled", "captureReleased")
            ):
                return "FAIL"
            required.discard((r["app"], r["graph"]))
        if row.get("resetPreservedGraph") is False:
            return "FAIL"
        if required or row.get("resetPreservedGraph") is not True or len(displayed) < 2:
            return "BLOCKED"
        return "PASS"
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
        if any(
            point.get("retained")
            for part in ("blocks", "additional")
            for block in row.get(part, [])
            for point in block
        ):
            return "FAIL"
        if row.get("warmup") != 10:
            return "BLOCKED"
        return heap_verdict(row)
    return "BLOCKED"


def explain(name, attempts, status):
    if status == "FAIL":
        return next(
            (a["failure"] for a in attempts if a.get("failure")),
            "native check or desktop isolation failed",
        )
    if status == "BLOCKED" and attempts:
        row = attempts[0]
        if name == "WIN.DPI":
            readings = sorted(
                {
                    r["dpi"]
                    for r in row.get("scales", [])
                    if r.get("dpi") and not r.get("emulated")
                }
            )
            if len(readings) < 2:
                return f"Windows DPI 변경 실측 대기 · 관측값 {readings}"
        if name == "WIN.HEAP":
            findings = [v["finding"] for v in row.get("measurements", [])]
            if "growth:app" in findings:
                return "대조군 대비 메모리 증가 의심 · 원인 확인 대기"
            if "growth:appHandles" in findings:
                return "대조군 대비 핸들 증가 의심 · 원인 확인 대기"
            return "메모리 및 대조군 안정성 미확인 · " + ", ".join(findings)
    return "native check or desktop evidence incomplete"
