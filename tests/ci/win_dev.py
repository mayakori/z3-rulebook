"""Run native CI suites on private Win32 desktops. Never fall back to Default."""

import argparse
import json
import math
import os
import shutil
import subprocess
import tempfile
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
from pathlib import Path

from . import trend, windows_cases
from .policy import ROOT, test_key, verdict

SUITES = {
    "F04-SESSIONS": "installed",
    "WIN-OPEN": "open",
    "WIN-DETAIL": "detail",
    "WIN-DPI": "dpi",
    "WIN-REPORT": "report",
    "WIN-HEAP": "heap",
    "F05.KEYS": "f05",
    "F07.MULTI": "f07",
    "F08.UNDO": "f08",
    "F16.READING": "f16",
    "Q14.PINS": "q14",
    "Q15.NAV": "q15",
    "F18.CANVASES": "f18",
    "F13.SETTINGS": "f13",
    "F15.CAPTION": "f15",
    "F09B.PALETTE": "f09b",
    "F14.CLI": "f14",
    "WIN_DEV-SHARED": "shared",
    "WIN_DEV-REBUILD": "rebuild",
    "WIN_DEV-KILL": "kill",
}


def installed_evidence(row):
    distinct = {"sessionIds": 4, "pids": 2, "windows": 2}
    required = {
        "cancelled": 0,
        "independentViews": True,
        "externalChanges": [True, True],
        "reportChanges": [True, True],
        "siblingUpdated": True,
        "restoredChildInput": True,
        "folderSwitch": True,
        "missing": True,
        "remaining": 0,
    }
    fields = distinct.keys() | required.keys() | {"folders", "restored", "restoredOwners"}
    if not fields <= row.keys():
        return "BLOCKED"
    for key, count in distinct.items():
        values = row[key]
        if not isinstance(values, list) or len(values) != count:
            return "BLOCKED"
        if not all(values) or len(set(values)) != count:
            return "FAIL"
    folders = row["folders"]
    if not isinstance(folders, list) or len(folders) != 2 or not all(folders):
        return "BLOCKED"
    if folders[0] != folders[1] or row["restored"] != folders:
        return "FAIL"
    owners = row["restoredOwners"]
    if not isinstance(owners, list) or len(owners) != 2 or not all(
        isinstance(o, dict) and {"pid", "hwnd", "sessionId"} <= o.keys() for o in owners
    ):
        return "BLOCKED"
    if (
        any(type(o["pid"]) is not int or o["pid"] <= 0 or not o["hwnd"] for o in owners)
        or owners[0]["pid"] == owners[1]["pid"]
        or owners[0]["hwnd"] == owners[1]["hwnd"]
        or [o["sessionId"] for o in owners] != row["sessionIds"][2:]
    ):
        return "FAIL"
    return "PASS" if all(row[k] == v for k, v in required.items()) else "FAIL"


