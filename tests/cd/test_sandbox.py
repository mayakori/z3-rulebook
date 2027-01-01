import json
import subprocess
from pathlib import Path
from xml.etree import ElementTree as ET

import pytest

from . import sandbox as s


def test_sandbox_boundaries(tmp_path):
    src = tmp_path / "input & 한글"
    out = tmp_path / "output"
    doc = ET.fromstring(s.config(src, out))
    assert (
        doc.findtext("Networking") == doc.findtext("ClipboardRedirection") == "Disable"
    )
    assert [
        (x.findtext("HostFolder"), x.findtext("ReadOnly"))
        for x in doc.findall("MappedFolders/MappedFolder")
    ] == [(str(src), "true"), (str(out), "false")]
    assert "setup.exe" not in doc.findtext("LogonCommand/Command")
    with pytest.raises(ValueError):
        s.candidate("../outside")


def test_sandbox_ownership(tmp_path):
    calls = []

    def cli(args, **kw):
        calls.append(args)
        if args[1] == "start":
            raise subprocess.TimeoutExpired(args, 1)

    with pytest.raises(subprocess.TimeoutExpired):
        s.session("wsb.exe", tmp_path, tmp_path / "output", "test-id", cli)
    assert [cmd[1] for cmd in calls] == ["start", "stop"]
    assert all(cmd[cmd.index("--id") + 1] == "test-id" for cmd in calls)


def test_sandbox_verdict():
    assert (
        s.version("0.1.0-beta.2")
        < s.version("0.1.0-beta.11")
        < s.version("0.1.0")
        < s.version("0.2.0")
    )
    result = {
        "run": "abc",
        "status": "PASS",
        "sha256": "xyz",
        "setup": {"readyMs": 30000, "closeMs": 10000, "remaining": 0},
        "checks": dict.fromkeys(s.REQUIRED, True),
        "isolation": {
            "id": "RGTest-123456789abc",
            "before": "Default",
            "after": "Default",
            "exit": 0,
            "desktopAbsent": True,
            "desktopHandleClosed": True,
            "samples": 4,
            "teardownMs": 210,
            "testInput": 0,
            "changedInput": 0,
            "notReadable": 0,
            "testPidsForeground": 0,
            "activeAfterDriver": 0,
        },
    }
    assert s.verdict(result, "abc", "xyz", False) == "BLOCKED"
    result["hostIsolation"] = {**result["isolation"], "id": "RGTest-abcdef012345"}
    assert s.verdict(result, "abc", "xyz", False) == "PASS"
    bad = json.loads(json.dumps(result))
    bad["hostIsolation"]["testInput"] = 1
    assert s.verdict(bad, "abc", "xyz", False) == "FAIL"
    bad = json.loads(json.dumps(result))
    bad["isolation"]["teardownMs"] = 10001
    assert s.verdict(bad, "abc", "xyz", False) == "FAIL"
    assert s.verdict({**result, "setup": {}}, "abc", "xyz", False) == "BLOCKED"
    for field in ("readyMs", "closeMs", "remaining"):
        bad = json.loads(json.dumps(result))
        bad["setup"][field] += 1
        assert s.verdict(bad, "abc", "xyz", False) == "FAIL"
    assert s.verdict(result, "abc", "xyz", True) != "PASS"
    assert s.verdict(result, "other", "xyz", False) != "PASS"
    assert s.verdict(result, "abc", "wrong", False) != "PASS"
    bad = json.loads(json.dumps(result))
    bad["isolation"]["activeAfterDriver"] = 1
    assert s.verdict(bad, "abc", "xyz", False) == "FAIL"
    for key in s.REQUIRED:
        assert (
            s.verdict(
                {**result, "checks": {**result["checks"], key: False}},
                "abc",
                "xyz",
                False,
            )
            != "PASS"
        )
    assert s.verdict({}, "abc", "xyz", False) == "BLOCKED"


def test_sandbox_guest_refuses_host():
    from . import guest

    with pytest.raises(RuntimeError):
        guest.guard("main", Path("C:/D13"))
    with pytest.raises(RuntimeError):
        guest.guard("WDAGUtilityAccount", Path("C:/host"))


def test_sandbox_webview(tmp_path):
    from .guest import runtime_path

    versions = ["159.0.4402.72", "159.0.4402.78"]
    assert runtime_path(tmp_path, versions[0]) is None
    for version in reversed(versions):
        path = tmp_path / version
        path.mkdir()
        (path / "msedgewebview2.exe").touch()
        (path / "msedge.dll").touch()
    assert runtime_path(tmp_path, versions[0]).name == versions[0]
    (tmp_path / versions[0] / "msedge.dll").unlink()
    assert runtime_path(tmp_path, versions[0]).name == versions[1]
    assert runtime_path(tmp_path, "../../outside") is None
