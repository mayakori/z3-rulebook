"""Trusted local Git hook and Jenkins runner. Install a reviewed copy outside the checkout."""

import json
import os
import re
import shlex
import shutil
import subprocess
import sys
import tempfile
import tomllib
import uuid
from pathlib import Path

JOB = "Z3-Rulebook-Local-Main"
HERE = Path(__file__).resolve().parent
OID = re.compile("[0-9a-f]{40}")
ZERO = "0" * 40
MAIN = "refs/heads/main"
TICKET = re.compile("[0-9a-f]{32}")
REQUIRED = {"pytest", "vitest", "node", "rust", "windows", "win_dev"}
APPROVAL = "Z3_RULEBOOK_MERGE_BUILD"


def require(condition, message):
    if not condition:
        raise ValueError(message)


def oid(value):
    require(OID.fullmatch(value) and value != ZERO, "Invalid or deleted main target")
    return value


def check_ref(ref):
    # Reject ambiguous paths before deciding whether the update concerns main.
    require(
        ref
        and ref != "@"
        and not re.search(
            r"^[./]|[\x00-\x20\x7f~^:?*\[\\]|//|/\.|\.\.|@\{|\.lock(?:/|$)|[./]$", ref
        ),
        "Invalid ref name",
    )
    # A differently cased loose ref can shadow a packed main on Windows.
    require(
        os.name != "nt" or ref == MAIN or ref.upper() != MAIN.upper(),
        "Ambiguous main spelling",
    )


def entry_present(path):
    """Only a missing directory entry proves the conflicting path is free."""
    try:
        path.lstat()
    except FileNotFoundError:
        return False
    return True


def packed_main(path, expected):
    """Check the sorted, fully peeled file written by Git 2.54's files backend."""
    previous = b""
    last_object = None
    objects, peeled = {}, []
    with path.open("rb") as stream:
        if stream.readline() != b"# pack-refs with: peeled fully-peeled sorted \n":
            return False
        for row in stream:
            target = re.fullmatch(rb"\^([0-9a-f]{40})\n", row)
            if target:
                if last_object is None or target[1] == last_object:
                    return False
                peeled[-1] = target[1]
                last_object = None
                continue
            entry = re.fullmatch(rb"([0-9a-f]{40}) (refs/.+)\n", row)
            if not entry:
                return False
            raw, name = entry.groups()
            # Git binary-searches sorted packed refs after the loose copy goes away.
            if name <= previous:
                return False
            previous = name
            ref = name.decode("utf8", errors="surrogateescape")
            check_ref(ref)
            objects[ref] = last_object = raw
            peeled.append(raw)
    if any(objects.get(ref) != value.encode() for ref, value in expected.items()):
        return False
    # Validate tag targets (including nested tags) in one local, read-only batch.
    actual = subprocess.run(
        [
            "git",
            "--no-replace-objects",
            "--no-lazy-fetch",
            "cat-file",
            "--batch-check=%(objectname)",
        ],
        input=b"".join(obj + b"^{}\n" for obj in objects.values()),
        stdout=subprocess.PIPE,
        check=True,
    )
    return actual.stdout.splitlines() == peeled


def packing_main(updates):
    """Prove the files backend is copying or pruning the same direct main."""
    old, new = updates[MAIN]
    pruning = new == ZERO
    value = oid(old if pruning else new)
    directory, backend, current = git(
        "--no-lazy-fetch",
        "rev-parse",
        "--path-format=absolute",
        "--git-common-dir",
        "--show-ref-format",
        "--verify",
        MAIN + "^{commit}",
    ).splitlines()
    if backend != "files" or current != value:
        return False
    common = Path(directory)
    loose = common / MAIN
    if loose.is_symlink() or loose.read_bytes() != f"{value}\n".encode():
        return False

    # Git 2.54 files_optimize commits packed-refs.new before prune_ref locks
    # one loose ref. A real delete also locks packed-refs, even with both copies.
    loose_lock = loose.with_suffix(".lock")
    packed_lock = common / "packed-refs.lock"
    pending = common / "packed-refs.new"
    if pruning:
        if len(updates) != 1 or entry_present(packed_lock) or entry_present(pending):
            return False
        lock, packed = loose_lock, common / "packed-refs"
        expected = {MAIN: value}
    else:
        if entry_present(loose_lock) or any(
            before != ZERO for before, _ in updates.values()
        ):
            return False
        lock, packed = packed_lock, pending
        expected = {ref: oid(after) for ref, (_, after) in updates.items()}
    if (
        not lock.is_file()
        or lock.is_symlink()
        or lock.stat().st_size
        or packed.is_symlink()
    ):
        return False
    return packed_main(packed, expected)


