"""Extended host-memory measurements. A slope is not proof of a leaked resource."""

import math
from itertools import combinations, pairwise
from statistics import median

from .windows_cases import heap_verdict, medians

PROTOCOL = "D06-private-v1-10x5-250ms"
REPEATS = 3
NO_REFERENCE = "비교할 이전 정상 빌드의 동일 환경 측정 3회 필요"


def summarize(row):
    status = heap_verdict(row)
    if status != "PASS":
        return {"status": status}
    m = medians(row["blocks"])
    delta = [a - b for a, b in zip(m["app"], m["control"])]

    def slope(values):
        # Median of all pairwise slopes. Block centres are ten cycles apart.
        return median(
            (values[j] - values[i]) / ((j - i) * 10)
            for i, j in combinations(range(5), 2)
        )

    def steps(values):
        return [b - a for a, b in pairwise(values)]

    return {
        "status": "PASS",
        "medians": m,
        "netBytes": delta[-1] - delta[0],
        "slope": slope(delta),
        "hostSlope": slope(m["app"]),
        "controlNoise": median(abs(n) for n in steps(m["control"])) / 10,
        "risingSteps": sum(
            a > 0 and b > 0 for a, b in zip(steps(m["app"]), steps(delta))
        ),
    }


def baseline(report, commit, environment):
    """Only explicitly selected, comparable measurements from a different, clean build."""
    try:
        checkout = report["checkout"]
        memory = report["memory"]
        samples = memory["samples"]
        if (
            report["ci"] != "PASS"
            or not checkout["before"]["inputs"]
            or not checkout["before"]["commit"]
            or checkout["before"]["commit"] == commit
            or checkout["before"] != checkout["after"]
            or memory["environment"] != environment
            or memory["regression"] is not False
            or (
                memory["status"] != "PASS"
                and not (
                    memory["status"] == "BLOCKED"
                    and memory.get("reason") == NO_REFERENCE
                    and memory.get("baseline") is None
                )
            )
            or len(environment["webview"]) != 2
            or not all(environment["webview"])
            or environment["webview"][0] != environment["webview"][1]
            or len(samples) != REPEATS
            or len({s["desktop"] for s in samples}) != REPEATS
        ):
            return None
        for s in samples:
            if (
                s["status"] != "PASS"
                or not s["desktop"]
                or s["webview"] != environment["webview"]
                or not all(
                    math.isfinite(s[k]) for k in ("slope", "hostSlope", "controlNoise")
                )
                or s["controlNoise"] < 0
            ):
                return None
        return samples
    except (KeyError, TypeError, ValueError, OverflowError):
        return None


def _probability(new, prior):
    # One-sided exact rank permutation test. Count ties conservatively.
    slopes = new + prior
    scores = [sum((x > y) + 0.5 * (x == y) for y in slopes) for x in slopes]
    observed = sum(scores[: len(new)])
    ranks = list(combinations(scores, len(new)))
    return sum(sum(r) >= observed for r in ranks) / len(ranks)


def assess(samples, prior):
    result = {
        "samples": samples,
        "status": "BLOCKED",
        "warning": False,
        "regression": False,
        "reason": "독립 메모리 측정 3회 필요",
    }
    if any(s["status"] == "FAIL" for s in samples):
        return dict(
            result, status="FAIL", reason="확장 검사 중 자원 잔존 또는 실앱 검사 실패"
        )
    if len(samples) != REPEATS or any(s["status"] != "PASS" for s in samples):
        return result
    # Do not infer sustained growth from an initial jump or control noise.
    ongoing = [
        s["risingSteps"] >= 3 and min(s["slope"], s["hostSlope"]) > s["controlNoise"]
        for s in samples
    ]
    result.update(persistentRuns=sum(ongoing), warning=sum(ongoing) >= 2)
    if not prior or len(prior) != REPEATS:
        return dict(result, reason=NO_REFERENCE)
    old = [s["slope"] for s in prior]
    center = median(old)
    mad = median(abs(s - center) for s in old)
    band = max(0, center) + max(3 * mad, median(s["controlNoise"] for s in prior))
    slopes = [s["slope"] for s in samples]
    prob = _probability(slopes, old)
    # Between-build separation can be significant even with non-monotonic
    # samples within each application. Never suppress it with the warning rule.
    regression = min(slopes) > band and prob <= 0.05
    result.update(
        pValue=prob, priorSlopes=old, naturalUpper=band, regression=regression
    )
    if regression:
        return dict(
            result,
            reason="보정 기울기가 이전 빌드의 변동 폭을 유의하게 초과함 · 정기 진단에서 원인 조사 필요",
        )
    return dict(result, status="PASS", reason="")
