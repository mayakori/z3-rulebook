"""Rebuild the locked Z3 Rulebook wheel from the unchanged upstream wheel."""

import base64
import hashlib
from pathlib import Path
from zipfile import ZipFile, ZipInfo

HERE = Path(__file__).resolve().parent
SOURCE = HERE.parents[1] / "Tools/Packages/codex_harness-0.11.0-py3-none-any.whl"
VERSION = "0.11.0+parallel.1"
TARGET = HERE / SOURCE.name.replace("0.11.0", VERSION)
OLD = """        for name in dict.fromkeys(required + cfg["verification"]["optional"]):
            checks.append(run_check(root, cfg, name, name in required))"""
NEW = """        from concurrent.futures import ThreadPoolExecutor

        names = dict.fromkeys(required + cfg["verification"]["optional"])
        with ThreadPoolExecutor(max_workers=4) as pool:
            jobs = [pool.submit(run_check, root, cfg, name, name in required) for name in names]
            checks = [job.result() for job in jobs]"""


def build(target):
    if hashlib.sha256(SOURCE.read_bytes()).hexdigest() != (
        "c780ee4c5e6f17609456c9675eafbad6566aac8f5002658e7d20ed1016e13d83"
    ):
        raise ValueError("Review upstream changes before rebuilding")
    records = []
    with ZipFile(SOURCE) as src, ZipFile(target, "w") as dst:
        for path in sorted(src.namelist()):
            if path.endswith(".dist-info/RECORD"):
                continue
            data = src.read(path)
            if path == "codex_harness/verify.py":
                if data.count(OLD.encode()) != 1:
                    raise ValueError("Unexpected check loop")
                data = data.replace(OLD.encode(), NEW.encode())
            if path.endswith(".dist-info/METADATA"):
                data = data.replace(b"Version: 0.11.0", f"Version: {VERSION}".encode())
            name = path.replace("0.11.0.dist-info", VERSION + ".dist-info")
            info = ZipInfo(name)
            info.create_system = 3
            dst.writestr(info, data)
            digest = base64.urlsafe_b64encode(hashlib.sha256(data).digest()).rstrip(
                b"="
            )
            records.append(f"{name},sha256={digest.decode()},{len(data)}\n")
        info = ZipInfo(f"codex_harness-{VERSION}.dist-info/RECORD")
        info.create_system = 3
        dst.writestr(info, "".join(records) + info.filename + ",,\n")


if __name__ == "__main__":
    build(TARGET)
