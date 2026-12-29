"""Q28 decisions. These functions never launch an app or publish an artifact."""

import json
import re
import tomllib
from collections import Counter
from hashlib import sha256
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
AUTOMATED = ("pytest", "rust", "node", "vitest")
NATIVE = ("win_dev", "windows")
CI_RUNNERS = (*AUTOMATED, *NATIVE)
REQUIRED = ("tests", "lint", "rust", "frontend")


def unchanged(before, after):
    return bool(
        before and before.get("commit") and before.get("inputs") and before == after
    )


def verdict(states):
    values = list(states)
    if "FAIL" in values:
        return "FAIL"
    if not values or any(v != "PASS" for v in values):
        return "BLOCKED"
    return "PASS"


def harness_verdict(report):
    checks = [c for c in report.get("checks", []) if c.get("required")]
    states = [report.get("status"), *(c.get("status") for c in checks)]
    if Counter(c.get("name") for c in checks) != Counter(REQUIRED):
        states.append("BLOCKED")
    if (
        report.get("missing")
        or report.get("forbidden")
        or report.get("mutated_by_checks")
    ):
        states.append("BLOCKED")
    return verdict(states)


def evaluate(attempts, required):
    """Fresh retries do not erase earlier failures or unobserved cleanup."""
    states = [a["status"] for a in attempts]
    if len(attempts) < required:
        states.append("BLOCKED")
    return verdict(states)


def duration(last_not_ready, first_ready, limit):
    """Measured interval in integer milliseconds. An exact reading has equal bounds."""
    if last_not_ready > first_ready or last_not_ready < 0:
        return "BLOCKED"
    if first_ready <= limit:
        return "PASS"
    if last_not_ready >= limit:
        return "FAIL"
    return "BLOCKED"


def cleanup(remaining, forced=False, planned=False):
    if forced and not planned:
        return "FAIL"
    if remaining is None:
        return "BLOCKED"
    return "PASS" if remaining == 0 else "FAIL"


def memory(samples, control, retained):
    if retained:
        return "FAIL"
    if retained is None or len(samples) != 5 or len(control) != 5:
        return "BLOCKED"
    delta = [v - reference for v, reference in zip(samples, control)]
    if samples[0] < samples[2] < samples[4] and delta[0] < delta[2] < delta[4]:
        return "BLOCKED"
    # Only clear an unambiguous plateau. An inconclusive trend needs another run.
    if len(set(samples[2:])) > 1 or len(set(delta[2:])) > 1:
        return "BLOCKED"
    return "PASS"


def mutation(detected, equivalent):
    if detected or equivalent is True:
        return "PASS"
    return "FAIL" if equivalent is False else "BLOCKED"


def artifact(candidate, tested, smoke, fresh):
    if candidate and tested and candidate != tested:
        return "FAIL"
    return verdict([smoke, "PASS" if fresh and candidate and tested else "BLOCKED"])


def reusable(previous, current):
    # Final file checks and smoke tests always require fresh evidence.
    fields = ("dependencies", "runtime", "criteria", "behavior", "expected")
    return (
        current.get("kind") == previous.get("kind") == "windows"
        and bool(current.get("reuse_reason"))
        and current.get("reviewed") is True
        and previous.get("status") == "PASS"
        and all(previous.get(k) for k in ("build", "expected", "observed", "source"))
        and all(current.get(k) and current[k] == previous.get(k) for k in fields)
    )


def catalog():
    return tomllib.loads((HERE / "cases.toml").read_text("utf-8"))


def decisions():
    rows = (ROOT / "docs/DECISIONS.md").read_text("utf-8").splitlines()
    return {
        parts[2]: parts[5:7]
        for line in rows
        if line.startswith("| ")
        and (parts := [v.strip() for v in line.split("|")])[1].isdigit()
    }


def expand(data):
    for group in data["behavior"]:
        for case in group["cases"]:
            yield {
                **{k: v for k, v in group.items() if k != "cases"},
                "version": data["targets"][group["scope"]],
                **data["environment"][group["runner"]],
                "repeats": 1,
                **case,
                "case": group["id"] + "." + case["key"],
            }


