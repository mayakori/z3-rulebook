"""Build and check local Windows candidates. Optional Authenticode, no publication."""

import hashlib
import json
import math
import os
import re
import shutil
import struct
import subprocess
import tempfile
import tomllib
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile

ROOT = Path(__file__).resolve().parents[2]
HERE = ROOT / "tests/cd"
BUILD = ROOT / ".harness"
CARGO = ROOT / "src-tauri"
GUI = "rulegraph-preview.exe"
CLI = "gamerules.exe"
EXAMPLE = Path("docs/examples/Z3 발전 효율")
BINS = (GUI, CLI)


def authenticode(path, thumbprint, sign=False):
    need(
        re.fullmatch("[0-9A-Fa-f]{40}", thumbprint),
        "Invalid Windows certificate thumbprint",
    )
    script = r"""
$ErrorActionPreference = 'Stop'
$path = $env:D13_WINDOWS_FILE
if ($env:D13_WINDOWS_SIGN -eq '1') {
  $cert = Get-Item -LiteralPath ('Cert:\CurrentUser\My\' + $env:D13_WINDOWS_CERT)
  Set-AuthenticodeSignature -LiteralPath $path -Certificate $cert -HashAlgorithm SHA256 -TimestampServer http://timestamp.digicert.com | Out-Null
}
$signature = Get-AuthenticodeSignature -LiteralPath $path
if ($signature.Status -ne 'Valid' -or $signature.SignerCertificate.Thumbprint -ne $env:D13_WINDOWS_CERT -or !$signature.TimeStamperCertificate) { exit 1 }
"""
    run(
        ["powershell.exe", "-NoProfile", "-NonInteractive", "-Command", script],
        env=dict(
            os.environ,
            D13_WINDOWS_FILE=str(path),
            D13_WINDOWS_CERT=thumbprint,
            D13_WINDOWS_SIGN="1" if sign else "0",
        ),
    )


def need(condition, reason):
    if not condition:
        raise ValueError(reason)


def digest(path):
    with path.open("rb") as f:
        return {
            "size": path.stat().st_size,
            "sha256": hashlib.file_digest(f, "sha256").hexdigest(),
        }


def inventory(root):
    files = {}
    for path in sorted(root.rglob("*")):
        need(not path.is_symlink(), f"unexpected link: {path.name}")
        if path.is_file():
            files[path.relative_to(root).as_posix()] = digest(path)
    return files


def check_files(root, expected):
    actual = inventory(root)
    mismatch = [
        key
        for key in actual.keys() | expected.keys()
        if actual.get(key) != expected.get(key)
    ]
    need(expected and not mismatch, f"file mismatch: {mismatch}")


def unpack_zip(archive, root, expected):
    with ZipFile(archive) as z:
        need(sorted(z.namelist()) == sorted(expected), "unexpected ZIP contents")
        for name in expected:
            need(
                not Path(name).anchor and ".." not in Path(name).parts,
                "unsafe ZIP name",
            )
        z.extractall(root)
    check_files(root, expected)


def local_status(statuses):
    if "FAIL" in statuses:
        return "FAIL"
    return "PASS" if statuses and all(s == "PASS" for s in statuses) else "BLOCKED"


def smoke_status(state, row):
    if row.get("status") == "FAIL" or any(
        state.get(k)
        for k in (
            "exit",
            "activeAfterDriver",
            "testInput",
            "testPidsForeground",
            "aborted",
        )
    ):
        return "FAIL"
    if (
        row.get("status") != "PASS"
        or not state.get("samples")
        or not state.get("desktopAbsent")
        or not state.get("desktopHandleClosed")
        or any(
            state.get(k) != 0
            for k in (
                "exit",
                "remoteDrives",
                "testInput",
                "activeAfterDriver",
                "testPidsForeground",
                "notReadable",
            )
        )
    ):
        return "BLOCKED"
    times = [row.get("readyMs"), row.get("closeMs"), state.get("teardownMs")]
    if not all(type(x) in (int, float) and math.isfinite(x) and x >= 0 for x in times):
        return "BLOCKED"
    return "FAIL" if times[0] > 30000 or sum(times[1:]) > 10000 else "PASS"


def write(path, obj):
    path.write_text(json.dumps(obj, ensure_ascii=False, indent=2) + "\n", "utf-8")


def read(path):
    return json.loads(path.read_text("utf-8"))


def run(args, cwd=ROOT, **kw):
    return subprocess.run(
        args, cwd=cwd, check=True, creationflags=subprocess.CREATE_NO_WINDOW, **kw
    )


