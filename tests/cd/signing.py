"""Validate the exact draft selected by the local release gate. No secret access."""

import hashlib
import json
import os
import re
import subprocess
import sys
from pathlib import Path

REPO = "mayakori/z3-rulebook"
API = f"repos/{REPO}/releases"


def names(version):
    if not re.fullmatch(r"[0-9]+\.[0-9]+\.[0-9]+(?:-beta\.[0-9]+)?", version):
        raise ValueError("Invalid release version")
    stem = f"Z3-Rulebook-{version}-windows-x64"
    return stem + "-setup.exe", stem + "-portable.zip"


def validate(draft, release_id, target, version, hashes):
    exe, archive = names(version)
    assets = draft["assets"]
    if not (
        str(draft["id"]) == release_id
        and draft["draft"] is True
        and draft["tag_name"] == "v" + version
        and draft["target_commitish"] == target
        and len(assets) == 2
        and set(hashes) == {exe, archive}
        and all(re.fullmatch("[0-9a-f]{64}", h) for h in hashes.values())
        and {a["name"]: a["digest"] for a in assets}
        == {name: "sha256:" + h for name, h in hashes.items()}
    ):
        raise ValueError("Unverified draft or asset hashes")
    return next(a["id"] for a in assets if a["name"] == exe)


def upload_args(release_id, path):
    # Never look up the draft again by a potentially ambiguous tag.
    url = f"https://uploads.github.com/{API}/{int(release_id)}/assets?name={path.name}"
    return (
        "api",
        url,
        "--method",
        "POST",
        "-H",
        "Content-Type: application/octet-stream",
        "--input",
        str(path),
    )


def main(mode):
    release_id = os.environ["DRAFT_ID"]
    version = os.environ["VERSION"]
    exe, archive = names(version)
    target = os.environ["TARGET"]
    if not re.fullmatch("[0-9]+", release_id) or target != os.environ["GITHUB_SHA"]:
        raise ValueError("Workflow revision or draft ID mismatch")
    hashes = {exe: os.environ["SETUP_SHA"], archive: os.environ["ZIP_SHA"]}
    draft = json.loads(subprocess.check_output(["gh", "api", f"{API}/{release_id}"]))
    asset = validate(draft, release_id, target, version, hashes)
    if mode == "fetch":
        with Path(exe).open("xb") as output:
            subprocess.run(
                [
                    "gh",
                    "api",
                    f"{API}/assets/{asset}",
                    "-H",
                    "Accept: application/octet-stream",
                ],
                check=True,
                stdout=output,
            )
    with Path(exe).open("rb") as f:
        if hashlib.file_digest(f, "sha256").hexdigest() != hashes[exe]:
            raise ValueError("Unexpected installer bytes")
    if mode == "attach":
        subprocess.run(
            ["gh", *upload_args(release_id, Path(exe + ".sig"))],
            check=True,
        )


if __name__ == "__main__":
    main(sys.argv[1])