def main_update(phase, lines):
    if phase != "prepared":
        return None
    updates = {}
    for line in lines:
        old, new, ref = line.removesuffix("\n").removesuffix("\r").split(" ")
        check_ref(ref)
        require(ref not in updates, "Duplicate ref update")
        for value in (old, new):
            if ref != MAIN and value.startswith("ref:"):
                check_ref(value[4:])
            else:
                require(OID.fullmatch(value), "Invalid ref value")
        updates[ref] = (old, new)
    if MAIN not in updates:
        return None
    old, new = updates[MAIN]
    if ZERO in (old, new):
        require(packing_main(updates), "Invalid or deleted main target")
        return None
    return (old, new) if old != new else None


def manifest(blob):
    """Read the committed test contract independently of the checkout's Python."""
    rows = {}
    for group in tomllib.loads(blob.decode("utf8"))["behavior"]:
        if group["runner"] not in REQUIRED:
            continue
        for case in group["cases"]:
            key = group["id"] + "." + case["key"]
            require(key not in rows, "Duplicate CI selector")
            rows[key] = (group["runner"], case["test"], case.get("repeats", 1))
    require(rows, "No CI cases")
    return rows


def validate_plan(old, candidate):
    for key, (runner, test, repeats) in old.items():
        require(
            key in candidate
            and candidate[key][:2] == (runner, test)
            and candidate[key][2] >= repeats,
            "Removed or reduced required case: " + key,
        )


def passed(report, revision, plan):
    check = report.get("checkout", {})
    before = check.get("before") or {}
    require(
        report.get("ci") == "PASS" and report.get("issues") == [],
        "Full CI did not pass",
    )
    require(
        before == check.get("after")
        and before.get("commit") == revision
        and before.get("inputs"),
        "CI ran against a different commit or inputs",
    )
    harness = report.get("harness", {})
    checks = harness.get("checks", [])
    require(
        harness.get("status") == "PASS"
        and len(checks) == 4
        and {c["name"] for c in checks if c.get("status") == "PASS"}
        == {"tests", "lint", "rust", "frontend"},
        "Incomplete harness",
    )
    rows = [r for r in report.get("cases", []) if r.get("runner") in REQUIRED]
    require({r["runner"] for r in rows} == REQUIRED, "Incomplete CI runner set")
    require(
        len(rows) == len(plan) and {r["case"] for r in rows} == set(plan),
        "Report does not cover the committed test catalog",
    )
    for row in rows:
        runner, test, repeats = plan[row["case"]]
        results = row.get("observed", [])
        require(
            row.get("status") == "PASS"
            and (row.get("runner"), row.get("test"), row.get("repeats"))
            == (runner, test, repeats)
            and len(results) >= repeats
            and results
            and all(
                x.get("status") == "PASS" and x.get("attempt") == i
                for i, x in enumerate(results, 1)
            ),
            "Missing or failed CI attempts",
        )
    return len(rows)


def confirm(result, ticket, old, revision, build):
    require(
        result.get("job") == JOB
        and result.get("build") == build
        and result.get("ticket") == ticket
        and result.get("old") == old
        and result.get("revision") == revision
        and result.get("ci") == "PASS"
        and type(result.get("cases")) is int
        and result["cases"] > 0,
        "Jenkins receipt does not match this exact main update",
    )


