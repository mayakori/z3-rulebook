"""D13: run the verified NSIS candidate in a disposable Windows Sandbox."""

import argparse
import json
import math
import os
import re
import shutil
import subprocess
import sys
import tempfile
import time
import uuid
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from xml.etree import ElementTree as ET
from zipfile import ZipFile

from .local import BUILD, HERE, digest, need, read, write

REQUIRED = (
    "pristine",
    "privateDesktop",
    "setup",
    "files",
    "registration",
    "shortcut",
    "folderCommand",
    "app",
    "uninstall",
    "preserved",
)


def config(src, out):
    root = ET.Element("Configuration")
    for tag in (
        "Networking",
        "ClipboardRedirection",
        "AudioInput",
        "VideoInput",
        "PrinterRedirection",
        "vGPU",
    ):
        ET.SubElement(root, tag).text = "Disable"
    ET.SubElement(root, "MemoryInMB").text = "4096"
    mapped = ET.SubElement(root, "MappedFolders")
    for path, name, mode in ((src, "D13In", "true"), (out, "D13Out", "false")):
        item = ET.SubElement(mapped, "MappedFolder")
        ET.SubElement(item, "HostFolder").text = str(path)
        ET.SubElement(item, "SandboxFolder").text = "C:\\" + name
        ET.SubElement(item, "ReadOnly").text = mode
    command = ET.SubElement(ET.SubElement(root, "LogonCommand"), "Command")
    command.text = (
        r"powershell.exe -NoProfile -NonInteractive -WindowStyle Hidden -Command "
        r'"Copy-Item -LiteralPath C:\D13In -Destination C:\D13 -Recurse -ErrorAction Stop; '
        r'& C:\D13\python.exe -I -S -B C:\D13\guest.py"'
    )
    return ET.tostring(root, encoding="unicode")


def version(text):
    match = re.fullmatch(r"(\d+)\.(\d+)\.(\d+)(?:-beta\.(\d+))?", text)
    need(match, "Expected x.y.z or x.y.z-beta.n")
    major, minor, patch, beta = match.groups()
    return int(major), int(minor), int(patch), beta is None, int(beta or 0)


def candidate(name):
    need(re.fullmatch(r"local-[a-z0-9_-]+", name), "Expected local-<run ID>")
    base = (BUILD / "cd").resolve()
    root = (base / name).resolve(strict=True)
    need(root.parent == base, "Candidate outside CD folder")
    data = read(root / "evidence.json")
    version(data["version"])
    need(
        data.get("scope") == "local-only" and data.get("installerScripts") == "PASS",
        "Missing local installer script evidence",
    )
    need(
        data["status"] == data["identity"] == data["payload"] == "PASS",
        "Local verification required",
    )
    filename = f"Z3-Rulebook-{data['version']}-windows-x64-setup.exe"
    setup = (root / "files" / filename).resolve(strict=True)
    need(
        setup.parent == root / "files" and setup.name == filename,
        "Unexpected setup path",
    )
    need(digest(setup) == data["files"][filename], "Changed installer")
    return setup, {
        "version": data["version"],
        "sha256": data["files"][filename]["sha256"],
        "payload": data["nsis"],
        "commit": data["commit"],
    }


def verified_runtimes():
    # Windows Sandbox can inherit newer host binaries with an older registry.
    # Only hashes cross the boundary. Never execute or copy host runtime files.
    from .guest import RUNTIME_FILES, RUNTIME_ROOT

    script = r"""
$ErrorActionPreference = 'Stop'
$env:PSModulePath = "$PSHOME\Modules"
foreach ($file in ($env:D13_RUNTIME_FILES | ConvertFrom-Json)) {
    $sig = Get-AuthenticodeSignature -LiteralPath $file
    if ($sig.Status -ne 'Valid' -or $sig.SignerCertificate.Subject -notmatch '^CN=Microsoft Corporation,') { exit 1 }
    if ((Get-Item -LiteralPath $file).VersionInfo.FileVersion -ne $env:D13_RUNTIME_VERSION) { exit 1 }
}
"""
    result = {}
    for folder in RUNTIME_ROOT.glob("*"):
        if not re.fullmatch(r"[0-9]+(?:\.[0-9]+){3}", folder.name):
            continue
        paths = [folder / rel for rel in RUNTIME_FILES]
        if not all(file.is_file() and file.resolve() == file for file in paths):
            continue
        try:
            hashes = {rel: digest(folder / rel)["sha256"] for rel in RUNTIME_FILES}
            subprocess.run(
                ["powershell.exe", "-NoProfile", "-NonInteractive", "-Command", script],
                env=dict(
                    os.environ,
                    D13_RUNTIME_FILES=json.dumps(list(map(str, paths))),
                    D13_RUNTIME_VERSION=folder.name,
                ),
                capture_output=True,
                check=True,
                timeout=45,
                creationflags=subprocess.CREATE_NO_WINDOW,
            )
            if all(digest(folder / rel)["sha256"] == h for rel, h in hashes.items()):
                result[folder.name] = hashes
        except (OSError, subprocess.SubprocessError):
            continue
    return result


