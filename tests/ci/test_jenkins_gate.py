"""The local Jenkins policy is exercised in temporary repositories, without a live server."""

import os
import shlex
import subprocess
import sys
from copy import deepcopy
from pathlib import Path

import pytest

from . import jenkins_gate as gate

BASE, TIP, REQUEST = "a" * 40, "b" * 40, "f" * 32


def test_transaction_only_checks_local_main():
    for phase in ("preparing", "committed", "aborted"):
        assert gate.main_update(phase, [f"{BASE} {TIP} refs/heads/main"]) is None
    others = [
        f"{BASE} {TIP} {name}"
        for name in (
            "HEAD",
            "refs/heads/topic",
            "refs/remotes/origin/main",
            "refs/tags/main",
        )
    ]
    assert gate.main_update("prepared", others) is None
    assert gate.main_update(
        "prepared", others + [f"{BASE} {TIP} refs/heads/main\n"]
    ) == (BASE, TIP)
    for bad in ("0" * 40, "ref:refs/heads/topic", "not-a-commit"):
        with pytest.raises(ValueError):
            gate.main_update("prepared", [f"{BASE} {bad} refs/heads/main"])


def sample():
    snapshot = {"commit": TIP, "inputs": "d" * 64}
    return {
        "ci": "PASS",
        "release": "BLOCKED",
        "issues": [],
        "checkout": {"before": snapshot.copy(), "after": snapshot.copy()},
        "harness": {
            "status": "PASS",
            "checks": [
                {"name": n, "status": "PASS"}
                for n in ("tests", "lint", "rust", "frontend")
            ],
        },
        "cases": [
            {
                "case": n,
                "runner": n,
                "test": n,
                "repeats": 1,
                "status": "PASS",
                "observed": [{"attempt": 1, "status": "PASS"}],
            }
            for n in ("pytest", "rust", "node", "vitest", "windows", "win_dev")
        ]
        + [{"case": "RC", "runner": "candidate", "status": "BLOCKED"}],
    }


def test_evidence_requires_exact_commit_and_full_ci():
    report = sample()
    required = {r["case"]: (r["runner"], r["test"], 1) for r in report["cases"][:-1]}
    assert gate.passed(report, TIP, required) == 6
    for edit in (
        lambda r: r.update(ci="BLOCKED"),
        lambda r: r["issues"].append({"status": "FAIL"}),
        lambda r: r["harness"]["checks"].pop(),
        lambda r: r["checkout"]["before"].update(commit=BASE),
        lambda r: r["checkout"]["after"].update(inputs="1" * 64),
        lambda r: r["cases"].pop(4),
        lambda r: r["cases"][0].update(status="FAIL"),
        lambda r: r["cases"][0].update(observed=[]),
    ):
        altered = deepcopy(report)
        edit(altered)
        with pytest.raises(ValueError):
            gate.passed(altered, TIP, required)


def test_independent_suite_blocks_removed_or_reduced_checks():
    old = gate.manifest(
        b'[[behavior]]\nid="WIN"\nrunner="windows"\ncases=[{key="DETAIL",test="details",repeats=3}]'
    )
    assert old == {"WIN.DETAIL": ("windows", "details", 3)}
    with pytest.raises(ValueError):
        gate.passed(sample(), TIP, old)
    with pytest.raises(ValueError):
        gate.validate_plan(old, {"WIN.DETAIL": ("windows", "details", 1)})
    with pytest.raises(ValueError):
        gate.validate_plan(old, {})
    with pytest.raises(ValueError):
        gate.validate_plan(old, {"WIN.DETAIL": ("pytest", "details", 3)})
    gate.validate_plan(old, {**old, "NEW": ("node", "additional", 1)})


def test_jenkins_receipt_cannot_be_reused_for_another_candidate():
    row = {
        "ticket": REQUEST,
        "old": BASE,
        "revision": TIP,
        "build": 7,
        "job": gate.JOB,
        "ci": "PASS",
        "cases": 6,
    }
    gate.confirm(row, REQUEST, BASE, TIP, 7)
    for field, value in (
        ("ticket", "0" * 32),
        ("old", TIP),
        ("revision", BASE),
        ("build", 6),
        ("job", "another"),
        ("ci", "BLOCKED"),
        ("ci", "FAIL"),
        ("cases", 0),
    ):
        with pytest.raises(ValueError):
            gate.confirm(dict(row, **{field: value}), REQUEST, BASE, TIP, 7)


def test_timeout_never_waits_for_inherited_output(tmp_path):
    if sys.platform != "win32":
        pytest.skip("Windows process tree")
    child = "import time;time.sleep(7)"
    parent = f"import subprocess,sys,time;subprocess.Popen([sys.executable,'-c',{child!r}]);time.sleep(7)"
    runner = f"""
import sys,subprocess
from pathlib import Path
sys.path.insert(0,{str(Path(gate.__file__).parent)!r})
from jenkins_gate import own_children,execute
own_children()
try:
    execute([sys.executable,'-c',{parent!r}],Path.cwd(),1)
except subprocess.TimeoutExpired:
    sys.exit(0)
sys.exit(1)
"""
    subprocess.run(
        [sys.executable, "-I", "-B", "-c", runner],
        cwd=tmp_path,
        creationflags=subprocess.CREATE_NO_WINDOW,
        check=True,
        timeout=5,
    )


