"""Collect headless and isolated Win32 Q28 evidence without publishing a build."""

import argparse
import importlib.metadata
import json
import platform
import re
import shutil
import subprocess
import sys
import tempfile
import tomllib
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime
from hashlib import sha256
from pathlib import Path
from xml.etree import ElementTree

from . import lessons, trend, win_dev, windows_cases
from . import policy as p


def command(args, cwd=p.ROOT, timeout=600):
    return subprocess.run(
        args,
        cwd=cwd,
        timeout=timeout,
        check=False,
        capture_output=True,
        encoding="utf-8",
        errors="replace",
        creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
    )


def run_harness():
    task = command(["uv", "run", "--locked", "harness", "verify"], timeout=2500)
    report = json.loads(task.stdout)
    status = p.harness_verdict(report)
    if task.returncode and status == "PASS":
        status = "FAIL"
    return {
        "status": status,
        "digest": report.get("digest"),
        "checks": [
            {k: c.get(k) for k in ("name", "status", "actual", "duration_seconds")}
            for c in report.get("checks", [])
        ],
    }


def snapshot():
    try:
        return checkout_inputs()
    except (OSError, subprocess.TimeoutExpired):
        return None


def checkout_inputs():
    """Bind all phases to the same checkout, including edits outside HEAD."""
    paths = command(
        ["git", "ls-files", "--cached", "--others", "--exclude-standard", "-z"]
    )
    rev = command(["git", "rev-parse", "--verify", "HEAD"])
    if paths.returncode or rev.returncode:
        return None
    files = {}
    for name in sorted(set(paths.stdout.split("\0")) - {""}):
        path = p.ROOT / name
        if path.is_symlink() or not path.is_file():
            return None
        files[name] = sha256(path.read_bytes()).hexdigest()
    return {"commit": rev.stdout.strip(), "inputs": p.digest(files)}


def path_in_project(filename):
    return Path(filename).resolve().relative_to(p.ROOT).as_posix()


def junit(file, runner):
    for item in ElementTree.parse(file).iter("testcase"):
        src = (
            item.attrib["classname"].replace(".", "/") + ".py"
            if runner == "pytest"
            else path_in_project(item.attrib["file"])
        )
        status = "PASS"
        if item.find("skipped") is not None:
            status = "BLOCKED"
        if item.find("error") is not None or item.find("failure") is not None:
            status = "FAIL"
        metrics = {
            prop.get("name"): int(prop.get("value"))
            for prop in item.findall("properties/property")
            if prop.get("name")
            in {"exitCode", "count", "steamKW", "oilKW", "mutantDetections"}
        }
        yield (
            src + "::" + item.attrib["name"],
            status,
            float(item.get("time", 0)) * 1000,
            metrics,
        )


def rust(text):
    for test, result in re.findall(
        r"^test (\S+) \.\.\. (ok|FAILED|ignored)\b", text, re.MULTILINE
    ):
        yield (
            test,
            {"ok": "PASS", "FAILED": "FAIL", "ignored": "BLOCKED"}[result],
            None,
            {},
        )


def vitest(file):
    for suite in json.loads(file.read_bytes())["testResults"]:
        src = path_in_project(suite["name"])
        for item in suite["assertionResults"]:
            status = {"passed": "PASS", "failed": "FAIL"}.get(item["status"], "BLOCKED")
            metrics = {
                k: v
                for k, v in item.get("meta", {}).items()
                if k
                in {
                    "seed",
                    "placements",
                    "x",
                    "y",
                    "commands",
                    "selections",
                    "capturedAfterEsc",
                }
                and isinstance(v, (bool, int))
            }
            yield src + "::" + item["fullName"], status, item.get("duration"), metrics