def validate(case, state, events, attempts):
    """Evaluate the driver's verdict together with independent host observations."""
    if any(a["status"] == "FAIL" for a in attempts) or any(
        state.get(key)
        for key in ("activeAfterDriver", "testPidsForeground", "testInput", "aborted")
    ):
        return "FAIL"
    if not state.get("id") or not state.get("before"):
        return "BLOCKED"
    if state["id"] == state["before"] or any(
        event["desktop"] != state["id"] or event["inputDesktop"] == state["id"]
        for event in events
    ):
        return "FAIL"
    if not (state.get("desktopAbsent") and state.get("desktopHandleClosed")):
        return "FAIL"
    if state.get("exit") != 0:
        return "FAIL"
    elapsed = state.get("teardownMs")
    if type(elapsed) not in (int, float) or not math.isfinite(elapsed) or elapsed < 0:
        return "BLOCKED"
    if elapsed > 10000:
        return "FAIL"
    if (
        not state.get("samples")
        or type(state.get("remoteDrives")) is not int
        or state["remoteDrives"] != 0
        or state.get("changedInput") != 0
        or state.get("before") != state.get("after")
        or state.get("notReadable") != 0
        or state.get("activeAfterDriver") != 0
        or state.get("testPidsForeground") != 0
        or state.get("testInput") != 0
        or not state.get("after")
    ):
        return "BLOCKED"
    # F14 must open the requested folder directly, without a native picker.
    required = {"automation", "Tauri", "WebView2 child"}
    required.add("reader" if case["case"] == "WIN.F14.CLI" else "folder picker")
    if case["case"] == "WIN.F15.CAPTION":
        required.update({"reader", "settings", "caption"})
    if case["case"] in ("WIN.F08.UNDO", "WIN.F09B.PALETTE", "WIN.F16.READING"):
        required.add("reader")
    if not required <= {
        e["role"] for e in events
    }:
        return "BLOCKED"
    if [(a["case"], a["attempt"]) for a in attempts] != [
        (case["case"], i) for i in range(1, case["repeats"] + 1)
    ]:
        return "BLOCKED"
    if case["case"] == "WIN_DEV.KILL":
        for attempt in attempts:
            if attempt.get("restoredSelection") is False:
                return "FAIL"
            if attempt.get("restoredSelection") is not True:
                return "BLOCKED"
            for name in ("forced", "restartExit", "siblingExit"):
                release = attempt.get(name) or {}
                ms = release.get("elapsed")
                if (
                    type(ms) not in (int, float)
                    or not math.isfinite(ms)
                    or ms < 0
                    or "remaining" not in release
                ):
                    return "BLOCKED"
                if ms > 10000 or release["remaining"] != 0:
                    return "FAIL"
            released = attempt.get("interruption", {}).get("pickerReleasedMs")
            if (
                type(released) not in (int, float)
                or not math.isfinite(released)
                or released < 0
            ):
                return "BLOCKED"
            if released > 10000:
                return "FAIL"
        if any(a.get("leftoverFiles") or a.get("leftoverAfterOpen") for a in attempts):
            return "FAIL"
        if any(
            a.get("interruption", {}).get("syncedPending") != 4
            or a.get("leftoverAfterOpen") != 0
            or a.get("leftoverFiles") != []
            for a in attempts
        ):
            return "BLOCKED"
    statuses = [a["status"] for a in attempts]
    if case["case"] == "F04_NATIVE.SESSIONS":
        if state.get("clipboardChanges") != 0:
            return "BLOCKED"
        for attempt in attempts:
            attempt["status"] = verdict(
                [attempt["status"], installed_evidence(attempt)]
            )
            statuses.append(attempt["status"])
    if case["case"].startswith("WIN."):
        if case["case"] in {"WIN.DETAIL", "WIN.REPORT", "WIN.HEAP", "WIN.F05.KEYS"} and not any(
            e["role"] == "reader" for e in events
        ):
            return "BLOCKED"
        for attempt in attempts:
            evidence = windows_cases.validate(case["case"], attempt)
            attempt["collectionStatus"] = attempt["status"]
            attempt["status"] = verdict([attempt["status"], evidence])
            statuses.append(attempt["status"])
    return verdict(statuses)


def invoke(args, folder=ROOT, env=None, timeout=600):
    result = subprocess.run(
        args,
        cwd=folder,
        timeout=timeout,
        check=True,
        capture_output=True,
        env=env,
        encoding="utf-8",
        errors="replace",
        creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
    )
    return result.stdout.strip()


def prepare(tree):
    invoke(
        [
            shutil.which("npm.cmd"),
            "--prefix",
            "tests/frontend",
            "ci",
            "--ignore-scripts",
            "--no-fund",
            "--no-audit",
        ],
        tree,
    )
    # Warm up dependencies before the 30s app startup clock, in separate targets.
    invoke(
        [
            "cargo",
            "build",
            "--locked",
            "--no-default-features",
            "--features",
            "desktop",
            "--manifest-path",
            "src-tauri/Cargo.toml",
            "--target-dir",
            ".harness/dev/target",
            "--jobs",
            "5",
            "--quiet",
        ],
        tree,
        env={
            **os.environ,
            "TAURI_CONFIG": '{"build":{"devUrl":"http://127.0.0.1:1420"}}',
        },
    )