def test_build_children_are_released_when_the_runner_exits(tmp_path):
    if sys.platform != "win32":
        pytest.skip("Windows job ownership")
    import ctypes
    from ctypes import wintypes

    code = f"""
import subprocess,sys
sys.path.insert(0,{str(Path(gate.__file__).parent)!r})
from jenkins_gate import own_children
own_children()
proc=subprocess.Popen([sys.executable,"-c","import time;time.sleep(10)"],
                      creationflags=subprocess.CREATE_NO_WINDOW)
print(proc.pid,flush=True)
input()
"""
    owner = subprocess.Popen(
        [sys.executable, "-I", "-B", "-c", code],
        cwd=tmp_path,
        stdout=subprocess.PIPE,
        stdin=subprocess.PIPE,
        creationflags=subprocess.CREATE_NO_WINDOW,
    )
    handle = None
    kernel = ctypes.WinDLL("kernel32")
    kernel.OpenProcess.restype = wintypes.HANDLE
    try:
        line = owner.stdout.readline()
        assert line, "runner must start an owned child"
        handle = kernel.OpenProcess(0x100000, False, int(line))
        assert handle
        assert kernel.WaitForSingleObject(wintypes.HANDLE(handle), 0) == 258
        owner.communicate(b"stop\n", timeout=5)
        assert owner.returncode == 0
        assert kernel.WaitForSingleObject(wintypes.HANDLE(handle), 3000) == 0
    finally:
        if handle:
            kernel.CloseHandle(wintypes.HANDLE(handle))
        if owner.poll() is None:
            owner.kill()
            owner.wait(timeout=3)


def test_jenkins_snapshot_excludes_uncommitted_files(tmp_path):
    repo = init(tmp_path / "local")
    git(repo, "config", "--local", "core.longpaths", "false")
    head = git(repo, "rev-parse", "HEAD")
    (repo / "one").write_text("different")
    (repo / "new").write_text("private")
    dest = tmp_path / "isolated"
    gate.checkout(repo / ".git", dest, head)
    assert git(dest, "rev-parse", "HEAD") == head
    assert (dest / "one").read_text() == "v1" and not (dest / "new").exists()
    assert git(dest, "status", "--porcelain") == ""
    assert git(dest, "remote") == ""
    assert not (dest / ".git/objects/info/alternates").exists()
    assert git(dest, "config", "--local", "--get", "core.longpaths") == "true"
    assert git(repo, "config", "--local", "--get", "core.longpaths") == "false"


def git(repo, *args, ok=True):
    env = {k: v for k, v in os.environ.items() if not k.startswith("GIT_")}
    result = subprocess.run(
        ["git", *args],
        cwd=repo,
        check=False,
        env=env,
        capture_output=True,
        creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
    )
    assert (result.returncode == 0) == ok, result.stderr
    return result.stdout.decode().strip()


def init(repo):
    repo.mkdir()
    git(repo, "init", "-q", "-b", "main")
    git(repo, "config", "user.name", "Test")
    git(repo, "config", "user.email", "test@example.invalid")
    (repo / "one").write_text("v1")
    git(repo, "add", "one")
    git(repo, "commit", "-qm", "base")
    return repo


def test_real_git_rejects_shortcuts_but_allows_feature_commits(tmp_path):
    repo = init(tmp_path / "git sample")
    base = git(repo, "rev-parse", "HEAD")
    probe = tmp_path / "policy probe.py"
    probe.write_text(
        "import sys\n"
        f"sys.path.insert(0, {str(Path(gate.__file__).parent)!r})\n"
        "from jenkins_gate import main_update\n"
        "raise SystemExit(1 if main_update(sys.argv[1],sys.stdin) else 0)\n",
        encoding="utf-8",
    )
    cmd = (
        shlex.quote(Path(sys.executable).as_posix())
        + " -I -B "
        + shlex.quote(probe.as_posix())
    )
    git(repo, "config", "hook.rulebook-test.command", cmd)
    git(repo, "config", "hook.rulebook-test.event", "reference-transaction")
    assert "rulebook-test" in git(repo, "hook", "list", "reference-transaction")
    git(repo, "switch", "-qc", "topic")
    (repo / "two").write_text("branch")
    git(repo, "add", "two")
    git(repo, "commit", "-qm", "topic")
    tip = git(repo, "rev-parse", "HEAD")
    git(repo, "switch", "-q", "main")
    git(repo, "merge", "--ff-only", "topic", ok=False)
    assert git(repo, "rev-parse", "main") == base
    git(repo, "update-ref", "refs/heads/main", tip, base, ok=False)
    assert git(repo, "rev-parse", "main") == base
    git(repo, "commit", "--allow-empty", "--no-verify", "-qm", "direct", ok=False)
    assert git(repo, "rev-parse", "main") == base


def test_preflight_merge_preserves_working_tree_on_rejection(tmp_path, monkeypatch):
    repo = init(tmp_path / "preflight")
    base = git(repo, "rev-parse", "HEAD")
    git(repo, "switch", "-qc", "feature")
    (repo / "new").write_text("v2")
    git(repo, "add", "new")
    git(repo, "commit", "-qm", "feature")
    tip = git(repo, "rev-parse", "HEAD")
    git(repo, "switch", "-q", "main")
    git(repo, "commit", "--allow-empty", "-qm", "parallel main")
    current = git(repo, "rev-parse", "HEAD")
    assert base != current

    def reject(old, revision):
        assert old == current and revision != tip
        assert git(repo, "show", "-s", "--format=%P", revision) == f"{current} {tip}"
        raise RuntimeError("CI rejected")

    monkeypatch.chdir(repo)
    with pytest.raises(RuntimeError, match="CI rejected"):
        gate.merge("feature", reject)
    assert git(repo, "rev-parse", "HEAD") == current
    assert git(repo, "status", "--porcelain") == "" and not (repo / "new").exists()
