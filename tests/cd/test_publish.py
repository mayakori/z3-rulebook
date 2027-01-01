import json
from pathlib import Path

import pytest

from . import publish as p


def test_public_manifest(tmp_path):
    exe = tmp_path / "Z3-Rulebook-1.2.3-windows-x64-setup.exe"
    exe.write_bytes(b"setup")
    m = p.manifest("1.2.3", exe, "signed", "notes")
    item = m["platforms"]["windows-x86_64"]
    assert item["signature"] == "signed"
    assert (
        item["url"]
        == "https://github.com/mayakori/z3-rulebook/releases/download/v1.2.3/"
        + exe.name
    )
    with pytest.raises(ValueError):
        p.manifest("1.2.4", exe, "signed", "notes")
    with pytest.raises(ValueError):
        p.manifest("1.2.3", exe, "", "notes")


def test_public_gate():
    from tests.ci import policy

    catalog = policy.catalog()
    assert p.required_cases(catalog) == {
        "EXPAND.ORDER",
        "EXPAND.MUTATION",
        "EXPAND.RECOVERY",
        "RC.BUILD",
        "RC.SMOKE",
        "RC.IDENTITY",
    }
    assert not any(
        c.get("release_hold")
        for c in policy.expand(catalog)
        if c["case"] == "TREND.MEMORY"
    )

    ctx = {"commit": "rev", "files": {"setup": {"sha256": "ok"}}, "releaseHolds": []}
    proof = {
        "commit": "rev",
        "files": ctx["files"],
        "release": "PASS",
        "ci": "PASS",
        "releaseHolds": [],
        "sandbox": "PASS",
        "approval": "abc",
    }
    p.gate(ctx, proof, "abc")
    for key, value in (
        ("commit", "other"),
        ("files", {}),
        ("releaseHolds", ["D06-MEM-001"]),
        ("release", "BLOCKED"),
        ("ci", "FAIL"),
        ("approval", "old"),
        ("sandbox", "BLOCKED"),
    ):
        with pytest.raises(ValueError):
            p.gate(ctx, {**proof, key: value}, "abc")
    with pytest.raises(ValueError):
        p.gate({**ctx, "releaseHolds": ["hold"]}, proof, "abc")


def test_main_receipt_uses_actual_transition(monkeypatch):
    old, revision, wrong = "a" * 40, "b" * 40, "c" * 40
    calls = []

    def git(*args):
        calls.append(args)
        if args[0] == "reflog":
            return revision + "\n" + old
        raise AssertionError(args)

    monkeypatch.setattr(p, "git", git)
    assert p.previous_main(revision) == old
    assert calls[0][-1] == "refs/heads/main"
    with pytest.raises(ValueError):
        p.previous_main(wrong)
    monkeypatch.setattr(p, "git", lambda *args: revision)
    with pytest.raises(ValueError):
        p.previous_main(revision)


def test_signing_request_checks_draft():
    tag, target = "v0.1.0", "a" * 40
    exe = "Z3-Rulebook-0.1.0-windows-x64-setup.exe"
    archive = exe.replace("-setup.exe", "-portable.zip")
    hashes = {exe: "b" * 64, archive: "c" * 64}
    draft = {
        "id": 10,
        "draft": True,
        "tag_name": tag,
        "target_commitish": target,
        "assets": [
            {"id": i, "name": k, "digest": "sha256:" + v}
            for i, (k, v) in enumerate(hashes.items(), 1)
        ],
    }
    from . import signing

    assert signing.validate(draft, "10", target, "0.1.0", hashes) == 1
    for key, value in (
        ("id", 12),
        ("draft", False),
        ("tag_name", "v0.2.0"),
        ("target_commitish", "d" * 40),
        ("assets", []),
    ):
        with pytest.raises(ValueError):
            signing.validate({**draft, key: value}, "10", target, "0.1.0", hashes)
    with pytest.raises(ValueError):
        signing.validate(draft, "10", target, "0.1.0", {**hashes, exe: "f" * 64})


def test_signing_environment(monkeypatch):
    rules = [
        {
            "type": "required_reviewers",
            "reviewers": [{"reviewer": {"login": "mayakori"}}],
        }
    ]
    branches = [{"type": "branch", "name": "main"}]
    secrets = [
        {"name": k}
        for k in ("TAURI_SIGNING_PRIVATE_KEY", "TAURI_SIGNING_PRIVATE_KEY_PASSWORD")
    ]

    def api(_, path):
        if path.endswith("/deployment-branch-policies"):
            return {"branch_policies": branches, "total_count": len(branches)}
        if path.endswith("/secrets"):
            return {"secrets": secrets}
        return {
            "protection_rules": rules,
            "deployment_branch_policy": {"custom_branch_policies": True},
        }

    monkeypatch.setattr(p, "gh", api)
    p.check_signing_environment()
    for items in (rules, branches, secrets):
        removed = items.pop()
        with pytest.raises(ValueError):
            p.check_signing_environment()
        items.append(removed)
    branches.append({"type": "tag", "name": "main"})
    with pytest.raises(ValueError):
        p.check_signing_environment()


