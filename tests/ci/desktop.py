"""Run a Rulegraph UI check on a separate, never activated Win32 desktop."""

import ctypes as c
import json
import pathlib
import re
import shutil
import subprocess
import time
import uuid
from ctypes import wintypes as w

from .windows_cases import suite_timeout

P, H, D, S = c.c_void_p, w.HANDLE, w.DWORD, w.LPWSTR
k = c.WinDLL("kernel32", use_last_error=True)
u = c.WinDLL("user32", use_last_error=True)


def win(lib, name, ret, *args):
    fn = getattr(lib, name)
    fn.restype = ret
    fn.argtypes = args
    return fn


def check(v):
    if not v:
        raise c.WinError(c.get_last_error())
    return v


class Startup(c.Structure):
    _fields_ = [
        ("cb", D),
        ("reserved", S),
        ("lpDesktop", S),
        ("title", S),
        ("dims", D * 7),
        ("dwFlags", D),
        ("show", w.WORD),
        ("cbReserved", w.WORD),
        ("reserved2", P),
        ("std", H * 3),
    ]


class Process(c.Structure):
    _fields_ = [("process", H), ("thread", H), ("pid", D), ("tid", D)]


class Limits(c.Structure):
    _fields_ = [
        ("time", c.c_int64 * 2),
        ("flags", D),
        ("working_set", c.c_size_t * 2),
        ("active", D),
        ("affinity", c.c_size_t),
        ("priority", D),
        ("sched", D),
        ("io", c.c_uint64 * 6),
        ("memory", c.c_size_t * 4),
    ]


create = win(u, "CreateDesktopW", H, S, S, P, D, D, P)
opendesktop = win(u, "OpenDesktopW", H, S, D, w.BOOL, D)
inputdesktop = win(u, "OpenInputDesktop", H, D, w.BOOL, D)
station = win(u, "GetProcessWindowStation", H)
info = win(u, "GetUserObjectInformationW", w.BOOL, H, c.c_int, P, D, P)
close = win(u, "CloseDesktop", w.BOOL, H)
fg = win(u, "GetForegroundWindow", H)
pidof = win(u, "GetWindowThreadProcessId", D, H, P)
seq = win(u, "GetClipboardSequenceNumber", D)
create_isolated = win(
    c.WinDLL("advapi32", use_last_error=True),
    "CreateProcessWithLogonW",
    w.BOOL,
    S,
    S,
    S,
    D,
    S,
    S,
    D,
    P,
    S,
    P,
    P,
)
environment = win(k, "GetEnvironmentStringsW", P)
free_environment = win(k, "FreeEnvironmentStringsW", w.BOOL, P)
closeh = win(k, "CloseHandle", w.BOOL, H)
wait = win(k, "WaitForSingleObject", D, H, D)
exitcode = win(k, "GetExitCodeProcess", w.BOOL, H, P)
resume = win(k, "ResumeThread", D, H)
job = win(k, "CreateJobObjectW", H, P, P)
limit = win(k, "SetInformationJobObject", w.BOOL, H, c.c_int, P, D)
assign = win(k, "AssignProcessToJobObject", w.BOOL, H, H)
terminate = win(k, "TerminateProcess", w.BOOL, H, c.c_uint)


def name(handle):
    buf = c.create_unicode_buffer(256)
    check(info(handle, 2, buf, c.sizeof(buf), None))
    return buf.value


def inputname():
    handle = inputdesktop(0, False, 1)
    if not handle:
        return None
    try:
        return name(handle)
    finally:
        close(handle)


def exists(desk):
    obj = opendesktop(desk, 0, False, 1)
    if obj:
        close(obj)
        return True
    if c.get_last_error() != 2:
        return None
    return False


HERE = pathlib.Path(__file__).resolve().parent


def start_driver(node, command, root, si, child):
    # The desktop isolates windows, but mapped drives belong to a logon session.
    # Use the same local token with a new network logon for the entire test tree.
    # The generated desktop label is disposable. No account or password is needed.
    station_name, _, tag = (si.lpDesktop or "").partition("\\")
    if station_name.lower() != "winsta0" or not re.fullmatch(
        r"RGTest-[a-f0-9]{12}", tag
    ):
        raise ValueError("private desktop required")
    logon_netcredentials_only = 2
    # CREATE_NO_WINDOW | CREATE_UNICODE_ENVIRONMENT | CREATE_SUSPENDED
    flags = 0x08000404
    block = check(environment())
    try:
        check(
            create_isolated(
                tag,
                ".",
                "",
                logon_netcredentials_only,
                node,
                command,
                flags,
                block,
                str(root),
                c.byref(si),
                c.byref(child),
            )
        )
    finally:
        free_environment(block)


