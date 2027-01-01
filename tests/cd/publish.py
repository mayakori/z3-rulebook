"""Prepare public GitHub Releases. No network writes without explicit approval and all gates."""

import argparse
import hashlib
import json
import os
import re
import shutil
import subprocess
import tempfile
from pathlib import Path

from .local import (
    BUILD,
    CARGO,
    HERE,
    ROOT,
    authenticode,
    check_files,
    git,
    inventory,
    need,
    read,
    run,
    write,
)
from .sandbox import candidate, verdict
from .sandbox import version as parse_version

REPO = "mayakori/z3-rulebook"
API = f"repos/{REPO}/releases"


def manifest(version, exe, signature, notes):
    parse_version(version)
    need(
        exe.name == f"Z3-Rulebook-{version}-windows-x64-setup.exe"
        and signature.strip(),
        "Wrong installer or missing signature",
    )
    url = f"https://github.com/{REPO}/releases/download/v{version}/{exe.name}"
    return {
        "version": version,
        "notes": notes,
        "platforms": {"windows-x86_64": {"url": url, "signature": signature.strip()}},
    }


def gate(ctx, proof, approval):
    need(ctx["releaseHolds"] == proof.get("releaseHolds") == [], "Release hold")
    need(
        all(proof.get(k) == "PASS" for k in ("ci", "release", "sandbox", "signatures")),
        "Missing release evidence",
    )
    need(all(proof.get(k) == ctx[k] for k in ("commit", "files")), "Candidate changed")
    need(approval and proof.get("approval") == approval, "Approval does not match")


def gh(*args):
    proc = run(
        ["gh", *args],
        stdout=subprocess.PIPE,
        env=dict(os.environ, GH_HOST="github.com", GH_PROMPT_DISABLED="1"),
    )
    if args[0] == "api":
        return json.loads(proc.stdout)


def match_assets(row, files):
    assets = row["assets"]
    need(
        len(assets) == len(files)
        and {a["name"]: a["digest"] for a in assets}
        == {k: "sha256:" + v["sha256"] for k, v in files.items()},
        "Remote asset mismatch",
    )


def upload(version, notes, folder, files, target, client=gh, recheck=None, record=None):
    tag = f"v{version}"
    beta = "-beta." in version
    check_files(folder, files)
    client(
        "release",
        "create",
        tag,
        "-R",
        REPO,
        "--draft",
        "--target",
        target,
        "--title",
        f"Z3 Rulebook {version}",
        "--notes",
        notes,
        *(["--prerelease"] if beta else []),
        *(str(folder / name) for name in files),
    )
    drafts = [r for r in client("api", API) if r["tag_name"] == tag and r["draft"]]
    need(len(drafts) == 1, "Cannot identify uploaded draft")
    draft = drafts[0]
    match_assets(draft, files)
    need(
        draft["target_commitish"] == target
        and draft["body"] == notes
        and draft["prerelease"] == beta,
        "Draft metadata changed",
    )
    check_files(folder, files)
    if recheck:
        recheck()
    if record:
        record("pending", draft["html_url"])
    published = client(
        "api",
        f"{API}/{draft['id']}",
        "--method",
        "PATCH",
        "-F",
        "draft=false",
        "-f",
        "make_latest=" + ("false" if beta else "true"),
    )
    if record:
        record("public", published["html_url"])
    need(
        not published["draft"] and published["tag_name"] == tag,
        "Publication not confirmed",
    )
    match_assets(published, files)
    need(
        client("api", f"repos/{REPO}/commits/{tag}")["sha"] == target,
        "Wrong published tag",
    )
    with tempfile.TemporaryDirectory(dir=BUILD) as temp:
        client("release", "download", tag, "-R", REPO, "--dir", temp)
        check_files(Path(temp), files)
    return published["html_url"]