def confirm(runner, tmp, commands, repeat):
    # The normal harness intentionally only returns group outcomes. Collect
    # fresh case-level results, without treating a later pass as a retry.
    file = tmp / f"{runner}-{repeat}.xml"
    if runner == "pytest":
        result = command(
            [sys.executable, *commands["tests"]["command"][1:], f"--junitxml={file}"]
        )
        rows = junit(file, runner)
    elif runner == "rust":
        args = [
            *commands["rust"]["command"],
            "--",
            "--format",
            "pretty",
            "--color",
            "never",
        ]
        result = command(args)
        rows = rust(result.stdout)
    elif runner == "node":
        sources = sorted(str(f) for f in (p.ROOT / "tests").glob("desktop-*.test.mjs"))
        result = command(
            [
                "node",
                "--test",
                "--test-reporter=junit",
                f"--test-reporter-destination={file}",
                *sources,
            ]
        )
        rows = junit(file, runner)
    else:
        file = tmp / "vitest.json"
        result = command(
            [
                "node",
                "node_modules/vitest/vitest.mjs",
                "run",
                "--environment",
                "jsdom",
                "--reporter=json",
                f"--outputFile={file}",
            ],
            cwd=p.ROOT / "tests/frontend",
        )
        rows = vitest(file)
    return result.returncode, list(rows)


def runtime():
    packages = p.ROOT / "tests/frontend/node_modules"
    versions = {}
    for name in ("jsdom", "vitest", "vite"):
        file = packages / name / "package.json"
        versions[name] = (
            json.loads(file.read_bytes())["version"] if file.is_file() else None
        )
    return {
        "os": platform.system(),
        "os_version": platform.version(),
        "python": platform.python_version(),
        "pytest": importlib.metadata.version("pytest"),
        "z3": importlib.metadata.version("z3-solver"),
        **{
            tool: command([tool, "--version"]).stdout.strip()
            if shutil.which(tool)
            else None
            for tool in ("node", "rustc", "cargo")
        },
        **versions,
    }


def collect(cases, tmp, commands):
    results = defaultdict(list)
    issues = []
    with ThreadPoolExecutor(max_workers=len(p.AUTOMATED)) as pool:
        jobs = [
            pool.submit(collect_runner, runner, cases, tmp, commands)
            for runner in p.AUTOMATED
        ]
        for job in jobs:
            events, problems = job.result()
            results.update(events)
            issues.extend(problems)
    return results, issues


def collect_runner(runner, cases, tmp, commands):
    results = defaultdict(list)
    issues = []
    required = [c for c in cases if c["runner"] == runner]
    for index in range(1, max(c["repeats"] for c in required) + 1):
        start = datetime.now(UTC).isoformat()
        try:
            code, rows = confirm(runner, tmp, commands, index)
        except (
            OSError,
            ValueError,
            KeyError,
            ElementTree.ParseError,
            subprocess.TimeoutExpired,
        ) as exc:
            issues.append(
                {
                    "status": "BLOCKED",
                    "runner": runner,
                    "attempt": index,
                    "reason": type(exc).__name__,
                }
            )
            continue
        if code or not rows:
            issues.append(
                {
                    "status": "FAIL" if code else "BLOCKED",
                    "runner": runner,
                    "attempt": index,
                    "reason": f"exit {code}, {len(rows)} tests",
                }
            )
        seen = set()
        for name, status, ms, metrics in rows:
            if name in seen:
                issues.append(
                    {
                        "status": "BLOCKED",
                        "runner": runner,
                        "attempt": index,
                        "reason": "duplicate runner event",
                    }
                )
                continue
            seen.add(name)
            results[runner, name].append(
                {
                    "attempt": index,
                    "started": start,
                    "status": status,
                    "duration_ms": ms,
                    "exit": code,
                    "values": metrics,
                }
            )
        for case in required:
            if index <= case["repeats"] and p.test_key(case) not in seen:
                issues.append(
                    {
                        "status": "BLOCKED",
                        "runner": runner,
                        "attempt": index,
                        "reason": "missing " + case["case"],
                    }
                )
    return results, issues