def git(*args, cwd=None):
    result = subprocess.run(
        ["git", "--no-replace-objects", *args],
        cwd=cwd,
        check=True,
        stdout=subprocess.PIPE,
    )
    return result.stdout.decode("utf8").strip()


def checkout(common, dest, revision):
    """Read an unreferenced merge commit without touching the developer's index or refs."""
    oid(revision)
    objects = common / "objects"
    require(
        objects.is_dir() and not dest.exists(), "Expected an empty checkout location"
    )
    git("init", "--quiet", "--initial-branch=ci", str(dest))
    # Tauri's generated resource filenames can put the nested Windows test
    # worktrees past MAX_PATH. This setting belongs to the disposable repo.
    git("config", "--local", "core.longpaths", "true", cwd=dest)
    alternate = dest / ".git/objects/info/alternates"
    alternate.write_text(
        objects.resolve().as_posix() + "\n", encoding="utf8", newline="\n"
    )
    git("checkout", "-q", "--detach", revision, cwd=dest)
    # Copy only reachable history; sever the reference before any project code runs.
    git("repack", "-q", "-a", cwd=dest)
    alternate.unlink()
    git("fsck", "--connectivity-only", "--no-reflogs", cwd=dest)
    require(
        git("rev-parse", "HEAD", cwd=dest) == revision
        and not git("status", "--porcelain", cwd=dest),
        "Not a clean candidate",
    )


def execute(command, root, timeout):
    # An inherited pipe can hold communicate() open after the immediate child
    # times out. Keep only the CI report, never arbitrary process output.
    result = subprocess.run(
        command,
        cwd=root,
        check=False,
        stdin=subprocess.DEVNULL,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
        timeout=timeout,
        creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
    )
    return result.returncode


def own_children():
    """Keep a non-inheritable Windows job handle for the runner's lifetime."""
    import ctypes as c
    from ctypes import wintypes as w

    k = c.WinDLL("kernel32", use_last_error=True)
    k.CreateJobObjectW.restype = w.HANDLE
    k.GetCurrentProcess.restype = w.HANDLE
    # JOBOBJECT_EXTENDED_LIMIT_INFORMATION on the project's 64-bit Windows agent.
    require(c.sizeof(w.HANDLE) == 8, "64-bit Windows runner required")
    job = k.CreateJobObjectW(None, None)
    if not job:
        raise c.WinError(c.get_last_error())
    limits = c.create_string_buffer(144)
    w.DWORD.from_buffer(limits, 16).value = 0x2000  # JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
    if not k.SetInformationJobObject(
        w.HANDLE(job), 9, c.byref(limits), c.sizeof(limits)
    ) or not k.AssignProcessToJobObject(w.HANDLE(job), w.HANDLE(k.GetCurrentProcess())):
        error = c.get_last_error()
        k.CloseHandle(w.HANDLE(job))
        raise c.WinError(error)
    # Only the worker holds this handle. Process exit closes it even on timeout.