def sign(exe, version, live):
    run(
        [
            "cargo",
            "build",
            "--locked",
            "--release",
            "--jobs",
            "4",
            "--manifest-path",
            str(HERE / "sign/Cargo.toml"),
            "--target-dir",
            str(BUILD / "sign"),
        ]
    )
    tool = BUILD / "sign/release/sign-update.exe"
    if live:
        # Decrypt in the account that provisioned the key. Only the pipe to
        # the signing process receives private bytes, never argv or build logs.
        script = r"""
$ErrorActionPreference='Stop'
$path = Join-Path $env:LOCALAPPDATA 'Z3Rulebook-Release/public-v1.dpapi'
$s = ConvertTo-SecureString -String ([IO.File]::ReadAllText($path).Trim())
[Net.NetworkCredential]::new('', $s).Password | & $env:D13_TOOL release $env:D13_VERSION $env:D13_SETUP
exit $LASTEXITCODE
"""
        result = run(
            ["powershell.exe", "-NoProfile", "-NonInteractive", "-Command", script],
            env=dict(
                os.environ, D13_TOOL=str(tool), D13_VERSION=version, D13_SETUP=str(exe)
            ),
            stdout=subprocess.PIPE,
        )
    else:
        result = run([tool, "preview", version, exe], stdout=subprocess.PIPE)
    return result.stdout.decode("ascii").strip()


def required_cases(catalog):
    from tests.ci import jenkins_gate as j
    from tests.ci import policy

    return {
        c["case"]
        for c in policy.expand(catalog)
        if c["runner"] not in j.REQUIRED and policy.release_required(c)
    }


def verify_live(ctx, args, approval):
    from tests.ci import jenkins_gate as j
    from tests.ci import policy

    revision = ctx["commit"]
    need(
        not ctx["releaseHolds"]
        and not any(g.get("release_hold") for g in policy.catalog()["behavior"]),
        "Release hold",
    )
    need(
        revision == git("rev-parse", "HEAD") == git("rev-parse", "refs/heads/main")
        and not git("status", "--porcelain"),
        "Clean verified main revision required",
    )
    need(
        args.jenkins
        and args.evidence
        and args.sandbox
        and args.target
        and args.approve,
        "Require --jenkins --evidence --sandbox --target --approve",
    )
    need(re.fullmatch("[0-9a-f]{40}", args.target), "Specify a public target SHA")
    ci = read(args.jenkins)
    count = j.passed(
        ci, revision, j.manifest((ROOT / "tests/ci/cases.toml").read_bytes())
    )
    receipt = read(args.jenkins.with_name("gate.json"))
    ticket = args.jenkins.parent.name
    need(
        j.TICKET.fullmatch(ticket)
        and receipt["cases"] == count
        and isinstance(receipt["build"], int)
        and receipt["build"] > 0,
        "Invalid Jenkins receipt",
    )
    j.confirm(
        receipt,
        ticket,
        git("rev-parse", revision + "^1")
        if len(git("rev-list", "--parents", "-1", revision).split()) > 2
        else j.oid(receipt["old"]),
        revision,
        receipt["build"],
    )
    git("merge-base", "--is-ancestor", receipt["old"], revision)
    proof = read(args.evidence)
    gate(ctx, proof, approval)
    need(
        proof["approval"] == args.approve
        and proof["criteria"] == policy.digest(policy.catalog()),
        "Review expired",
    )
    rows = proof["cases"]
    required = required_cases(policy.catalog())
    need(
        {c["case"] for c in rows} == required
        and len(rows) == len(required)
        and all(
            c["status"] == "PASS" and c.get("observed") and c.get("source")
            for c in rows
        ),
        "Incomplete D06 evidence",
    )
    sb = read(args.sandbox)
    sha = next(v["sha256"] for k, v in ctx["files"].items() if k.endswith("-setup.exe"))
    need(
        sb["candidate"] == args.candidate
        and sb["commit"] == revision
        and sb["status"] == "PASS"
        and sb["guest"].get("defaultRuntimeLaunch") == "PASS"
        and verdict(sb["guest"], sb["run"], sha, bool(sb["previous"])) == "PASS",
        "Sandbox incomplete",
    )
    need(
        ctx["build"].get("signed") is True and ctx.get("authenticode") == "PASS",
        "Missing Windows signing",
    )
    repo = gh("api", f"repos/{REPO}")
    tag = "v" + ctx["version"]
    refs = gh("api", f"repos/{REPO}/git/matching-refs/tags/{tag}")
    need(not any(r["ref"] == "refs/tags/" + tag for r in refs), "Tag already exists")
    releases = gh("api", API)
    if any(not r["draft"] for r in releases):
        need(
            sb["previous"] and sb["guest"]["checks"].get("upgrade"),
            "Upgrade test required",
        )
    need(
        repo["visibility"] == "public"
        and gh("api", f"repos/{REPO}/commits/{repo['default_branch']}")["sha"]
        == args.target,
        "Review the public repository and its current commit",
    )