def run(root, dest, case, executable=None):
    if case not in {
        "sandbox-client",
        "sandbox-install",
        "cd",
        "shared",
        "rebuild",
        "kill",
        "preview",
        "installed",
        "open",
        "detail",
        "f05",
        "f07",
        "q14",
        "f08",
        "f16",
        "q15",
        "f18",
        "f13",
        "f15",
        "f09b",
        "f14",
        "dpi",
        "report",
        "heap",
    }:
        raise ValueError("unknown native suite")
    if not root.name.startswith("win-dev-") or root.parent.name != ".harness":
        raise ValueError("disposable worktrees required")
    tag = "RGTest-" + uuid.uuid4().hex[:12]
    desktop = name(check(station()))
    if (
        desktop.lower() != "winsta0"
        or c.sizeof(Startup) != 104
        or c.sizeof(Limits) != 144
    ):
        raise OSError("64-bit interactive Windows station unavailable")
    dest.mkdir()
    state = {
        "id": tag,
        "test": case,
        "station": desktop,
        "before": inputname(),
        "samples": 0,
        "testInput": 0,
        "notReadable": 0,
        "changedInput": 0,
        "foregroundChanges": 0,
        "clipboardChanges": 0,
        "clipboardReadable": bool(seq()),
        "start": time.time(),
        # The outer watchdog covers guest startup, upgrade, uninstall and stop.
        # Each individual launch and resource teardown retains its own deadline.
        "watchdogSeconds": {"sandbox-client": 590, "sandbox-install": 390}.get(
            case, suite_timeout(case)
        ),
    }
    if not state["before"] or exists(tag) is not False:
        raise OSError("Cannot establish input desktop")
    child = Process()
    si = Startup()
    si.cb = c.sizeof(si)
    si.lpDesktop = desktop + "\\" + tag
    h = check(create(tag, None, None, 0, 0xC7, None))
    active = set()
    owner = None
    teardown = None
    try:
        if name(h) != tag or inputname() == tag:
            raise OSError("Cannot isolate desktop")
        if case == "sandbox-client":
            client, run_id = executable
            if (
                client.name != "WindowsSandboxRemoteSession.exe"
                or str(uuid.UUID(run_id)) != run_id
            ):
                raise ValueError("Sandbox client and run ID required")
            node = str(client)
            args = [node, "--id", run_id]
        elif case == "sandbox-install":
            import sys

            # Only the staged D13 guest runtime can launch the installer driver.
            node = sys.executable
            if pathlib.Path(node) != pathlib.Path(r"C:\D13\python.exe"):
                raise OSError("D13 guest interpreter required")
            # pythonw does not keep a console host in the measured job.
            node = r"C:\D13\pythonw.exe"
            args = [node, "-I", "-S", "-B", r"C:\D13\guest.py", tag, str(dest)]
        elif case == "preview":
            node = check(shutil.which("pwsh.exe"))
            args = [
                node,
                "-NoProfile",
                "-NonInteractive",
                "-File",
                str(HERE.parent / "desktop-windows.ps1"),
                "-Interactive",
                "-Executable",
                str(executable),
                "-IsolatedDesktop",
                tag,
                "-Profile",
                str(root / "profile"),
            ]
        else:
            node = check(shutil.which("node.exe"))
            args = [node, str(HERE / "native" / "entry.cjs"), case, tag, str(dest)]
        command = c.create_unicode_buffer(subprocess.list2cmdline(args))
        owner = check(job(None, None))
        bounds = Limits()
        bounds.flags = 0x2000
        check(limit(owner, 9, c.byref(bounds), c.sizeof(bounds)))
        start_driver(node, command, root, si, child)
        if not assign(owner, child.process):
            terminate(child.process, 3)
            raise c.WinError(c.get_last_error())
        state["driverPid"] = child.pid
        previous = fg()
        clip = seq()
        deadline = time.monotonic() + state["watchdogSeconds"]
        if resume(child.thread) == 0xFFFFFFFF:
            raise c.WinError(c.get_last_error())
        while True:
            at = inputname()
            wnd = fg()
            pid = D()
            if wnd:
                pidof(wnd, c.byref(pid))
                active.add(pid.value)
            state["samples"] += 1
            state["notReadable"] += int(at is None)
            state["testInput"] += int(at == tag)
            state["changedInput"] += int(at != state["before"])
            state["foregroundChanges"] += int(wnd != previous)
            previous = wnd
            pos = seq()
            state["clipboardChanges"] += int(pos != clip)
            clip = pos
            if state["testInput"] or time.monotonic() > deadline:
                state["aborted"] = True
                break
            if wait(child.process, 25) == 0:
                break
        code = D()
        check(exitcode(child.process, c.byref(code)))
        state["exit"] = code.value
        teardown = time.monotonic()
        # Observe resources before releasing the safety job. No process-name cleanup.
        jobinfo = (D * 12)()
        query = win(k, "QueryInformationJobObject", w.BOOL, H, c.c_int, P, D, P)
        while True:
            check(query(owner, 1, c.byref(jobinfo), c.sizeof(jobinfo), None))
            if (
                state.get("aborted")
                or not jobinfo[10]
                or time.monotonic() - teardown >= 10
            ):
                break
            time.sleep(0.05)
        state["launched"] = jobinfo[9]
        state["activeAfterDriver"] = jobinfo[10]
    finally:
        if child.thread:
            closeh(child.thread)
        if child.process:
            closeh(child.process)
        if owner:
            closeh(owner)
        state["desktopHandleClosed"] = bool(close(h))
        # Process and desktop teardown share the same 10-second budget.
        teardown = teardown or time.monotonic()
        while time.monotonic() - teardown < 10:
            if exists(tag) is False:
                break
            time.sleep(0.025)
        state["desktopAbsent"] = exists(tag) is False
        state["teardownMs"] = round((time.monotonic() - teardown) * 1000, 3)
        state["after"] = inputname()
        state["finish"] = time.time()
        owned = {child.pid}
        if (dest / "events.jsonl").exists():
            events = [
                json.loads(line)
                for line in (dest / "events.jsonl").read_text("utf-8").splitlines()
            ]
            for event in events:
                if event.get("role") == "automation" and event.get("pid") == child.pid:
                    state["remoteDrives"] = event.get("remoteDrives")
                if event.get("pid"):
                    owned.add(event["pid"])
                owned.update(event.get("pids", []))
        state["knownTestPids"] = len(owned)
        state["testPidsForeground"] = len(owned & active)
        (dest / "isolation.json").write_text(json.dumps(state, indent=2), "utf-8")
    return state
