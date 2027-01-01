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
        "COMPAT.DPI", "EXPAND.ORDER", "EXPAND.MUTATION", "EXPAND.RECOVERY",
        "RC.BUILD", "RC.SMOKE", "RC.IDENTITY",
    }
    assert not any(
        c.get("release_hold") for c in policy.expand(catalog)
        if c["case"] == "TREND.MEMORY"
    )

    ctx = {"commit": "rev", "files": {"setup": {"sha256": "ok"}}, "releaseHolds": []}
    proof = {
        "commit": "rev",
        "files": ctx["files"],
        "release": "PASS",
        "ci": "PASS",
        "releaseHolds": [],
        "signatures": "PASS",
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
        ("signatures", None),
        ("approval", "old"),
        ("sandbox", "BLOCKED"),
    ):
        with pytest.raises(ValueError):
            p.gate(ctx, {**proof, key: value}, "abc")
    with pytest.raises(ValueError):
        p.gate({**ctx, "releaseHolds": ["hold"]}, proof, "abc")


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


def test_public_roundtrip(tmp_path):
    source = tmp_path / "latest.json"
    source.write_text("{}", encoding="utf8")
    files = p.inventory(tmp_path)
    tag = "v1.2.3-beta.1"
    sha = "a" * 40
    draft = {
        "tag_name": tag,
        "draft": True,
        "prerelease": True,
        "target_commitish": sha,
        "id": 7,
        "body": "notes",
        "html_url": "url",
        "assets": [
            {"name": source.name, "digest": "sha256:" + files[source.name]["sha256"]}
        ],
    }
    log = []

    def client(*args):
        log.append(args[:2])
        if args[:2] == ("release", "create"):
            assert "--prerelease" in args and "--draft" in args
        elif args[:2] == ("api", p.API):
            return [draft]
        elif args[1] == p.API + "/7":
            assert "make_latest=false" in args
            return dict(draft, draft=False)
        elif args[0] == "api":
            return {"sha": sha}
        else:
            dest = Path(args[-1])
            (dest / source.name).write_bytes(source.read_bytes())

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
    assert log[2] == "approved"
    assert log[-1] == ("release", "download")