def build():
    require(os.environ.get("JOB_NAME") == JOB, "Unexpected Jenkins job")
    own_children()
    ticket = os.environ["GATE_TICKET"]
    require(TICKET.fullmatch(ticket), "Invalid Jenkins ticket")
    number = int(os.environ["BUILD_NUMBER"])
    pending = HERE / "requests" / (ticket + ".json")
    claim = pending.with_suffix(".claimed")
    pending.rename(claim)
    try:
        data = json.loads(claim.read_bytes())
    finally:
        claim.unlink()
    revision = oid(data["revision"])
    old = oid(data["old"])
    require(os.environ["GATE_REVISION"] == revision, "Ticket for another revision")
    cfg = json.loads((HERE / "settings.json").read_bytes())
    os.environ["PATH"] = os.pathsep.join(cfg["paths"] + [os.environ["PATH"]])
    for key in list(os.environ):
        if key.upper().startswith(("GIT_", "RULEGRAPH_", "GAMERULES_", "WEBVIEW2_")):
            del os.environ[key]
    os.environ["GIT_TERMINAL_PROMPT"] = "0"
    store = Path(cfg["store"])
    store.mkdir(parents=True, exist_ok=True)
    dest = store / ticket
    dest.mkdir()
    summary = {
        "job": JOB,
        "build": number,
        "revision": revision,
        "old": old,
        "ticket": ticket,
        "ci": "BLOCKED",
        "cases": 0,
    }
    print("Verifying", revision, "for main at", old, flush=True)
    try:
        with tempfile.TemporaryDirectory(dir=store, prefix="candidate-") as scratch:
            repo = Path(scratch) / "src"

            def contract(sha):
                return manifest(
                    subprocess.check_output(
                        [
                            "git",
                            "--no-replace-objects",
                            "--git-dir=" + str(HERE.parent),
                            "show",
                            sha + ":tests/ci/cases.toml",
                        ]
                    )
                )

            plan = contract(revision)
            validate_plan(contract(old), plan)
            checkout(HERE.parent, repo, revision)
            print("Clean checkout ready. Installing locked dependencies.", flush=True)
            require(
                execute(
                    [
                        "npm.cmd",
                        "--prefix",
                        "tests/frontend",
                        "ci",
                        "--ignore-scripts",
                        "--no-audit",
                        "--no-fund",
                    ],
                    repo,
                    300,
                )
                == 0,
                "npm ci failed",
            )
            print("Running full CI including isolated Windows suites.", flush=True)
            rc = execute(
                [
                    "uv",
                    "run",
                    "--locked",
                    "python",
                    "-X",
                    "utf8",
                    "-u",
                    "-m",
                    "tests.ci.run",
                ],
                repo,
                3600,
            )
            files = list((repo / ".harness/ci").glob("*/evidence.json"))
            require(len(files) == 1, "Missing or ambiguous CI report")
            path = files[0]
            report = json.loads(path.read_bytes())
            shutil.copyfile(path, dest / "evidence.json")
            if report.get("ci") == "FAIL":
                summary["ci"] = "FAIL"
            print("CI", report.get("ci"), "exit", rc, "release", report.get("release"))
            print(
                "Unsuccessful required cases:",
                [
                    c.get("case")
                    for c in report.get("cases", [])
                    if c.get("runner") in REQUIRED and c.get("status") != "PASS"
                ],
            )
            require(rc == 0, "Full CI process failed or was blocked")
            count = passed(report, revision, plan)
            require(
                git("rev-parse", "HEAD", cwd=repo) == revision
                and not git("status", "--porcelain", cwd=repo),
                "Checkout changed during verification",
            )
        summary.update(ci="PASS", cases=count)
        print("Required cases passed:", count)
    finally:
        out = Path("evidence") / str(number)
        out.mkdir(parents=True, exist_ok=False)
        text = json.dumps(summary, indent=2)
        (out / "gate.json").write_text(text, encoding="utf8")
        (dest / "gate.json").write_text(text, encoding="utf8")