def prepare(args):
    exe, spec = candidate(args.candidate)
    ctx = read(exe.parent.parent / "evidence.json")
    need(
        read(CARGO / "tauri.conf.json")["plugins"]["updater"]["pubkey"]
        == (CARGO / "updater.pub").read_text("ascii").strip(),
        "Updater public key mismatch",
    )
    v = spec["version"]
    notes = args.notes.read_text("utf-8").strip()
    need(0 < len(notes) <= 2000, "Release notes must contain 1–2000 characters")
    archive = exe.with_name(exe.name.replace("-setup.exe", "-portable.zip"))
    need(set(ctx["files"]) == {exe.name, archive.name}, "Unexpected public asset")
    approval = hashlib.sha256(
        json.dumps(
            [REPO, args.target, ctx["commit"], v, ctx["files"], notes], sort_keys=True
        ).encode()
    ).hexdigest()
    root = Path(
        tempfile.mkdtemp(
            prefix="publish-" if args.publish else "preview-", dir=BUILD / "cd"
        )
    )
    assets = root / "assets"
    assets.mkdir()
    for path in (exe, archive):
        shutil.copyfile(path, assets / path.name)
    check_files(assets, ctx["files"])
    print("Approval digest", approval)
    print(root)

    def recheck():
        verify_live(ctx, args, approval)

    if args.publish:
        recheck()
        authenticode(assets / exe.name, ctx["build"]["certificate"])
    setup = assets / exe.name
    sig = sign(setup, v, args.publish)
    (assets / (exe.name + ".sig")).write_text(sig, "ascii")
    write(assets / "latest.json", manifest(v, setup, sig, notes))
    sums = "".join(f"{item['sha256']}  {k}\n" for k, item in inventory(assets).items())
    (assets / "SHA256SUMS").write_text(sums, "ascii", newline="\n")
    files = inventory(assets)
    need(
        all(files[k] == value for k, value in ctx["files"].items()),
        "Files changed during signing",
    )
    report = {
        "repository": REPO,
        "approval": approval,
        "assets": files,
        "candidate": args.candidate,
        "commit": ctx["commit"],
        "target": args.target,
        "preview": not args.publish,
        "releaseHolds": ctx["releaseHolds"],
        "published": False,
    }
    write(root / "result.json", report)
    if args.publish:
        recheck()

        def record(state, url):
            report.update(
                published=True if state == "public" else None, url=url, verified=False
            )
            write(root / "result.json", report)

        url = upload(
            v, notes, assets, files, args.target, recheck=recheck, record=record
        )
        report["verified"] = True
        report.update(published=True, url=url)
        write(root / "result.json", report)
        print(url)
    else:
        print("PREVIEW ONLY: disposable test signature. No GitHub changes.")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("candidate")
    parser.add_argument("--notes", type=Path, required=True)
    parser.add_argument("--target")
    parser.add_argument("--publish", action="store_true")
    parser.add_argument("--approve")
    for name in ("jenkins", "sandbox", "evidence"):
        parser.add_argument("--" + name, type=Path)
    try:
        prepare(parser.parse_args())
    except (ValueError, KeyError, OSError, subprocess.SubprocessError) as err:
        print("Publication not confirmed. Inspect releases before retrying.", str(err))
        return 2
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
