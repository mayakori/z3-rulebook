import hashlib
from zipfile import ZipFile

import pytest

from . import local


def test_nsis_marker():
    marker = b"__TAURI_BUNDLE_TYPE_VAR_UNK"
    expected = b"x__TAURI_BUNDLE_TYPE_VAR_NSSy"
    assert local.nsis_gui_digest(b"x" + marker + b"y") == {
        "size": len(expected),
        "sha256": hashlib.sha256(expected).hexdigest(),
    }
    for raw in (b"", marker * 2):
        with pytest.raises(ValueError):
            local.nsis_gui_digest(raw)


def test_installer_commands():
    with pytest.raises(ValueError):
        local.check_installer("", "")


def test_clean_windows_runtime(tmp_path):
    path = tmp_path / "app.exe"
    header = b"MZ" + bytes(58) + b"\x40\0\0\0PE\0\0\x64\x86"
    path.write_bytes(header + b"KERNEL32.dll\0")
    local.check_pe(path)
    for dll in (b"VCRUNTIME140.dll", b"vcruntime140_1.DLL"):
        path.write_bytes(header + dll + b"\0")
        with pytest.raises(ValueError, match="runtime"):
            local.check_pe(path)


def test_package_inventory(tmp_path):
    root = tmp_path / "package"
    root.mkdir()
    exe = root / "app.exe"
    exe.write_bytes(b"original")
    expected = local.inventory(root)
    local.check_files(root, expected)
    for change in (b"Original", None):
        if change:
            exe.write_bytes(change)
        else:
            exe.unlink()
        with pytest.raises(ValueError):
            local.check_files(root, expected)
    exe.write_bytes(b"original")
    (root / "other").touch()
    with pytest.raises(ValueError):
        local.check_files(root, expected)


def test_portable_archive(tmp_path):
    archive = tmp_path / "bad.zip"
    for entries in (["../escape"], ["app", "APP"], ["app", "extra"]):
        with ZipFile(archive, "w") as z:
            for entry in entries:
                z.writestr(entry, b"x")
        with pytest.raises(ValueError):
            local.unpack_zip(archive, tmp_path / "out", {"app": {}})
    assert not (tmp_path / "escape").exists()


def test_local_gate():
    state = {
        "exit": 0,
        "desktopAbsent": True,
        "desktopHandleClosed": True,
        "activeAfterDriver": 0,
        "testInput": 0,
        "notReadable": 0,
        "testPidsForeground": 0,
        "remoteDrives": 0,
        "teardownMs": 400,
        "samples": 10,
    }
    row = {"readyMs": 30000, "closeMs": 9600, "status": "PASS"}
    assert local.smoke_status(state, row) == "PASS"
    for field in ("activeAfterDriver", "testInput", "testPidsForeground", "exit"):
        assert local.smoke_status({**state, field: 1}, row) == "FAIL"
    assert local.smoke_status(state, {**row, "readyMs": 30001}) == "FAIL"
    assert local.smoke_status(state, {**row, "closeMs": 9601}) == "FAIL"
    assert local.smoke_status(state, {}) == "BLOCKED"
    assert local.smoke_status({}, row) == "BLOCKED"
    assert local.local_status(["PASS", "BLOCKED"]) == "BLOCKED"
    assert local.local_status(["FAIL", "BLOCKED"]) == "FAIL"