def stage(src, run_id, current, previous):
    # Ship a private interpreter and standard library. No user packages, home,
    # checkout, build logs or credentials are mounted in the guest.
    runtime = Path(sys.base_prefix)
    dll = f"python{sys.version_info.major}{sys.version_info.minor}"
    for name in (
        "python.exe",
        "pythonw.exe",
        "python3.dll",
        dll + ".dll",
        "vcruntime140.dll",
        "vcruntime140_1.dll",
        "LICENSE.txt",
    ):
        shutil.copyfile(runtime / name, src / name)
    for file in (runtime / "DLLs").iterdir():
        if file.suffix.lower() in (".dll", ".pyd"):
            shutil.copyfile(file, src / file.name)
    with ZipFile(src / (dll + ".zip"), "w") as lib:
        for path in (runtime / "Lib").rglob("*.py"):
            rel = path.relative_to(runtime / "Lib")
            if rel.parts[0] not in ("site-packages", "test", "ensurepip", "idlelib"):
                lib.write(path, rel.as_posix())
    (src / (dll + "._pth")).write_text(dll + ".zip\n.\n", "ascii")
    (src / "ci").mkdir()
    for name in ("__init__.py", "desktop.py", "policy.py", "windows_cases.py"):
        shutil.copyfile(HERE.parent / "ci" / name, src / "ci" / name)
    shutil.copyfile(HERE / "guest.py", src / "guest.py")
    manifest = {"run": run_id, "verifiedRuntimes": verified_runtimes()}
    for key, pair in (("setup", current), ("previous", previous)):
        if pair:
            path, record = pair
            dest = src / (key + ".exe")
            shutil.copyfile(path, dest)
            need(
                digest(dest)["sha256"] == record["sha256"],
                "Installer changed while staging",
            )
            manifest[key] = record
    write(src / "manifest.json", manifest)


def connect(root, run_id):
    from tests.ci import desktop

    # The CLI starts the VM without a logged-in user. Launch the installed
    # Microsoft client directly on our private desktop, never via shell activation.
    location = (
        subprocess.run(
            [
                "powershell.exe",
                "-NoProfile",
                "-NonInteractive",
                "-Command",
                (
                    "[Console]::OutputEncoding=[Text.Encoding]::UTF8; "
                    "(Get-AppxPackage MicrosoftWindows.WindowsSandbox).InstallLocation"
                ),
            ],
            check=True,
            capture_output=True,
            creationflags=subprocess.CREATE_NO_WINDOW,
            timeout=30,
        )
        .stdout.decode("utf-8-sig")
        .strip()
    )
    if not Path(location).is_absolute():
        raise FileNotFoundError("Sandbox Store package missing")
    client = Path(location) / "WindowsSandboxRemoteSession.exe"
    return desktop.run(root, root / "host", "sandbox-client", (client, run_id))


def session(wsb, src, out, run_id, cli=subprocess.run):
    def invoke(*args):
        cli(
            [wsb, *args],
            check=True,
            timeout=120,
            capture_output=True,
            creationflags=subprocess.CREATE_NO_WINDOW,
        )

    row = client = None
    pool = ThreadPoolExecutor(max_workers=1)
    try:
        invoke("start", "--id", run_id, "--config", config(src, out))
        client = pool.submit(connect, src.parent, run_id)
        # Allow two installations and two app checks for an upgrade, plus removal.
        deadline = time.monotonic() + 450
        while time.monotonic() < deadline:
            path = out / "result.json"
            if path.exists():
                need(
                    path.resolve() == path and path.stat().st_size < 65536,
                    "Invalid result file",
                )
                result = read(path)
                need(isinstance(result, dict), "Expected JSON object")
                row = result
                row.pop("hostIsolation", None)
                return row
            if client.done():
                client.result()
                raise OSError("Sandbox connection ended before guest reported")
            time.sleep(1)
        raise TimeoutError("No guest result within 280 seconds")
    finally:
        try:
            invoke("stop", "--id", run_id)
        except (OSError, subprocess.SubprocessError) as exc:
            if isinstance(row, dict):
                row["stopError"] = type(exc).__name__
            else:
                print(f"Check wsb stop --id {run_id}: {type(exc).__name__}")
        finally:
            pool.shutdown()
            if client is not None and row is not None:
                row["hostIsolation"] = client.result()


