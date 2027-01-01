"""D13 guest only. This file is copied to C:/D13 inside Windows Sandbox."""

import ctypes as c
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import time
import uuid
import winreg
from ctypes import wintypes as w
from pathlib import Path

BASE = Path("C:/D13")
OUT = Path("C:/D13Out")
MENU = r"Software\Classes\Directory\shell\Z3Rulebook"
REG = r"Software\Microsoft\Windows\CurrentVersion\Uninstall\Z3 Rulebook"


def guard(user, folder):
    if user.casefold() != "wdagutilityaccount" or folder != BASE:
        raise RuntimeError("Windows Sandbox guest required")


def require(ok, reason):
    if not ok:
        raise ValueError(reason)


def read(path):
    return json.loads(path.read_text("utf-8"))


def save(path, row):
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(row), "utf-8")
    tmp.replace(path)


def sha(path):
    with path.open("rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest()


def value(key, field="", hive=winreg.HKEY_CURRENT_USER):
    try:
        with winreg.OpenKey(hive, key) as handle:
            return winreg.QueryValueEx(handle, field)[0]
    except FileNotFoundError:
        return None


RUNTIME_FILES = (
    "msedgewebview2.exe",
    "msedge.dll",
    "EBWebView/x64/EmbeddedBrowserWebView.dll",
)
RUNTIME_ROOT = Path("C:/Program Files (x86)/Microsoft/EdgeWebView/Application")
MACHINE_CLIENT = (
    r"SOFTWARE\WOW6432Node\Microsoft\EdgeUpdate\Clients"
    r"\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}"
)


def repair_target(root, registered, verified):
    """Only fix a stale guest image, never choose between installations."""
    pattern = r"[0-9]+(?:\.[0-9]+){3}"
    if not re.fullmatch(pattern, registered) or not root.is_dir():
        return None
    if any((root / registered / rel).exists() for rel in RUNTIME_FILES):
        return None
    candidates = [
        d
        for d in root.iterdir()
        if re.fullmatch(pattern, d.name)
        and all((d / rel).is_file() for rel in RUNTIME_FILES)
    ]
    if len(candidates) != 1:
        return None
    target = candidates[0]
    if tuple(map(int, target.name.split("."))) <= tuple(
        map(int, registered.split("."))
    ):
        return None
    hashes = verified.get(target.name, {})
    for rel in RUNTIME_FILES:
        file = target / rel
        if file.resolve() != file or hashes.get(rel) != sha(file):
            return None
    return target.name


def registration_plan(previous, target, state_version, state_path):
    require(
        state_version == previous
        and state_path
        and Path(state_path) == RUNTIME_ROOT / previous,
        "Unexpected WebView2 ClientState",
    )
    return {"pv": target, "EBWebView": str(RUNTIME_ROOT / target)}


def windows_user():
    user = c.create_unicode_buffer(257)
    size = w.DWORD(len(user))
    if not c.windll.advapi32.GetUserNameW(user, c.byref(size)):
        raise c.WinError()
    return user.value


def repair_registration(previous, target):
    guard(windows_user(), Path(__file__).resolve().parent)
    guard(os.environ.get("USERNAME", ""), Path(__file__).resolve().parent)
    require(
        Path(sys.executable) == BASE / "pythonw.exe"
        and OUT.is_dir()
        and len(sys.argv) == 3
        and Path(sys.argv[2]) == BASE / ".harness/win-dev-install/evidence",
        "Unexpected guest driver",
    )
    mode = winreg.KEY_QUERY_VALUE | winreg.KEY_SET_VALUE
    state_key = MACHINE_CLIENT.replace("Clients", "ClientState")
    with (
        winreg.OpenKey(winreg.HKEY_LOCAL_MACHINE, MACHINE_CLIENT, 0, mode) as key,
        winreg.OpenKey(winreg.HKEY_LOCAL_MACHINE, state_key, 0, mode) as state,
    ):
        require(
            winreg.QueryValueEx(key, "pv") == (previous, winreg.REG_SZ),
            "Runtime registration changed",
        )
        plan = registration_plan(
            previous,
            target,
            winreg.QueryValueEx(state, "pv")[0],
            winreg.QueryValueEx(state, "EBWebView")[0],
        )
        for name, data in plan.items():
            winreg.SetValueEx(state, name, 0, winreg.REG_SZ, data)
            require(winreg.QueryValueEx(state, name)[0] == data, "ClientState mismatch")
        winreg.SetValueEx(key, "pv", 0, winreg.REG_SZ, target)
    require(runtime() == target, "Guest runtime registration did not persist")


def runtime():
    client = r"Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}"
    for prefix, hive in (
        ("SOFTWARE\\WOW6432Node\\", winreg.HKEY_LOCAL_MACHINE),
        ("SOFTWARE\\", winreg.HKEY_LOCAL_MACHINE),
        ("SOFTWARE\\", winreg.HKEY_CURRENT_USER),
    ):
        registered = value(prefix + client, "pv", hive)
        if registered:
            return registered
    return ""


def wait_for(check, seconds, reason):
    end = time.monotonic() + seconds
    while time.monotonic() < end:
        if check():
            return
        time.sleep(0.1)
    raise ValueError(reason)


def private_desktop(desktop, tag, thread=None):
    thread_id = thread or desktop.win(desktop.k, "GetCurrentThreadId", w.DWORD)()
    get = desktop.win(desktop.u, "GetThreadDesktop", w.HANDLE, w.DWORD)
    active = desktop.inputname()
    require(
        re.fullmatch("RGTest-[a-f0-9]{12}", tag)
        and active
        and active != tag
        and desktop.name(desktop.check(get(thread_id))) == tag,
        "Desktop mismatch",
    )


def active_children(desktop):
    # JobObjectBasicAccountingInformation includes the driver itself.
    counts = (w.DWORD * 12)()
    query = desktop.win(
        desktop.k,
        "QueryInformationJobObject",
        w.BOOL,
        w.HANDLE,
        c.c_int,
        c.c_void_p,
        w.DWORD,
        c.c_void_p,
    )
    desktop.check(query(None, 1, c.byref(counts), c.sizeof(counts), None))
    return counts[10] - 1


def window_classes(desktop, process_id):
    find = desktop.win(
        desktop.u, "FindWindowExW", w.HWND, w.HWND, w.HWND, w.LPCWSTR, w.LPCWSTR
    )
    cls = desktop.win(desktop.u, "GetClassNameW", c.c_int, w.HWND, w.LPWSTR, c.c_int)
    hwnd = None
    names = []
    for _ in range(128):
        hwnd = find(None, hwnd, None, None)
        if not hwnd:
            break
        pid = w.DWORD()
        desktop.pidof(hwnd, c.byref(pid))
        if pid.value == process_id:
            name = c.create_unicode_buffer(128)
            if cls(hwnd, name, len(name)):
                names.append(name.value)
    return names


def app_test(desktop, tag, exe, data, restore):
    # Exercise the exact registered action without launching the Explorer shell.
    private_desktop(desktop, tag)
    start = time.monotonic()
    # Turn missing-DLL dialogs into immediate loader errors on the private desktop.
    c.windll.kernel32.SetErrorMode(3)
    env = os.environ.copy()
    env.pop("WEBVIEW2_BROWSER_EXECUTABLE_FOLDER", None)
    proc = subprocess.Popen(
        [exe] if restore else [exe, "--open-folder", data], cwd=exe.parent, env=env
    )
    try:
        return check_running_app(desktop, tag, exe, data, proc, start)
    except Exception as exc:
        if proc.poll() is not None:
            raise
        try:
            classes = window_classes(desktop, proc.pid)
        finally:
            proc.terminate()
            proc.wait(timeout=10)
        raise ValueError(f"{exc}; window classes={classes}") from exc


def check_running_app(desktop, tag, exe, data, proc, start):
    state = Path(os.environ["LOCALAPPDATA"]) / "GameRules"
    directory = state / "control-v2"

    def available():
        if proc.poll() is not None:
            raise ValueError(f"App exited before startup: 0x{proc.returncode:08X}")
        return any(directory.glob("*.json"))

    wait_for(available, 29, "App did not start")
    (meta,) = [read(p) for p in directory.glob("*.json") if read(p)["pid"] == proc.pid]
    request = {
        "v": 2,
        "command": "app.state",
        "requestId": str(uuid.uuid4()),
        "sessionId": meta["sessionId"],
        "args": {},
    }
    reply = subprocess.run(
        [exe.parent / "gamerules.exe", "call", "--stdin"],
        input=(json.dumps(request) + "\n").encode(),
        stdout=subprocess.PIPE,
        creationflags=subprocess.CREATE_NO_WINDOW,
        check=True,
        timeout=10,
    )
    result = json.loads(reply.stdout)
    require(
        result["sessionId"] == meta["sessionId"] and result["result"]["project"],
        "App control failed",
    )
    require(
        any(
            item["key"] == meta["sessionId"]
            and Path(item["folder"]["path"]).samefile(data)
            for item in read(state / "sessions.json")["open"]
        ),
        "Wrong folder",
    )
    find = desktop.win(
        desktop.u, "FindWindowExW", w.HWND, w.HWND, w.HWND, w.LPCWSTR, w.LPCWSTR
    )
    visible = desktop.win(desktop.u, "IsWindowVisible", w.BOOL, w.HWND)
    cls = desktop.win(desktop.u, "GetClassNameW", c.c_int, w.HWND, w.LPWSTR, c.c_int)
    post = desktop.win(
        desktop.u, "PostMessageW", w.BOOL, w.HWND, w.UINT, w.WPARAM, w.LPARAM
    )
    hwnd = None
    while True:
        hwnd = find(None, hwnd, None, None)
        require(hwnd, "No visible application window")
        pid = w.DWORD()
        thread = desktop.pidof(hwnd, c.byref(pid))
        name = c.create_unicode_buffer(128)
        cls(hwnd, name, len(name))
        if pid.value == proc.pid and visible(hwnd) and name.value == "Tauri Window":
            private_desktop(desktop, tag, thread)
            break
    ready = time.monotonic() - start
    require(ready <= 30, "Application readiness timeout")
    closing = time.monotonic()
    require(post(hwnd, 0x10, 0, 0) and proc.wait(timeout=10) == 0, "Close failed")
    wait_for(lambda: active_children(desktop) == 0, 10, "Residual child processes")
    elapsed = time.monotonic() - closing
    require(elapsed <= 10, "Process teardown timeout")
    return {"readyMs": ready * 1000, "closeMs": elapsed * 1000, "remaining": 0}


def install(desktop, tag, manifest, row):
    checks = row["checks"]
    private_desktop(desktop, tag)
    require(active_children(desktop) == 0, "Unexpected driver children")
    checks["privateDesktop"] = True
    folder = Path(os.environ["LOCALAPPDATA"]) / "Z3 Rulebook"
    exe = folder / "rulegraph-preview.exe"
    uninstaller = folder / "uninstall.exe"
    shortcut = (
        Path(os.environ["APPDATA"])
        / "Microsoft/Windows/Start Menu/Programs/Z3 Rulebook.lnk"
    )
    data = BASE / "예제 (A & B)"
    icon = Path(os.environ["USERPROFILE"]) / "Desktop/Z3 Rulebook.lnk"

    def clean():
        return (
            not exe.exists()
            and not icon.exists()
            and not shortcut.exists()
            and not uninstaller.exists()
            and value(REG, "DisplayVersion") is None
            and value(MENU) is None
            and value(MENU + r"\command") is None
        )

    require(clean() and not folder.exists(), "Guest is not clean")
    checks["pristine"] = True
    row["defaultRuntimeLaunch"] = "NOT_RUN"
    registered = runtime()
    info = row["webview"] = {"registered": registered, "override": False}
    target = repair_target(
        RUNTIME_ROOT, registered, manifest.get("verifiedRuntimes", {})
    )
    if target and value(MACHINE_CLIENT, "pv", winreg.HKEY_LOCAL_MACHINE) == registered:
        private_desktop(desktop, tag)
        repair_registration(registered, target)
        info["repairedTo"] = target
    original = {}
    for key in ("previous", "setup"):
        if key not in manifest:
            continue
        spec = manifest[key]
        setup = BASE / (key + ".exe")
        require(sha(setup) == spec["sha256"], "Installer mismatch")
        private_desktop(desktop, tag)
        subprocess.run([setup, "/S"], timeout=90, check=True)
        require(
            value(REG, "DisplayVersion") == spec["version"]
            and (value(REG, "InstallLocation") or "").strip('"') == str(folder),
            "Registration mismatch",
        )
        require(
            all(
                sha(folder / rel) == entry["sha256"]
                for rel, entry in spec["payload"].items()
            ),
            "Installed file mismatch",
        )
        restore = key == "setup" and "previous" in manifest
        if not restore:
            shutil.copytree(folder / "Examples/Z3 발전 효율", data)
            original = {p: sha(p) for p in data.rglob("*.md")}
            require(original, "Missing example")
        require(
            all(sha(p) == expected for p, expected in original.items()),
            "Upgrade data lost",
        )
        row["defaultRuntimeLaunch"] = "FAIL"
        row[key] = app_test(desktop, tag, exe, data, restore)
        row["defaultRuntimeLaunch"] = "PASS"
    checks.update(setup=True, registration=True, files=True)
    if "previous" in manifest:
        checks["upgrade"] = True
    require(shortcut.is_file(), "Start menu shortcut missing")
    checks["shortcut"] = True
    require(
        value(MENU) == "Z3 Rulebook으로 열기"
        and value(MENU + r"\command") == f'"{exe}" --open-folder "%1"',
        "Wrong folder command",
    )
    checks["folderCommand"] = True
    checks["app"] = True
    private_desktop(desktop, tag)
    subprocess.run([uninstaller, "/S"], timeout=60, check=True)
    wait_for(clean, 30, "Uninstall did not remove registered files or menus")
    require(
        not any((folder / rel).exists() for rel in manifest["setup"]["payload"]),
        "Installed files remain",
    )
    checks["uninstall"] = True
    require(
        all(sha(p) == expected for p, expected in original.items()),
        "User files changed",
    )
    checks["preserved"] = True
    row["status"] = "PASS"


def main():
    guard(os.environ.get("USERNAME", ""), Path(__file__).resolve().parent)
    driver = len(sys.argv) == 3
    require(
        Path(sys.executable) == BASE / ("pythonw.exe" if driver else "python.exe")
        and OUT.is_dir(),
        "Missing guest paths",
    )
    from ci import desktop

    manifest = read(BASE / "manifest.json")
    row = {
        "status": "BLOCKED",
        "run": manifest["run"],
        "sha256": manifest["setup"]["sha256"],
        "checks": {},
    }
    dest = BASE / ".harness/win-dev-install/evidence"
    try:
        if driver:
            require(Path(sys.argv[2]) == dest, "Unexpected output path")
            install(desktop, sys.argv[1], manifest, row)
        else:
            dest.parent.mkdir(parents=True)
            state = desktop.run(dest.parent, dest, "sandbox-install")
            if (dest / "checks.json").is_file():
                row = read(dest / "checks.json")
            row["isolation"] = state
    except (
        OSError,
        KeyError,
        ValueError,
        TypeError,
        RuntimeError,
        subprocess.SubprocessError,
    ) as exc:
        row.update(status="FAIL" if driver else "BLOCKED", reason=str(exc)[:240])
    save(dest / "checks.json" if driver else OUT / "result.json", row)


if __name__ == "__main__":
    main()
