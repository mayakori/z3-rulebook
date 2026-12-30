"""The local Jenkins policy is exercised in temporary repositories, without a live server."""

import json
import os
import shlex
import shutil
import subprocess
import sys
from copy import deepcopy
from pathlib import Path

import pytest

from . import jenkins_gate as gate

BASE, TIP, REQUEST = "a" * 40, "b" * 40, "f" * 32
ZERO = "0" * 40


def test_transaction_only_checks_local_main(tmp_path, monkeypatch):
    monkeypatch.chdir(init(tmp_path / "transactions"))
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


def test_malformed_or_duplicate_main_cannot_hide_an_update(tmp_path, monkeypatch):
    monkeypatch.chdir(init(tmp_path / "malformed"))
    change = f"{BASE} {TIP} refs/heads/main"
    same = f"{BASE} {BASE} refs/heads/main"
    assert gate.main_update("prepared", [same]) is None
    for lines in (
        [same, change],
        [change, same],
        [same, same],
        [change + " extra"],
        [change.replace(" refs/", "  refs/")],
        [change + "\0"],
        [change.replace("heads/", "heads//")],
        [same, change.replace("/", "\\")],
        [change.replace("heads/", "heads/../heads/")],
        [change + "."],
        [f"{ZERO} {ZERO} refs/heads/main"],
        [f"{ZERO} {TIP} refs/heads/main"],
        [f"ref:refs/heads/topic {TIP} refs/heads/main"],
    ):
        with pytest.raises(ValueError):
            gate.main_update("prepared", lines)
    # In the raw Git protocol a truncated final ref must not become a non-main row.
    result = subprocess.run(
        [sys.executable, "-I", "-B", gate.__file__, "hook", "prepared"],
        input=change[:-1].encode(),
        check=False,
        env=git_env(),
        capture_output=True,
        creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
    )
    assert result.returncode == 1 and b"main update blocked" in result.stderr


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


def git_env():
    return {
        k: v
        for k, v in os.environ.items()
        if not k.startswith("GIT_") and k != gate.APPROVAL
    }