def gate_status(statuses, evidence):
    # Missing physical equipment or a baseline affects only its own gate.
    # A confirmed failure while executing either check is always visible.
    ci = p.verdict(
        [
            *statuses,
            *(
                c["status"]
                for c in evidence
                if c["runner"] in p.CI_RUNNERS
                or (c["runner"] in ("compatibility", "trend") and c["status"] == "FAIL")
            ),
        ]
    )

    def gate(group):
        return p.verdict(c["status"] for c in evidence if c["runner"] == group)

    return (
        ci,
        gate("compatibility"),
        gate("trend"),
        p.verdict(
            [
                ci,
                *(c["status"] for c in evidence),
                *("BLOCKED" for c in evidence if c.get("release_hold")),
            ]
        ),
    )


def memory_result(samples, baseline_path, commit, runtime_info):
    environment = {
        "protocol": trend.PROTOCOL,
        "os": runtime_info["os_version"],
        "node": runtime_info["node"],
        "arch": platform.machine(),
        "webview": samples[0]["webview"] if samples else None,
    }
    if samples is None:
        return {
            "status": "BLOCKED",
            "reason": "메모리 확장 검사 미실행 · --extended",
            "warning": False,
            "samples": [],
        }
    reference = None
    if baseline_path:
        try:
            previous = json.loads(baseline_path.read_bytes())
            reference = trend.baseline(previous, commit, environment)
        except (OSError, ValueError):
            reference = None
    result = trend.assess(samples, reference)
    result.update(
        environment=environment,
        baseline=previous["checkout"]["before"]["commit"] if reference else None,
    )
    if (
        result["status"] != "FAIL"
        and samples
        and (
            any(
                not s["desktop"]
                or len(s["webview"]) != 2
                or not all(s["webview"])
                or s["webview"][0] != s["webview"][1]
                or s["webview"] != environment["webview"]
                for s in samples
            )
            or len({s["desktop"] for s in samples}) != len(samples)
        )
    ):
        result.update(
            status="BLOCKED",
            reason="측정 환경 또는 독립 실행 증거 불일치",
            regression=False,
        )
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--release", action="store_true", help="require external evidence too"
    )
    parser.add_argument(
        "--review", action="store_true", help="show changes without approving them"
    )
    parser.add_argument(
        "--extended",
        action="store_true",
        help="repeat memory checks on three independent desktops",
    )
    parser.add_argument(
        "--memory-baseline", type=Path, help="known-good prior extended evidence.json"
    )
    parser.add_argument(
        "--compatibility",
        action="store_true",
        help="require actual Windows DPI transitions",
    )
    options = parser.parse_args()
    samples = (
        [] if options.extended or options.release or options.memory_baseline else None
    )
    before = snapshot()
    data = p.catalog()
    records = p.decisions()
    reviewed = json.loads((p.HERE / "reviewed.json").read_text("utf-8"))
    audit = p.audit(data, records, reviewed)
    plans = {}
    try:
        plans = lessons.prepare(lessons.load())
        audit.extend(lessons.issues(plans))
    except (ValueError, KeyError, OSError) as error:
        audit.append(f"D11: {error}")
    if options.review:
        current = p.fingerprints(data, records)
        print(
            json.dumps(
                {
                    "pending": audit,
                    "current": {
                        k: v for k, v in current.items() if reviewed.get(k) != v
                    },
                },
                ensure_ascii=False,
                indent=2,
            )
        )
        return 2 if audit else 0

    started = datetime.now(UTC)
    parent = p.ROOT / ".harness/ci"
    parent.mkdir(exist_ok=True, parents=True)
    out = Path(tempfile.mkdtemp(prefix=started.strftime("%Y%m%dT%H%M%SZ-"), dir=parent))
    cases = list(p.expand(data))
    commands = tomllib.loads((p.ROOT / "harness.toml").read_text("utf-8"))["checks"]
    try:
        harness = run_harness()
    except (OSError, ValueError, subprocess.TimeoutExpired) as exc:
        harness = {"status": "BLOCKED", "reason": type(exc).__name__}
    with tempfile.TemporaryDirectory(dir=out) as temp:
        results, issues = collect(cases, Path(temp), commands)
    native = [case for case in cases if case["runner"] in p.NATIVE]
    if before and harness["status"] == "PASS" and not audit:
        native_results, problems = win_dev.run_cases(
            native, out, before["commit"], samples
        )
        results.update(native_results)
        issues.extend(problems)
    else:
        issues.append(
            {"status": "BLOCKED", "reason": "native prerequisites incomplete"}
        )
    evidence, unregistered = p.reconcile(cases, results)
    for case in evidence:
        if case["runner"] in p.NATIVE:
            case["evidence"] = win_dev.SUITES[case["test"]]
            for item in issues:
                if item.get("case") == case["case"]:
                    case["status"] = p.verdict([case["status"], item["status"]])
                    case["reason"] = item["reason"]
    runtime_info = runtime()
    measurement = memory_result(
        samples, options.memory_baseline, (before or {}).get("commit"), runtime_info
    )
    dpi = next(c for c in evidence if c["case"] == "WIN.DPI")
    physical = windows_cases.compatibility(
        dpi["observed"][0] if dpi["observed"] else {}
    )
    if dpi["status"] != "PASS" and physical["status"] != "FAIL":
        physical.update(
            status=dpi["status"], reason=dpi["reason"] or "배율 검사 또는 격리 실패"
        )
    for case in evidence:
        if case["runner"] in ("compatibility", "trend"):
            result = physical if case["runner"] == "compatibility" else measurement
            ran = (
                bool(dpi["observed"])
                if case["runner"] == "compatibility"
                else bool(samples)
            )
            case.update(
                status=result["status"],
                reason=result["reason"],
                observed=[dict(result, attempt=1)] if ran else [],
                assertions=p.reference(case) if ran else None,
            )
    after = snapshot()
    if not p.unchanged(before, after):
        issues.append(
            {"status": "BLOCKED", "reason": "검사 전후 소스 또는 기준 불일치"}
        )
    for message in audit + unregistered:
        issues.append({"status": "BLOCKED", "reason": message})
    statuses = [harness["status"], *(i["status"] for i in issues)]
    ci, compatibility, extended, release = gate_status(statuses, evidence)
    report = {
        "schema": data["schema"],
        "run": out.name,
        "started": started.isoformat(),
        "checkout": {"before": before, "after": after},
        "criteria": p.digest(data),
        "runtime": runtime_info,
        "memory": measurement,
        "compatibility": compatibility,
        "extended": extended,
        "harness": harness,
        "issues": issues,
        "lessons": lessons.results(plans, evidence),
        "ci": ci,
        "retention": data["retention"],
        "release": release,
        "releaseHolds": [c["release_hold"] for c in evidence if c.get("release_hold")],
        "cases": evidence,
    }
    dest = out / "evidence.json"
    dest.write_text(json.dumps(report, indent=2, ensure_ascii=False), encoding="utf-8")
    print(f"CI {ci} / release {release} / {dest.relative_to(p.ROOT)}")
    for issue in issues:
        print(issue)
    print(
        f"Compatibility {compatibility} / memory {measurement['status']} · {measurement['reason']}"
    )
    if measurement["warning"]:
        print("WARN · 반복된 메모리 증가 추세 · 정밀 분석 필요")
    for hold in report["releaseHolds"]:
        print("Release BLOCKED ·", hold)
    if physical["reason"]:
        print(physical["reason"])
    selected = [ci]
    if options.release:
        selected.append(release)
    if options.compatibility:
        selected.append(compatibility)
    if options.extended or options.memory_baseline:
        selected.append(extended)
    return {"PASS": 0, "FAIL": 1, "BLOCKED": 2}[p.verdict(selected)]


if __name__ == "__main__":
    raise SystemExit(main())