def git(*args):
    return run(["git", *args], stdout=subprocess.PIPE).stdout.decode("utf-8").strip()


def check_pe(path):
    with path.open("rb") as f:
        need(f.read(2) == b"MZ", "missing PE header")
        f.seek(60)
        f.seek(struct.unpack("<I", f.read(4))[0])
        need(f.read(6) == b"PE\0\0\x64\x86", "x64 executable required")
        data = f.read().lower()
        need(
            not any(
                lib in data for lib in (b"vcruntime140.dll\0", b"vcruntime140_1.dll\0")
            ),
            "External Visual C++ runtime dependency",
        )


def prepare(project):
    # Tauri can rewrite Cargo.toml and patch the executable. Never point the
    # bundler at the source tree or Cargo's shared artifact cache.
    app = project / "src-tauri"
    app.mkdir(parents=True)
    for name in ("Cargo.toml", "Cargo.lock", "tauri.conf.json", "build.rs"):
        shutil.copy2(CARGO / name, app)
    for name in ("icons", "src"):
        shutil.copytree(CARGO / name, app / name)
    shutil.copytree(ROOT / "src", project / "src")
    payload = app / "payload"
    payload.mkdir()
    shutil.copy2(HERE / "LICENSE", payload)
    shutil.copy2(ROOT / "src/lucide-LICENSE.txt", payload)
    shutil.copy2(HERE / "사용안내.txt", payload)
    example = payload / "Examples" / EXAMPLE.name
    files = git(
        "-c", "core.quotepath=false", "ls-files", "--", EXAMPLE.as_posix()
    ).splitlines()
    need(files, "example is missing")
    for name in files:
        rel = Path(name).relative_to(EXAMPLE)
        need(
            rel.suffix == ".md" or rel.as_posix() == ".gamerules/verification.json",
            "unreviewed example file",
        )
        dest = example / rel
        dest.parent.mkdir(exist_ok=True, parents=True)
        shutil.copy2(ROOT / name, dest)
    return payload


def build(work, out, version, report):
    target = BUILD / "cd-target"
    triple = "x86_64-pc-windows-msvc"
    binaries = target / triple / "release"
    flags = "-Ctarget-feature=+crt-static"
    args = [
        "cargo",
        "build",
        "--locked",
        "--release",
        "--target",
        triple,
        "--bins",
        "--jobs",
        "4",
        "--target-dir",
        str(target),
        "--manifest-path",
        "src-tauri/Cargo.toml",
    ]
    report["build"] = {
        "command": args,
        "target": "windows-x64",
        "signed": False,
        "rustflags": flags,
    }
    for key in (
        "TAURI_CONFIG",
        "RUSTFLAGS",
        "CARGO_ENCODED_RUSTFLAGS",
        "CARGO_BUILD_TARGET",
    ):
        need(not os.environ.get(key), f"unexpected build override: {key}")
    report["tools"] = {
        key: run(key.split(), stdout=subprocess.PIPE).stdout.decode().strip()
        for key in ("cargo -V", "rustc -V", "cargo tauri -V")
    }
    tracked = git("-c", "core.quotepath=false", "ls-files", "src").splitlines()
    need(
        set(inventory(ROOT / "src")) == {s[4:] for s in tracked},
        "unexpected frontend assets",
    )
    for name in tracked:
        if name.endswith((".js", ".html")):
            content = (ROOT / name).read_bytes()
            need(
                not any(
                    x in content
                    for x in (b"mockIPC", b"__RULEGRAPH_TEST", b"@tauri-apps/api/mocks")
                ),
                f"test hook in {name}",
            )
    run(args, env=dict(os.environ, RUSTFLAGS=flags))
    project = work / "project"
    payload = prepare(project)
    release = project / "target/release"
    release.mkdir(parents=True)
    for name in BINS:
        shutil.copy2(binaries / name, release)
        check_pe(release / name)
    config = {
        "productName": "Z3 Rulebook",
        "bundle": {
            "active": True,
            "resources": {"payload/": ""},
            "windows": {
                "nsis": {
                    "installMode": "currentUser",
                    "installerHooks": str(HERE / "hooks.nsh"),
                }
            },
        },
    }
    cert = os.environ.get("Z3_WINDOWS_CERT_SHA1")
    if cert:
        authenticode(release / CLI, cert, sign=True)
        config["bundle"]["windows"].update(
            certificateThumbprint=cert,
            digestAlgorithm="sha256",
            timestampUrl="http://timestamp.digicert.com",
        )
    write(project / "local.json", config)
    env = dict(os.environ, CARGO_TARGET_DIR=str(project / "target"))
    run(
        [
            "cargo",
            "tauri",
            "bundle",
            "--ci",
            *([] if cert else ["--no-sign"]),
            "-b",
            "nsis",
            "-c",
            "local.json",
        ],
        cwd=project,
        env=env,
    )
    (setup,) = (release / "bundle/nsis").glob("*.exe")
    stem = f"Z3-Rulebook-{version}-windows-x64"
    installer = out / f"{stem}-setup.exe"
    archive = out / f"{stem}-portable.zip"
    shutil.copy2(setup, installer)
    for name in BINS:
        shutil.copy2(binaries / name, payload)
        if cert:
            authenticode(payload / name, cert, sign=True)
    nsis = inventory(payload)
    if cert:
        authenticode(installer, cert)
        unpack = work / "signed"
        run(
            ["7z.exe", "x", "-y", "-bd", "-o" + str(unpack), str(installer), *BINS],
            stdout=subprocess.PIPE,
        )
        for name in BINS:
            signed = unpack / name
            authenticode(signed, cert)
            check_pe(signed)
            nsis[name] = digest(signed)
        report["build"].update(signed=True, certificate=cert)
        report["authenticode"] = "PASS"
    else:
        nsis[GUI] = nsis_gui_digest((binaries / GUI).read_bytes())
    (payload / "portable.flag").write_bytes(b"1\n")
    portable = inventory(payload)
    with ZipFile(archive, "x", ZIP_DEFLATED) as z:
        for name in portable:
            z.write(payload / name, name)
    report.update(files=inventory(out), nsis=nsis, portable=portable)
    return installer, archive