def prepare_installed(root):
    # Reuse compiled dependencies only. Preserve the installed binary separately
    # before the worktree launcher rebuilds with its normal development flags.
    tree = root / "A"
    target = ".harness/dev/target"
    invoke(
        [
            "cargo",
            "build",
            "--locked",
            "--manifest-path",
            "src-tauri/Cargo.toml",
            "--target-dir",
            target,
            "--jobs",
            "5",
            "--quiet",
        ],
        tree,
    )
    shutil.copyfile(
        tree / target / "debug/rulegraph-preview.exe", root / "installed.exe"
    )
    for binary in ("gamerules.exe", "rulegraph-preview.exe"):
        shutil.copyfile(tree / target / "debug" / binary, root / binary)


@contextmanager
def worktrees(commit):
    parent = ROOT / ".harness"
    parent.mkdir(exist_ok=True)
    base = Path(tempfile.mkdtemp(dir=parent, prefix="win-dev-")).resolve()
    trees = []
    try:
        if base.parent != parent or not invoke(["git", "check-ignore", str(base)]):
            raise ValueError("expected a private ignored directory")
        # Only committed application inputs can be tested in a fresh checkout.
        sources = [
            "src",
            "src-tauri",
            "docs/examples",
            "tests/frontend/package.json",
            "tests/frontend/package-lock.json",
        ]
        if invoke(["git", "status", "--porcelain", "--", *sources]):
            raise ValueError("application changes not committed")
        for key in ("A", "B"):
            tree = base / key
            invoke(["git", "worktree", "add", "--detach", "--quiet", str(tree), commit])
            trees.append(tree)
        with ThreadPoolExecutor(max_workers=2) as pool:
            list(pool.map(prepare, trees))
        yield base
    finally:
        # No forced removal, and never follow a replacement path.
        for tree in trees:
            if (
                tree.resolve() != tree
                or invoke(["git", "rev-parse", "HEAD"], tree) != commit
            ):
                raise ValueError("unexpected test checkout")
            invoke(["git", "diff", "--quiet", "HEAD"], tree)
            # The Tauri CLI may normalize Cargo.toml line endings on Windows.
            invoke(["git", "add", "--", "src-tauri/Cargo.toml"], tree)
            invoke(["git", "worktree", "remove", "--", str(tree)])
        if (
            base.parent == parent
            and base.resolve() == base
            and not any((base / d).exists() for d in ("A", "B"))
        ):
            shutil.rmtree(base)


def native_observations(runner, root, dest, name, case, commit, *, extra):
    state = {}
    try:
        state = runner(root, dest, name)
        meta_path = dest / "observations.json"
        meta = json.loads(meta_path.read_bytes()) if meta_path.exists() else {}
        log = dest / "events.jsonl"
        events = (
            [json.loads(line) for line in log.read_text("utf-8").splitlines()]
            if log.exists()
            else []
        )
        attempts = meta.get("checks", [])
        status = validate(case, state, events, attempts)
        if meta.get("commit") != commit or meta.get("status") != "PASS":
            status = verdict([status, meta.get("status"), "BLOCKED"])
        return status, state, meta, attempts
    except (OSError, ValueError, KeyError, subprocess.TimeoutExpired):
        # The host recorded these independently of the driver's telemetry.
        elapsed = state.get("teardownMs")
        if (
            any(
                state.get(key)
                for key in (
                    "exit",
                    "aborted",
                    "testInput",
                    "activeAfterDriver",
                    "testPidsForeground",
                )
            )
            or state.get("desktopAbsent") is False
            or state.get("desktopHandleClosed") is False
            or (isinstance(elapsed, (int, float)) and elapsed > 10000)
        ):
            return "FAIL", state, {}, []
        if not extra:
            raise
        return "BLOCKED", state, {}, []


