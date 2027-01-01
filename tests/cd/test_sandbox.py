import json
import shutil
import subprocess
from pathlib import Path
from unittest.mock import Mock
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
        "defaultRuntimeLaunch": "PASS",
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
    for status in (None, "BLOCKED"):
        row = {**result, "defaultRuntimeLaunch": status}
        assert s.verdict(row, "abc", "xyz", False) == "BLOCKED"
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
    with pytest.raises(RuntimeError, match="Sandbox guest required"):
        guest.repair_registration("1.0.0.1", "1.0.0.2")


def test_sandbox_runtime_identity(monkeypatch, tmp_path):
    from . import guest

    monkeypatch.setattr(guest, "windows_user", lambda: "host")
    monkeypatch.setenv("USERNAME", "WDAGUtilityAccount")
    monkeypatch.setattr(guest, "__file__", str(guest.BASE / "guest.py"))
    with pytest.raises(RuntimeError, match="Sandbox guest required"):
        guest.repair_registration("1.0.0.1", "1.0.0.2")

    monkeypatch.setattr(guest, "RUNTIME_ROOT", tmp_path)
    version = "1.0.1.2"
    for rel in guest.RUNTIME_FILES:
        path = tmp_path / version / rel
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(b"original")

    def verify(*args, **kwargs):
        assert kwargs["check"]
        path.write_bytes(b"replaced during verification")

    monkeypatch.setattr(s.subprocess, "run", verify)
    assert s.verified_runtimes() == {}
    assert version in s.verified_runtimes()


def test_sandbox_registration_plan():
    from . import guest

    old, new = "1.0.1.2", "1.0.1.3"
    prev = str(guest.RUNTIME_ROOT / old)
    expected = str(guest.RUNTIME_ROOT / new)
    assert guest.registration_plan(old, new, old, prev) == {
        "pv": new,
        "EBWebView": expected,
    }
    for version, path in [(old, "D:/unrelated"), (new, prev), (old, None)]:
        with pytest.raises(ValueError):
            guest.registration_plan(old, new, version, path)


def test_sandbox_runtime_repair(tmp_path):
    from . import guest

    old, new = "1.0.0.1", "1.0.0.2"
    files = {}
    for name in guest.RUNTIME_FILES:
        path = tmp_path / new / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(name.encode())
        files[name] = guest.sha(path)
    verified = {new: files}
    assert guest.repair_target(tmp_path, old, verified) == new
    for version in (new, "", "../outside", "1.0.0.3"):
        assert guest.repair_target(tmp_path, version, verified) is None
    assert guest.repair_target(tmp_path, old, {}) is None
    assert guest.repair_target(tmp_path, old, {new: {}}) is None
    path.write_bytes(b"wrong")
    assert guest.repair_target(tmp_path, old, verified) is None
    path.write_bytes(name.encode())
    (tmp_path / old).mkdir()
    (tmp_path / old / "msedge.dll").touch()
    assert guest.repair_target(tmp_path, old, verified) is None
    shutil.copytree(tmp_path / new, tmp_path / "1.0.0.4")
    assert guest.repair_target(tmp_path, "1.0.0.0", verified) is None


def test_sandbox_webview(monkeypatch, tmp_path):
    from . import guest

    monkeypatch.setenv("WEBVIEW2_BROWSER_EXECUTABLE_FOLDER", "stale-path")
    monkeypatch.setenv("LOCALAPPDATA", str(tmp_path))
    monkeypatch.setattr(guest, "private_desktop", lambda *args: None)
    monkeypatch.setattr(guest.c.windll.kernel32, "SetErrorMode", lambda mode: None)

    def launch(args, *, cwd, env):
        assert "WEBVIEW2_BROWSER_EXECUTABLE_FOLDER" not in env
        assert env["LOCALAPPDATA"] == str(tmp_path)
        raise OSError("default launch failed")

    monkeypatch.setattr(guest.subprocess, "Popen", launch)
    for restore in (False, True):
        with pytest.raises(OSError, match="default launch failed"):
            guest.app_test(None, "test", tmp_path / "app.exe", tmp_path, restore)

    proc = Mock(pid=42)
    proc.poll.return_value = None
    monkeypatch.setattr(guest.subprocess, "Popen", lambda *args, **kwargs: proc)
    monkeypatch.setattr(guest, "window_classes", lambda *args: ["#32770"])

    def timeout(*args):
        raise ValueError("App did not start")

    monkeypatch.setattr(guest, "wait_for", timeout)
    with pytest.raises(ValueError, match="App did not start.*#32770"):
        guest.app_test(None, "test", tmp_path / "app.exe", tmp_path, False)
    proc.terminate.assert_called_once()
    proc.wait.assert_called_once_with(timeout=10)