def nsis_gui_digest(raw):
    # Tauri patches this exact bundle type in the NSIS payload only.
    marker = b"__TAURI_BUNDLE_TYPE_VAR_UNK"
    need(raw.count(marker) == 1, "unexpected Tauri bundle marker")
    expected = raw.replace(marker, b"__TAURI_BUNDLE_TYPE_VAR_NSS")
    return {"size": len(raw), "sha256": hashlib.sha256(expected).hexdigest()}


def check_installer(install, uninstall):
    key = r"HKCU Software\Classes\Directory\shell\Z3Rulebook"
    command = r"$\"$INSTDIR\rulegraph-preview.exe$\" --open-folder $\"%1$\""
    for directive in (
        "SetShellVarContext current",
        r'CreateShortCut "$SMPROGRAMS\Z3 Rulebook.lnk" $INSTDIR\rulegraph-preview.exe',
        f'WriteRegStr {key} "" "Z3 Rulebook으로 열기"',
        f'WriteRegStr {key}\\command "" "{command}"',
        r"WriteUninstaller $INSTDIR\uninstall.exe",
        r"$TEMP\MicrosoftEdgeWebview2Setup.exe",
    ):
        need(directive in install, f"installer directive missing: {directive}")
    for directive in (
        f"ReadRegStr $0 {key}\\command",
        f'StrCmp $0 "{command}"',
        f"DeleteRegKey {key}",
    ):
        need(directive in uninstall, f"uninstaller directive missing: {directive}")


def unpack_nsis(setup, dest, expected):
    # Read the embedded archive without running the installer or its hooks.
    run(
        ["7z.exe", "x", "-y", "-bd", "-o" + str(dest), str(setup)],
        stdout=subprocess.PIPE,
    )
    extras = {"uninstall.exe", "[NSIS].nsi"}
    actual = inventory(dest)
    payload = {
        k: v
        for k, v in actual.items()
        if not k.startswith("$PLUGINSDIR/") and k not in extras
    }
    need(
        payload == expected,
        f"NSIS payload mismatch: {[k for k in payload.keys() | expected.keys() if payload.get(k) != expected.get(k)]}",
    )
    need("uninstall.exe" in actual, "uninstaller missing")
    script = run(
        ["7z.exe", "x", "-so", str(dest / "uninstall.exe"), "[NSIS].nsi"],
        stdout=subprocess.PIPE,
    ).stdout
    check_installer((dest / "[NSIS].nsi").read_text("utf-8"), script.decode("utf-8"))