def test_remote_signature_bound_to_run(monkeypatch):
    from types import SimpleNamespace

    version = "0.1.0"
    exe, archive = p.signing.names(version)
    hashes = {exe: "1" * 64, archive: "2" * 64}
    target = "a" * 40
    result = {"head_sha": target, "event": "workflow_dispatch", "conclusion": "success"}
    signature = b"mock-signature"
    asset = {
        "name": exe + ".sig",
        "id": 17,
        "size": len(signature),
        "digest": "sha256:" + p.hashlib.sha256(signature).hexdigest(),
    }

    def client(*args):
        if args[1].endswith("/dispatches"):
            assert "inputs[draft_id]=12" in args and "inputs[target]=" + target in args
            assert (
                "inputs[setup_sha]=" + hashes[exe] in args
                and "inputs[zip_sha]=" + hashes[archive] in args
            )
            return {"workflow_run_id": 221}
        if args[:2] == ("run", "watch"):
            assert args[2] == "221" and "--exit-status" in args
        elif args[1].endswith("/runs/221"):
            return result
        else:
            assert args[1] == p.API + "/12"
            return {"draft": True, "tag_name": "v" + version, "assets": [asset]}

    def download(cmd, **kwargs):
        assert p.API + "/assets/17" in cmd
        return SimpleNamespace(stdout=signature)

    monkeypatch.setattr(p, "gh", client)
    monkeypatch.setattr(p, "run", download)
    assert p.remote_signature(12, target, version, hashes) == signature.decode()
    for field, bad in (
        ("head_sha", "c" * 40),
        ("event", "push"),
        ("conclusion", "skipped"),
    ):
        with monkeypatch.context() as patch:
            patch.setitem(result, field, bad)
            with pytest.raises(ValueError, match="run mismatch"):
                p.remote_signature(12, target, version, hashes)
    asset["digest"] = "sha256:" + "f" * 64
    with pytest.raises(ValueError, match="Signature changed"):
        p.remote_signature(12, target, version, hashes)


def test_public_draft(tmp_path):
    asset = tmp_path / "latest.json"
    asset.write_text(json.dumps({"version": "1.2.3"}))
    files = p.inventory(tmp_path)
    calls = []

    def gh(*args):
        calls.append(args)
        if args[0] == "api" and args[1].endswith("/releases"):
            return [
                {
                    "tag_name": "v1.2.3",
                    "draft": True,
                    "id": 7,
                    "assets": [{"name": "latest.json", "digest": "sha256:wrong"}],
                }
            ]

    with pytest.raises(ValueError):
        p.upload("1.2.3", "notes", tmp_path, files, "a" * 40, gh)
    assert "--draft" in calls[0]
    assert len(calls) == 2


def test_public_roundtrip(tmp_path, monkeypatch):
    tag = "v1.2.3-beta.1"
    sha = "a" * 40
    for name in p.signing.names(tag[1:]):
        (tmp_path / name).write_bytes(b"candidate")
    files = p.inventory(tmp_path)
    draft = {
        "tag_name": tag,
        "draft": True,
        "prerelease": True,
        "target_commitish": sha,
        "id": 7,
        "body": "notes",
        "html_url": "url",
    }
    log = []

    def current():
        return dict(
            draft,
            assets=[
                {"id": i, "name": name, "digest": "sha256:" + row["sha256"]}
                for i, (name, row) in enumerate(p.inventory(tmp_path).items(), 1)
            ],
        )

    def client(*args):
        log.append(args[:2])
        if args[:2] == ("release", "create"):
            assert "--prerelease" in args and "--draft" in args
            assert len(files) == 2
        elif args[:2] == ("api", p.API):
            return [current()]
        elif args[1] == p.API + "/7":
            if "--method" not in args:
                return current()
            assert "make_latest=false" in args
            assert len(current()["assets"]) == 5
            log.append("published")
            return dict(current(), draft=False)
        elif args[1].startswith("https://uploads.github.com/"):
            assert "/releases/7/assets?name=" in args[1]
            assert Path(args[-1]).name in ("SHA256SUMS", "latest.json")
            log.append("attached")
        elif args[0] == "api":
            return {"sha": sha}
        else:
            dest = Path(args[-1])
            for asset in tmp_path.iterdir():
                (dest / asset.name).write_bytes(asset.read_bytes())

    def remote(*args):
        log.append("signed")
        return "signed-update"

    monkeypatch.setattr(p, "remote_signature", remote)
    monkeypatch.setattr(p, "verify_signature", lambda *args: log.append("verified"))
    assert (
        p.upload(
            tag[1:],
            "notes",
            tmp_path,
            files,
            sha,
            client,
            recheck=lambda: log.append("approved"),
        )
        == "url"
    )
    assert [x for x in log if isinstance(x, str)] == [
        "approved",
        "signed",
        "verified",
        "attached",
        "attached",
        "approved",
        "published",
    ]
    assert log[-1] == ("release", "download")


def test_reject_untrusted_signature(tmp_path, monkeypatch):
    exe, archive = p.signing.names("0.1.0")
    for name in [exe, archive]:
        (tmp_path / name).write_bytes(b"test")
    files = p.inventory(tmp_path)
    log = []

    def client(*args):
        log.append(args[:2])
        if args[0] == "api":
            return [
                {
                    "html_url": "draft-url",
                    "tag_name": "v0.1.0",
                    "draft": True,
                    "id": 7,
                    "target_commitish": "a" * 40,
                    "body": "notes",
                    "prerelease": False,
                    "assets": [
                        {"id": i, "name": k, "digest": "sha256:" + v["sha256"]}
                        for i, (k, v) in enumerate(files.items(), 1)
                    ],
                }
            ]

    def reject(*args):
        raise ValueError("bad signature")

    monkeypatch.setattr(p, "remote_signature", lambda *args: "wrong")
    monkeypatch.setattr(p, "verify_signature", reject)
    draft_states = []
    with pytest.raises(ValueError, match="bad signature"):
        p.upload(
            "0.1.0",
            "notes",
            tmp_path,
            files,
            "a" * 40,
            client,
            recheck=lambda: None,
            record=lambda state, url, draft_id: draft_states.append((state, draft_id)),
        )
    assert draft_states == [("draft", 7)]
    assert log == [("release", "create"), ("api", p.API)]
    assert not (tmp_path / "latest.json").exists()