def git(repo, *args, ok=True, stdin=None):
    result = subprocess.run(
        ["git", *args],
        cwd=repo,
        check=False,
        env=git_env(),
        input=stdin,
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


def install_gate(repo):
    directory = repo / ".git/z3-main-ci"
    (directory / "requests").mkdir(parents=True)
    runner = shutil.copyfile(gate.__file__, directory / "jenkins_gate.py")
    subprocess.run(
        [sys.executable, "-I", "-B", runner, "configure"],
        cwd=repo,
        env=git_env(),
        check=True,
        creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
    )
    return directory


def test_linked_worktree_maintenance_packs_main_without_jenkins(tmp_path):
    repo = init(tmp_path / "pack repo")
    base = git(repo, "rev-parse", "main")
    wt = tmp_path / "linked"
    git(repo, "worktree", "add", "-qb", "topic", str(wt))
    git(repo, "tag", "-a", "release", "-m", "release", "HEAD")
    install_gate(repo)  # No controller settings. Any Jenkins request would fail.
    loose = repo / ".git/refs/heads/main"
    assert loose.is_file()
    git(wt, "maintenance", "run", "--task=pack-refs")
    assert not loose.exists()
    assert git(wt, "rev-parse", "refs/tags/release^{}") == base
    assert git(repo, "rev-parse", "HEAD") == git(wt, "rev-parse", "main") == base
    git(wt, "commit", "--allow-empty", "-qm", "feature")
    assert git(wt, "rev-parse", "HEAD") != base
    git(wt, "update-ref", "-d", "refs/heads/main", base, ok=False)
    assert git(repo, "rev-parse", "main") == base


def test_pack_requires_exact_pending_main_and_no_loose_update(tmp_path, monkeypatch):
    repo = init(tmp_path / "pending")
    monkeypatch.chdir(repo)
    base = git(repo, "rev-parse", "main")
    git(repo, "branch", "topic")
    git(repo, "pack-refs", "--all", "--no-prune")
    common = repo / ".git"
    pending = common / "packed-refs.new"
    rows = [f"{ZERO} {base} refs/heads/main", f"{ZERO} {base} refs/heads/topic"]
    record = (common / "packed-refs").read_bytes()
    pending.write_bytes(record)
    with pytest.raises(ValueError):
        gate.main_update("prepared", rows)
    (common / "packed-refs.lock").touch()
    assert gate.main_update("prepared", rows) is None
    for other in (
        f"{ZERO} {TIP} refs/heads/topic",
        f"{ZERO} {base} refs/heads/missing",
        f"{TIP} {base} refs/heads/topic",
        f"{base} {ZERO} refs/heads/topic",
    ):
        with pytest.raises(ValueError):
            gate.main_update("prepared", [other, rows[0]])
    with pytest.raises(ValueError):
        gate.main_update("prepared", rows + [rows[1]])
    with pytest.raises(ValueError):
        gate.main_update("prepared", [f"{ZERO} {TIP} refs/heads/main"])
    different = f"{TIP} refs/heads/main\n".encode()
    for bad in (
        record.replace(base.encode(), TIP.encode()),
        record + different.rstrip(),
        record + different.rstrip() + b" \n",
    ):
        pending.write_bytes(bad)
        with pytest.raises(ValueError):
            gate.main_update("prepared", rows)
    pending.write_bytes(record)
    (common / "refs/heads/main.lock").touch()
    with pytest.raises(ValueError):
        gate.main_update("prepared", rows)


def test_maintenance_proof_never_fetches_a_missing_commit(tmp_path, monkeypatch):
    donor = init(tmp_path / "donor")
    base = git(donor, "rev-parse", "main")
    git(donor, "pack-refs", "--all", "--no-prune")
    repo = tmp_path / "partial"
    repo.mkdir()
    git(repo, "init", "-q", "-b", "main")
    git(repo, "remote", "add", "origin", str(donor))
    git(repo, "config", "core.repositoryFormatVersion", "1")
    git(repo, "config", "extensions.partialClone", "origin")
    git(repo, "config", "remote.origin.promisor", "true")
    common = repo / ".git"
    (common / "refs/heads/main").write_bytes(f"{base}\n".encode())
    (common / "packed-refs.lock").touch()
    shutil.copyfile(donor / ".git/packed-refs", common / "packed-refs.new")
    monkeypatch.chdir(repo)
    monkeypatch.setenv("GIT_ALLOW_PROTOCOL", "file")
    git(repo, "--no-lazy-fetch", "cat-file", "-e", base, ok=False)
    with pytest.raises((ValueError, subprocess.CalledProcessError)):
        gate.main_update("prepared", [f"{ZERO} {base} refs/heads/main"])
    git(repo, "--no-lazy-fetch", "cat-file", "-e", base, ok=False)


def test_packed_proof_requires_git_order_and_valid_peels(tmp_path, monkeypatch):
    repo = init(tmp_path / "records")
    monkeypatch.chdir(repo)
    base = git(repo, "rev-parse", "main")
    git(repo, "tag", "-a", "release", "-m", "release", "HEAD")
    git(repo, "pack-refs", "--all", "--no-prune")
    common = repo / ".git"
    packed = common / "packed-refs"
    header, main, tag, peel = packed.read_bytes().splitlines(keepends=True)
    pending = common / "packed-refs.new"
    copy = f"{ZERO} {base} refs/heads/main"
    (common / "packed-refs.lock").touch()
    pending.write_bytes(header + main + tag + peel)
    assert gate.main_update("prepared", [copy]) is None
    wrong = f"^{TIP}\n".encode()
    for bad in (
        peel + main,
        main + wrong,
        main + tag + peel + peel,
        main + tag,
        main + tag + wrong,
        main + main.rstrip() + peel,
        main + main,
    ):
        pending.write_bytes(header + bad)
        with pytest.raises(ValueError):
            gate.main_update("prepared", [copy])
    pending.unlink()
    (common / "packed-refs.lock").unlink()
    (common / "refs/heads/main.lock").touch()
    # The loose copy still resolves, but Git's sorted packed lookup would miss main.
    packed.write_bytes(
        header + main + main.replace(b"main", b"aaaa") + main.replace(b"main", b"bbbb")
    )
    with pytest.raises(ValueError):
        gate.main_update("prepared", [f"{base} {ZERO} refs/heads/main"])


def test_dangling_directory_entries_block_pack_and_prune(tmp_path, monkeypatch):
    repo = init(tmp_path / "dangling")
    monkeypatch.chdir(repo)
    base = git(repo, "rev-parse", "main")
    git(repo, "pack-refs", "--all", "--no-prune")
    common = repo / ".git"
    pending = common / "packed-refs.new"
    lock = common / "refs/heads/main.lock"
    target = tmp_path / "target"
    target.mkdir()
    if sys.platform == "win32":
        # Directory junctions require no permission to create symbolic links.
        subprocess.run(
            [
                "pwsh",
                "-NoProfile",
                "-NonInteractive",
                "-Command",
                (
                    "$ErrorActionPreference='Stop'; foreach ($entry in $env:ENTRY1,$env:ENTRY2) {"
                    "New-Item -ItemType Junction -Path $entry -Target $env:TARGET | Out-Null }"
                ),
            ],
            env={
                **git_env(),
                "ENTRY1": str(lock),
                "ENTRY2": str(pending),
                "TARGET": str(target),
            },
            creationflags=subprocess.CREATE_NO_WINDOW,
            check=True,
        )
    else:
        lock.symlink_to(target, target_is_directory=True)
        pending.symlink_to(target, target_is_directory=True)
    target.rmdir()
    # Save each link without following it, to test one conflict at a time.
    saved = tmp_path / "saved"
    pending.rename(saved)
    pending.write_bytes((common / "packed-refs").read_bytes())
    (common / "packed-refs.lock").touch()
    with pytest.raises(ValueError):
        gate.main_update("prepared", [f"{ZERO} {base} refs/heads/main"])
    pending.unlink()
    (common / "packed-refs.lock").unlink()
    saved.rename(pending)
    lock.rename(saved)
    lock.touch()
    with pytest.raises(ValueError):
        gate.main_update("prepared", [f"{base} {ZERO} refs/heads/main"])


def test_prune_needs_matching_copies_and_exclusive_loose_lock(tmp_path, monkeypatch):
    repo = init(tmp_path / "prune")
    monkeypatch.chdir(repo)
    base = git(repo, "rev-parse", "main")
    git(repo, "pack-refs", "--all", "--no-prune")
    common = repo / ".git"
    packed = common / "packed-refs"
    prune = f"{base} {ZERO} refs/heads/main"
    with pytest.raises(ValueError):
        gate.main_update("prepared", [prune])
    lock = common / "refs/heads/main.lock"
    lock.touch()
    assert gate.main_update("prepared", [prune]) is None
    with pytest.raises(ValueError):
        gate.main_update("prepared", [f"{BASE} {TIP} refs/heads/other", prune])
    for name in ("packed-refs.lock", "packed-refs.new"):
        (common / name).touch()
        with pytest.raises(ValueError):
            gate.main_update("prepared", [prune])
        (common / name).unlink()
    record = packed.read_bytes()
    row = f"{base} refs/heads/main\n".encode()
    for bad in (record.replace(base.encode(), TIP.encode()), record + row, b""):
        packed.write_bytes(bad)
        with pytest.raises(ValueError):
            gate.main_update("prepared", [prune])
    # rev-parse itself can reject an unterminated packed file first.
    packed.write_bytes(record + row.replace(base.encode(), TIP.encode()).rstrip())
    with pytest.raises((ValueError, subprocess.CalledProcessError)):
        gate.main_update("prepared", [prune])


def test_windows_case_alias_cannot_shadow_loose_or_packed_main(tmp_path):
    if sys.platform != "win32":
        pytest.skip("Windows files backend")
    repo = init(tmp_path / "case alias")
    base = git(repo, "rev-parse", "main")
    git(repo, "switch", "-qc", "topic")
    git(repo, "commit", "--allow-empty", "-qm", "tip")
    tip = git(repo, "rev-parse", "HEAD")
    install_gate(repo)
    for packed in (False, True):
        if packed:
            git(repo, "pack-refs", "--all")
        assert (repo / ".git/refs/heads/main").exists() != packed
        git(repo, "update-ref", "refs/heads/Main", tip, ok=False)
        git(repo, "update-ref", "refs/heads/MAIN", tip, base, ok=False)
        assert git(repo, "rev-parse", "--verify", "refs/heads/main") == base


def test_real_git_blocks_deletes_and_mixed_changes_with_both_copies(tmp_path):
    repo = init(tmp_path / "both")
    base = git(repo, "rev-parse", "main")
    git(repo, "switch", "-qc", "topic")
    git(repo, "commit", "--allow-empty", "-qm", "topic")
    tip = git(repo, "rev-parse", "HEAD")
    git(repo, "pack-refs", "--all", "--no-prune")
    install_gate(repo)
    for args in (
        ("-d", "refs/heads/main"),
        ("-d", "refs/heads/main", base),
        ("refs/heads/main", tip),
    ):
        git(repo, "update-ref", *args, ok=False)
        assert git(repo, "rev-parse", "main") == base
    for action in (
        f"delete refs/heads/main {base}",
        f"update refs/heads/main {tip} {base}",
    ):
        batch = f"create refs/heads/other {tip}\n{action}\n".encode()
        git(repo, "update-ref", "--stdin", stdin=batch, ok=False)
        assert git(repo, "for-each-ref", "refs/heads/other") == ""
        assert git(repo, "rev-parse", "main") == base
    git(repo, "pack-refs", "--all")
    assert not (repo / ".git/refs/heads/main").exists()
    assert git(repo, "rev-parse", "main") == base


def test_merge_alias_rechecks_exact_jenkins_result_after_packing(tmp_path):
    for divergent in (False, True):
        repo = init(tmp_path / ("merge" if divergent else "ff"))
        git(repo, "switch", "-qc", "topic")
        (repo / "two").write_text("feature")
        git(repo, "add", "two")
        git(repo, "commit", "-qm", "feature")
        tip = git(repo, "rev-parse", "HEAD")
        git(repo, "switch", "-q", "main")
        if divergent:
            git(repo, "commit", "--allow-empty", "-qm", "other")
        base = git(repo, "rev-parse", "main")
        directory = install_gate(repo)
        git(repo, "pack-refs", "--all")
        # Only the external controller is simulated. The alias and its hook
        # must issue, consume and recheck their own request in this temp repo.
        (directory / "settings.json").write_text(
            json.dumps({"pwsh": shutil.which("pwsh")})
        )
        (directory / "jenkins.ps1").write_text(
            r"""
param($Ticket, $Revision, [int]$Build)
$ErrorActionPreference = "Stop"
$mode = Get-Content "$PSScriptRoot/mode"
if ($mode -eq "offline") { exit 1 }
$record = "$PSScriptRoot/result.json"
if ($Build -eq 0) {
    $request = Get-Content "$PSScriptRoot/requests/$Ticket.json" | ConvertFrom-Json
    @{job="Z3-Rulebook-Local-Main"; ticket=$Ticket; build=7; ci="PASS"; cases=6
      old=$request.old; revision=$request.revision} | ConvertTo-Json | Set-Content $record
}
$receipt = Get-Content $record | ConvertFrom-Json
if ($mode -eq "wrong") { $receipt.revision = $receipt.old }
$result = if ($mode -eq "fail") { "FAILURE" } else { "SUCCESS" }
"$Build $Revision" | Add-Content "$PSScriptRoot/calls"
@{result=$result; number=7; receipt=$receipt} | ConvertTo-Json -Compress
""",
            encoding="utf8",
        )
        if not divergent:
            for mode in ("offline", "fail", "wrong"):
                (directory / "mode").write_text(mode)
                git(repo, "jenkins-merge", "topic", ok=False)
                assert git(repo, "rev-parse", "main") == base
                assert git(repo, "status", "--porcelain") == ""
                assert not list((directory / "requests").iterdir())
        (directory / "mode").write_text("pass")
        (directory / "calls").write_text("")
        git(repo, "jenkins-merge", "topic")
        actual = git(repo, "rev-parse", "main")
        if divergent:
            assert git(repo, "show", "-s", "--format=%P", actual) == f"{base} {tip}"
        else:
            assert actual == tip
        assert (directory / "calls").read_text().splitlines() == [
            f"0 {actual}",
            f"7 {actual}",
        ]
        assert (repo / "two").read_text() == "feature"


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