def approve(old, revision):
    oid(old)
    oid(revision)
    cfg = json.loads((HERE / "settings.json").read_bytes())
    proof = os.environ.get(APPROVAL)
    if proof:
        ticket, number = proof.split(":")
        require(
            TICKET.fullmatch(ticket) and re.fullmatch("[1-9][0-9]{0,9}", number),
            "Invalid build reference",
        )
    else:
        ticket, number = uuid.uuid4().hex, "0"
    path = HERE / "requests" / (ticket + ".json")
    if not proof:
        with path.open("x", encoding="utf8") as f:
            json.dump({"old": old, "revision": revision}, f)
    try:
        command = [
            cfg["pwsh"],
            "-NoLogo",
            "-NoProfile",
            "-NonInteractive",
            "-File",
            str(HERE / "jenkins.ps1"),
            "-Ticket",
            ticket,
            "-Revision",
            revision,
            "-Build",
            number,
        ]
        # Keep the git hook's stdout clean. The controller writes status to stderr.
        data = json.loads(subprocess.check_output(command, timeout=4250))
        build_no = data["number"]
        require(
            type(build_no) is int
            and build_no > 0
            and (not proof or int(number) == build_no)
            and data["result"] == "SUCCESS",
            "Jenkins did not confirm success",
        )
        confirm(data["receipt"], ticket, old, revision, build_no)
        print(
            f"[Jenkins] PASS #{build_no} {revision[:12]} ({data['receipt']['cases']} cases)",
            file=sys.stderr,
        )
        return f"{ticket}:{build_no}"
    finally:
        if not proof:
            path.unlink(missing_ok=True)


def clean_main():
    require(git("symbolic-ref", "HEAD") == MAIN, "Run from the main worktree")
    require(
        not git("status", "--porcelain"),
        "Commit or save existing changes before merging",
    )
    return oid(git("rev-parse", "HEAD"))


def merge(ref, check=approve):
    """Preflight the exact fast-forward target or an unreferenced two-parent merge."""
    base = clean_main()
    tip = oid(git("rev-parse", "--verify", "--end-of-options", ref + "^{commit}"))
    ancestor = git("merge-base", base, tip)
    if ancestor == tip:
        print("Already up to date.")
        return
    if ancestor == base:
        candidate = tip
    else:
        tree = oid(git("merge-tree", "--write-tree", base, tip))
        candidate = oid(
            git(
                "commit-tree",
                tree,
                "-p",
                base,
                "-p",
                tip,
                "-m",
                f"Merge {tip[:12]} into main",
            )
        )
    proof = check(base, candidate)
    require(
        clean_main() == base
        and git("rev-parse", "--verify", "--end-of-options", ref + "^{commit}") == tip,
        "Branch changed during CI. Run the merge again.",
    )
    subprocess.run(
        ["git", "merge", "--ff-only", candidate],
        check=True,
        env={**os.environ, APPROVAL: proof},
    )


def configure():
    require(
        Path(git("rev-parse", "--path-format=absolute", "--git-common-dir")).resolve()
        == HERE.parent,
        "Install the trusted copy in this repository's common Git directory first",
    )
    cmd = " ".join(
        [
            shlex.quote(Path(sys.executable).as_posix()),
            "-I -B -u",
            shlex.quote(Path(__file__).resolve().as_posix()),
        ]
    )
    git("config", "--local", "hook.z3-rulebook-ci.command", cmd + " hook")
    git(
        "config",
        "--local",
        "--replace-all",
        "hook.z3-rulebook-ci.event",
        "reference-transaction",
    )
    git("config", "--local", "alias.jenkins-merge", "!" + cmd + " merge")
    require(
        "z3-rulebook-ci" in git("hook", "list", "reference-transaction"),
        "Reference hook is not active",
    )


def main(args):
    if args[:1] == ["hook"] and len(args) == 2:
        rows = sys.stdin.buffer.readlines()
        if args[1] == "prepared" and rows:
            require(rows[-1].endswith(b"\n"), "Truncated ref transaction")
        change = main_update(
            args[1],
            (row.decode("utf8", errors="surrogateescape") for row in rows),
        )
        if change:
            approve(*change)
    elif args == ["build"]:
        build()
    elif args == ["configure"]:
        configure()
    elif args[:1] == ["merge"] and len(args) == 2:
        merge(args[1])
    else:
        raise ValueError("Expected git jenkins-merge <branch>")


if __name__ == "__main__":
    try:
        main(sys.argv[1:])
    except (
        OSError,
        ValueError,
        KeyError,
        TypeError,
        subprocess.SubprocessError,
    ) as exc:
        print(f"[Jenkins] main update blocked: {exc}", file=sys.stderr)
        sys.exit(1)
