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

from . import signing
from .local import (
    BUILD,
    CARGO,
    HERE,
    ROOT,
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
        all(proof.get(k) == "PASS" for k in ("ci", "release", "sandbox")),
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
    if record:
        record("draft", draft["html_url"], draft["id"])
    match_assets(draft, files)
    need(
        draft["target_commitish"] == target
        and draft["body"] == notes
        and draft["prerelease"] == beta,
        "Draft metadata changed",
    )
    check_files(folder, files)
    need(recheck is not None, "Release gate required before signing")
    recheck()
    exe, archive = signing.names(version)
    hashes = {key: item["sha256"] for key, item in files.items()}
    signing.validate(draft, str(draft["id"]), target, version, hashes)
    signature = remote_signature(draft["id"], target, version, hashes)
    sig_path = folder / (exe + ".sig")
    sig_path.write_text(signature, encoding="ascii")
    verify_signature(folder / exe, version, sig_path)
    finish_assets(folder, version, exe, signature, notes)
    for name in ("latest.json", "SHA256SUMS"):
        client(*signing.upload_args(draft["id"], folder / name))
    completed = inventory(folder)
    need(
        set(completed) == {exe, archive, exe + ".sig", "latest.json", "SHA256SUMS"}
        and all(completed[k] == item for k, item in files.items()),
        "Changed release payload",
    )
    files = completed
    recheck()
    fresh = client("api", f"{API}/{draft['id']}")
    need(
        fresh["draft"]
        and fresh["id"] == draft["id"]
        and fresh["tag_name"] == tag
        and fresh["target_commitish"] == target
        and fresh["body"] == notes
        and fresh["prerelease"] == beta,
        "Draft changed before publication",
    )
    match_assets(fresh, files)
    check_files(folder, files)
    if record:
        record("pending", draft["html_url"], draft["id"])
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
    need(
        not published["draft"] and published["tag_name"] == tag,
        "Publication not confirmed",
    )
    match_assets(published, files)
    if record:
        record("public", published["html_url"], draft["id"])
    need(
        client("api", f"repos/{REPO}/commits/{tag}")["sha"] == target,
        "Wrong published tag",
    )
    with tempfile.TemporaryDirectory(dir=BUILD) as temp:
        client("release", "download", tag, "-R", REPO, "--dir", temp)
        check_files(Path(temp), files)
    return published["html_url"]


def build_signer():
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
    return BUILD / "sign/release/sign-update.exe"


def verify_signature(exe, version, signature):
    run([build_signer(), "verify", version, exe, signature])


def finish_assets(assets, version, exe, signature, notes):
    write(assets / "latest.json", manifest(version, assets / exe, signature, notes))
    sums = "".join(f"{item['sha256']}  {k}\n" for k, item in inventory(assets).items())
    (assets / "SHA256SUMS").write_text(sums, "ascii", newline="\n")


def check_signing_environment():
    env = f"repos/{REPO}/environments/z3-release"
    settings = gh("api", env)
    reviewers = [
        member["reviewer"].get("login")
        for rule in settings["protection_rules"]
        if rule["type"] == "required_reviewers"
        for member in rule["reviewers"]
    ]
    policy = gh("api", env + "/deployment-branch-policies")
    branches = [(item["type"], item["name"]) for item in policy["branch_policies"]]
    names = {entry["name"] for entry in gh("api", env + "/secrets")["secrets"]}
    need(
        reviewers == ["mayakori"]
        and (settings.get("deployment_branch_policy") or {}).get(
            "custom_branch_policies"
        )
        and policy["total_count"] == 1
        and branches == [("branch", "main")]
        and {"TAURI_SIGNING_PRIVATE_KEY", "TAURI_SIGNING_PRIVATE_KEY_PASSWORD"}
        <= names,
        "Incomplete or unprotected z3-release environment",
    )


def check_signing_files(target):
    import base64

    files = {
        ".github/workflows/z3-sign.yml": HERE / "z3-sign.yml",
        **{
            name: ROOT / name
            for name in (
                "tests/cd/signing.py",
                "tests/cd/sign/Cargo.toml",
                "tests/cd/sign/Cargo.lock",
                "tests/cd/sign/src/main.rs",
                "src-tauri/updater.pub",
            )
        },
    }
    for name, source in files.items():
        row = gh("api", f"repos/{REPO}/contents/{name}?ref={target}")
        text = base64.b64decode(row["content"]).decode("utf8").replace("\r\n", "\n")
        need(text == source.read_text("utf8"), f"Unexpected signing file: {name}")


def remote_signature(draft_id, target, version, hashes):
    exe, archive = signing.names(version)
    response = gh(
        "api",
        f"repos/{REPO}/actions/workflows/z3-sign.yml/dispatches",
        "-H",
        "X-GitHub-Api-Version: 2026-03-10",
        "-f",
        "ref=main",
        "-f",
        "inputs[operation]=sign",
        "-f",
        f"inputs[target]={target}",
        "-f",
        f"inputs[draft_id]={draft_id}",
        "-f",
        f"inputs[version]={version}",
        "-f",
        f"inputs[setup_sha]={hashes[exe]}",
        "-f",
        f"inputs[zip_sha]={hashes[archive]}",
    )
    run_id = str(int(response["workflow_run_id"]))
    print(
        f"Review signing request: https://github.com/{REPO}/actions/runs/{run_id}",
        flush=True,
    )
    gh("run", "watch", run_id, "--exit-status", "-R", REPO)
    result = gh("api", f"repos/{REPO}/actions/runs/{run_id}")
    need(
        result["head_sha"] == target
        and result["event"] == "workflow_dispatch"
        and result["conclusion"] == "success",
        "Signing run mismatch",
    )
    draft = gh("api", f"{API}/{draft_id}")
    need(draft["draft"] and draft["tag_name"] == "v" + version, "Draft changed")
    (sig,) = [a for a in draft["assets"] if a["name"] == exe + ".sig"]
    need(0 < sig["size"] < 8192, "Invalid signature size")
    data = run(
        [
            "gh",
            "api",
            "--hostname",
            "github.com",
            f"{API}/assets/{int(sig['id'])}",
            "-H",
            "Accept: application/octet-stream",
        ],
        stdout=subprocess.PIPE,
    ).stdout
    need(
        "sha256:" + hashlib.sha256(data).hexdigest() == sig["digest"],
        "Signature changed",
    )
    return data.decode("ascii")


def required_cases(catalog):
    from tests.ci import jenkins_gate as j
    from tests.ci import policy

    return {
        c["case"]
        for c in policy.expand(catalog)
        if c["runner"] not in j.REQUIRED and policy.release_required(c)
    }


def previous_main(revision):
    # A fast-forward can land on a merge whose first parent is a work branch.
    # Compare against the actual last main transition, independently of Jenkins.
    history = git("reflog", "show", "-2", "--format=%H", "refs/heads/main").splitlines()
    need(
        len(history) == 2 and history[0] == revision and history[1] != revision,
        "Missing or stale main reflog",
    )
    return history[1]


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
        j.oid(previous_main(revision)),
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
    check_signing_environment()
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
        and repo["default_branch"] == "main"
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
        check_signing_files(args.target)
        need(
            not any(
                r["tag_name"] == "v" + v
                for page in gh("api", API, "--paginate", "--slurp")
                for r in page
            ),
            "Existing release or draft: inspect before retry",
        )
    else:
        result = run(
            [build_signer(), "preview", v, assets / exe.name], stdout=subprocess.PIPE
        )
        sig = result.stdout.decode("ascii").strip()
        (assets / (exe.name + ".sig")).write_text(sig, "ascii")
        finish_assets(assets, v, exe.name, sig, notes)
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

        def record(state, url, draft_id):
            report.update(
                assets=inventory(assets),
                phase=state,
                draftId=draft_id,
                published={"draft": False, "pending": None, "public": True}[state],
                url=url,
                verified=False,
            )
            write(root / "result.json", report)

        url = upload(
            v, notes, assets, files, args.target, recheck=recheck, record=record
        )
        report.update(phase="verified", verified=True)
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