def verdict(row, run_id, sha, upgrade):
    if row.get("run") != run_id or row.get("sha256") != sha:
        return "BLOCKED"
    states = [row.get(k, {}) for k in ("hostIsolation", "isolation")]
    if row.get("status") == "FAIL" or any(
        state.get(k)
        for state in states
        for k in ("activeAfterDriver", "testInput", "testPidsForeground", "aborted")
    ):
        return "FAIL"
    if row.get("status") != "PASS" or "stopError" in row:
        return "BLOCKED"
    for key in ("previous", "setup") if upgrade else ("setup",):
        metrics = row.get(key, {})
        for field, limit in (("readyMs", 30000), ("closeMs", 10000), ("remaining", 0)):
            val = metrics.get(field)
            if type(val) not in (int, float) or not math.isfinite(val) or val < 0:
                return "BLOCKED"
            if val > limit:
                return "FAIL"
    if not all(
        row.get("checks", {}).get(key) is True
        for key in (*REQUIRED, *(("upgrade",) if upgrade else ()))
    ):
        return "BLOCKED"
    if any(
        isinstance(st.get("teardownMs"), (int, float)) and st["teardownMs"] > 10000
        for st in states
    ):
        return "FAIL"
    if row.get("defaultRuntimeLaunch") != "PASS":
        return "BLOCKED"
    return "PASS" if all(isolated(state) for state in states) else "BLOCKED"


def isolated(state):
    if not (
        re.fullmatch(r"RGTest-[a-f0-9]{12}", state.get("id", ""))
        and state.get("before")
        and state["before"] == state.get("after") != state["id"]
        and state.get("desktopAbsent")
        and state.get("desktopHandleClosed")
        and state.get("samples", 0) > 0
        and all(
            state.get(k) == 0
            for k in (
                "exit",
                "testInput",
                "notReadable",
                "changedInput",
                "activeAfterDriver",
                "testPidsForeground",
            )
        )
    ):
        return False
    ms = state.get("teardownMs")
    return type(ms) in (float, int) and math.isfinite(ms) and 0 <= ms <= 10000


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("candidate")
    parser.add_argument("--previous")
    args = parser.parse_args()
    run_id = str(uuid.uuid4())
    root = BUILD / "cd" / ("sandbox-" + run_id)
    root.mkdir(parents=True)
    report = {
        "status": "BLOCKED",
        "run": run_id,
        "candidate": args.candidate,
        "previous": args.previous,
        "publishable": False,
        "release": "BLOCKED",
    }
    try:
        current = candidate(args.candidate)
        previous = candidate(args.previous) if args.previous else None
        if previous:
            need(
                version(previous[1]["version"]) < version(current[1]["version"]),
                "Use an older version",
            )
        report.update(sha256=current[1]["sha256"], commit=current[1]["commit"])
        wsb = shutil.which("wsb.exe")
        if not wsb:
            raise FileNotFoundError(
                "Windows Sandbox CLI wsb.exe unavailable. Check restart and installation."
            )
        with tempfile.TemporaryDirectory(dir=BUILD, prefix="win-dev-wsb-") as temp:
            src, out = Path(temp) / "in", Path(temp) / "out"
            src.mkdir()
            out.mkdir()
            stage(src, run_id, current, previous)
            row = session(wsb, src, out, run_id)
            report["guest"] = row
            need(digest(current[0])["sha256"] == report["sha256"], "Installer changed")
            status = verdict(row, run_id, report["sha256"], bool(previous))
        report["status"] = status
    except subprocess.CalledProcessError as exc:
        report["reason"] = f"wsb {exc.cmd[1]} returned {exc.returncode}"
    except (OSError, subprocess.TimeoutExpired) as exc:
        report["reason"] = str(exc)
    except (KeyError, ValueError, TypeError, AttributeError) as exc:
        report.update(status="FAIL", reason=str(exc))
    finally:
        write(root / "evidence.json", report)
        print(report["status"], report.get("reason", ""), root / "evidence.json")
    return {"PASS": 0, "FAIL": 1, "BLOCKED": 2}[report["status"]]


if __name__ == "__main__":
    raise SystemExit(main())