def smoke(work, dest, folder, portable, restore=False):
    from tests.ci import desktop

    write(
        work / "run.json",
        {"folder": str(folder), "portable": portable, "restore": restore},
    )
    try:
        state = desktop.run(work, dest, "cd")
    except OSError as e:
        return {"status": "BLOCKED", "reason": str(e)}
    row = read(dest / "smoke.json") if (dest / "smoke.json").exists() else {}
    status = smoke_status(state, row)
    if status == "PASS":
        events = [
            json.loads(line)
            for line in (dest / "events.jsonl").read_text("utf-8").splitlines()
        ]
        need(
            all(e["desktop"] == state["id"] != e["inputDesktop"] for e in events),
            "desktop mismatch",
        )
        if (
            not {"automation", "Tauri", "WebView2 child", "close"}
            <= {e["role"] for e in events}
            or state["changedInput"]
            or state["before"] != state["after"]
        ):
            status = "BLOCKED"
    return {**row, "status": status, "teardownMs": state.get("teardownMs")}


def exercise(work, result, report):
    out = result / "files"
    setup, archive = build(work, out, report["version"], report)
    installed = work / "installed"
    portable = work / "portable"
    unpack_nsis(setup, installed, report["nsis"])
    report["installerScripts"] = "PASS"
    unpack_zip(archive, portable, report["portable"])
    report["payload"] = "PASS"
    for dep in ("koffi", "playwright-core"):
        modules = Path("tests/frontend/node_modules") / dep
        shutil.copytree(ROOT / modules, work / "A" / modules)
    shutil.copytree(portable / "Examples" / EXAMPLE.name, work / "예제 (A & B)")
    rows = report["smoke"] = {}
    rows["nsis-payload"] = smoke(work, result / "nsis-payload", installed, False)
    rows["portable"] = smoke(work, result / "portable", portable, True)
    if rows["portable"]["status"] == "PASS":
        moved = work / "이동한 앱 (A & B)"
        portable.rename(moved)
        rows["moved"] = smoke(work, result / "moved", moved, True, True)
    else:
        rows["moved"] = {"status": "BLOCKED"}
    check_files(out, report["files"])
    report["identity"] = "PASS"
    return local_status([r["status"] for r in rows.values()])


def main():
    need(os.name == "nt" and Path.cwd() == ROOT, "run at project root on Windows")
    parent = BUILD / "cd"
    parent.mkdir(parents=True, exist_ok=True)
    result = Path(tempfile.mkdtemp(dir=parent, prefix="local-"))
    print(result, flush=True)
    (result / "files").mkdir()
    report = {
        "status": "BLOCKED",
        "release": "BLOCKED",
        "publishable": False,
        "scope": "local-only",
        "ci": "NOT_RUN",
        "installation": "BLOCKED",
        "installationReason": "Actual install, upgrade, Explorer and removal require a disposable Windows host.",
    }
    try:
        report["commit"] = git("rev-parse", "HEAD")
        need(not git("status", "--porcelain"), "commit changes on a work branch first")
        version = tomllib.loads((CARGO / "Cargo.toml").read_text("utf-8"))["package"][
            "version"
        ]
        need(read(CARGO / "tauri.conf.json")["version"] == version, "version mismatch")
        report["version"] = version
        report["toolsRequired"] = ["cargo tauri", "7z.exe", "node.exe"]
        for tool in ("7z.exe", "node.exe", "cargo.exe"):
            if not shutil.which(tool):
                raise FileNotFoundError(tool)
        cases = tomllib.loads((ROOT / "tests/ci/cases.toml").read_text("utf-8"))
        report["releaseHolds"] = [
            c["release_hold"] for c in cases["behavior"] if c.get("release_hold")
        ]
        with (result / "harness.json").open("wb") as log:
            run(["uv", "run", "--locked", "harness", "verify"], stdout=log)
        need(read(result / "harness.json")["status"] == "PASS", "harness incomplete")
        with tempfile.TemporaryDirectory(dir=BUILD, prefix="win-dev-cd-") as work:
            status = exercise(Path(work), result, report)
        need(
            git("rev-parse", "HEAD") == report["commit"]
            and not git("status", "--porcelain"),
            "source changed while building",
        )
        report["status"] = status
    except FileNotFoundError as e:
        report["error"] = str(e)
    except (OSError, ValueError, subprocess.CalledProcessError) as e:
        report.update(status="FAIL", error=str(e))
    finally:
        write(result / "evidence.json", report)
        print(report["status"], report.get("error", ""), result / "evidence.json")
    return {"PASS": 0, "FAIL": 1, "BLOCKED": 2}[report["status"]]


if __name__ == "__main__":
    raise SystemExit(main())