def test_key(case):
    if case["runner"] == "rust":
        return case["test"]
    return case["source"] + "::" + case["test"]


def reference(case):
    """Point to the exact test assertions without storing source snippets."""
    path = ROOT / case["source"]
    name = case["test"].split("::")[-1].split("[")[0]
    if path.is_file():
        for i, line in enumerate(path.read_text("utf-8").splitlines(), 1):
            if name in line:
                return f"{case['source']}#L{i}"
    return None


def digest(value):
    return sha256(
        json.dumps(value, sort_keys=True, ensure_ascii=False).encode()
    ).hexdigest()


def affected(ids, records):
    """Include later replacements, even if the changed decision is in a different Q."""
    related = set(ids)
    while True:
        changed = {
            key
            for key, (kind, _) in records.items()
            if related.intersection(re.findall(r"[BQ]\d+-\d+", kind))
        }
        if changed <= related:
            return {key: records.get(key) for key in related}
        related.update(changed)


def fingerprints(data, records):
    """Review signatures use LF on every checkout. The runner cannot approve changes."""
    result = {}
    for group in data["behavior"]:
        files = [group["source"], *group.get("dependencies", [])]
        env = data["environment"][group["runner"]]
        files += env.get("shared", [])
        history = data["history"] if group["id"] == "TRACE" else {}
        result[group["id"]] = digest(
            [
                group,
                env,
                data["targets"][group["scope"]],
                affected([*group["decisions"], *history], records),
                history,
                {
                    k: data["history"][k]
                    for k in group["decisions"]
                    if k in data["history"]
                },
                data["retention"] if group["id"] == "TRACE" else None,
                {
                    path: (ROOT / path).read_text("utf-8")
                    if (ROOT / path).is_file()
                    else None
                    for path in sorted(set(files))
                },
            ]
        )
    return result


def audit(data, records, reviewed):
    issues = []
    seen = set()
    selectors = set()
    fields = (
        "case",
        "version",
        "given",
        "input",
        "expected",
        "keep",
        "cleanup",
        "environment",
        "source",
        "test",
        "decisions",
    )
    for case in expand(data):
        key = case["case"]
        if key in seen:
            issues.append(f"{key}: duplicate case")
        seen.add(key)
        if any(not case.get(k) for k in fields) or case["repeats"] not in (1, 3):
            issues.append(f"{key}: incomplete definition")
        if set(case["decisions"]) - records.keys():
            issues.append(f"{key}: unknown decision")
        if case["runner"] not in CI_RUNNERS:
            if not case.get("reason"):
                issues.append(f"{key}: missing reason")
            continue
        selector = (case["runner"], test_key(case))
        if selector in selectors:
            issues.append(f"{key}: duplicate test assignment")
        selectors.add(selector)
        if not reference(case):
            issues.append(f"{key}: missing test")
    actual = fingerprints(data, records)
    if len(actual) != len(data["behavior"]):
        issues.append("duplicate behavior")
    for key in sorted(actual.keys() | reviewed.keys()):
        if actual.get(key) != reviewed.get(key):
            issues.append(f"{key}: review required")
    return issues


def reconcile(cases, results):
    """Match actual runner events. Never infer individual passes from an exit code."""
    evidence = []
    pending = []
    expected = set()
    for case in cases:
        key = case["runner"], test_key(case)
        expected.add(key)
        attempts = results.get(key, [])
        status = evaluate(attempts, case["repeats"])
        reason = ""
        if status == "BLOCKED":
            reason = case.get("reason") or (
                "필수 사례 미실행" if not attempts else "건너뜀 또는 반복 증거 부족"
            )
        evidence.append(
            {
                **case,
                "status": status,
                "reason": reason,
                "observed": attempts,
                "assertions": reference(case) if attempts else None,
            }
        )
    for runner, name in sorted(results.keys() - expected):
        pending.append(f"{runner}: unregistered test {name}")
    return evidence, pending
