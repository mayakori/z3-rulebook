import shutil
import subprocess
import sys
from pathlib import Path

import pytest


@pytest.mark.skipif(sys.platform != "win32", reason="Windows UI test entry point")
def test_native_ui_requires_explicit_opt_in(tmp_path):
    # Even if the guard regresses, this check cannot launch the real preview.
    script = Path(__file__).with_name("desktop-windows.ps1")
    result = subprocess.run(
        [
            shutil.which("pwsh.exe") or "powershell.exe",
            "-NoProfile",
            "-NonInteractive",
            "-File",
            str(script),
            "-Executable",
            str(tmp_path / "missing.exe"),
        ],
        check=False,
        capture_output=True,
        creationflags=subprocess.CREATE_NO_WINDOW,
        timeout=15,
    )
    assert result.returncode == 2, result.stderr
    assert b"-Interactive" in result.stderr


@pytest.mark.skipif(sys.platform != "win32", reason="Win32 desktop guard")
def test_incorrect_desktop_never_runs_preview(tmp_path):
    result = subprocess.run(
        [
            shutil.which("pwsh.exe"),
            "-NoProfile",
            "-NonInteractive",
            "-File",
            str(Path(__file__).with_name("desktop-windows.ps1")),
            "-Interactive",
            "-IsolatedDesktop",
            "RGTest-never-created",
            "-Executable",
            str(tmp_path / "missing.exe"),
        ],
        capture_output=True,
        check=False,
        timeout=20,
        creationflags=subprocess.CREATE_NO_WINDOW,
    )
    assert result.returncode == 2
    assert b"INACTIVE_DESKTOP_REQUIRED" in result.stderr