def run_cases(cases, out, commit, samples=None):
    if os.name != "nt" or not all(
        shutil.which(x)
        for x in ("node.exe", "powershell.exe", "cargo", "npm.cmd", "cargo-tauri")
    ):
        return {}, [
            {
                "status": "BLOCKED",
                "reason": "Windows desktop or native build tools unavailable",
            }
        ]
    from . import desktop

    results = {}
    issues = []
    try:
        with worktrees(commit) as root:
            plan = [(case, 1) for case in cases]
            if samples is not None:
                plan.extend(
                    (c, i)
                    for c in cases
                    if c["case"] == "WIN.HEAP"
                    for i in range(2, trend.REPEATS + 1)
                )
            for case, iteration in plan:
                name = SUITES[case["test"]]
                dest = out / (name if iteration == 1 else f"heap-{iteration}")
                if iteration > 1 and (not samples or samples[-1]["status"] != "PASS"):
                    continue
                if name == "installed" or (name == "f14" and not (root / "gamerules.exe").is_file()):
                    prepare_installed(root)
                if name == "report":
                    try:
                        windows_cases.prepare_reports(root)
                    except (AssertionError, ValueError, KeyError, OSError) as exc:
                        issues.append(
                            {
                                "case": case["case"],
                                "status": "FAIL",
                                "reason": f"Z3 report preparation failed: {type(exc).__name__}",
                            }
                        )
                        continue
                status, state, meta, attempts = native_observations(
                    desktop.run, root, dest, name, case, commit, extra=iteration > 1
                )
                if name == "heap" and samples is not None:
                    sample = (
                        trend.summarize(attempts[0])
                        if status == "PASS"
                        else {"status": status}
                    )
                    sample.update(
                        desktop=state.get("id"),
                        evidence=dest.name,
                        webview=[w.get("version") for w in meta.get("windows", [])],
                    )
                    samples.append(sample)
                if iteration > 1:
                    print(
                        f"TREND.MEMORY {status} ({iteration}/{trend.REPEATS})",
                        flush=True,
                    )
                    if status != "PASS":
                        break
                    continue
                key = (case["runner"], test_key(case))
                results[key] = attempts
                if status != "PASS":
                    issues.append(
                        {
                            "case": case["case"],
                            "status": status,
                            "reason": windows_cases.explain(
                                case["case"], attempts, status
                            ),
                        }
                    )
                print(f"{case['case']} {status} ({len(attempts)} attempts)", flush=True)
                if (
                    state.get("testInput")
                    or state.get("testPidsForeground")
                    or not state.get("desktopAbsent")
                ):
                    break
    except subprocess.CalledProcessError as exc:
        issues.append(
            {
                "status": "FAIL",
                "reason": f"{Path(exc.cmd[0]).name} exit {exc.returncode}",
            }
        )
    except (OSError, ValueError, KeyError, subprocess.TimeoutExpired) as exc:
        issues.append(
            {
                "status": "BLOCKED",
                "reason": f"Windows runner unavailable: {type(exc).__name__}",
            }
        )
    return results, issues


def preview():
    parser = argparse.ArgumentParser()
    parser.add_argument("--preview", type=Path, required=True)
    args = parser.parse_args()
    from . import desktop

    parent = ROOT / ".harness"
    parent.mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(prefix="win-dev-", dir=parent) as tmp:
        folder = Path(tmp)
        state = desktop.run(
            folder, folder / "evidence", "preview", args.preview.resolve(strict=True)
        )
    print(json.dumps(state))
    if (
        state["exit"]
        or state["testInput"]
        or state["activeAfterDriver"]
        or state["testPidsForeground"]
        or not state["desktopHandleClosed"]
        or not state["desktopAbsent"]
        or state["teardownMs"] > 10000
    ):
        return 1
    if (
        not state["samples"]
        or state["notReadable"]
        or state["changedInput"]
        or state["after"] != state["before"]
    ):
        return 2
    return 0


if __name__ == "__main__":
    raise SystemExit(preview())
