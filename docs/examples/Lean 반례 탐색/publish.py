"""이 예제의 Markdown에서 인자를 읽고 Lean의 두 출력 블록을 Rulegraph v1으로 옮긴다."""

import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import uuid
from pathlib import Path

ROOT = Path(__file__).resolve().parent
RESULT = ROOT / ".gamerules" / "verification.json"
TOOL = (
    Path(os.environ.get("LOCALAPPDATA", ""))
    / "Rulegraph/Toolchains/lean-4.22.0-windows/bin/lean.exe"
)
POWER = r"증기터빈 한 쌍마다 ([0-9]+) kW를 더해도 1~([0-9]+)대에서 총출력이 같은 대수의 석유 발전기를 넘지 않는다\."
FORGE = (
    r"광석 ([0-9]+)개로 주괴 ([0-9]+)개를 제작하고 주괴 ([0-9]+)개를 광석 ([0-9]+)개로 분해한다\. "
    r"최대 ([0-9]+)회 안에 주괴를 전부 소진하고 시작보다 많은 광석을 남길 수 없다\."
)


def inputs():
    """이 폴더에서 쓰는 한 줄짜리 필드만 읽는다. 본문은 지문에서 제외한다."""
    docs, hashes = {}, {}
    for path in ROOT.rglob("*.md"):
        lines = path.read_text(encoding="utf-8-sig").split("\n")
        if lines[0] != "---":
            continue
        header = lines[1 : lines.index("---", 1)]
        doc = dict(line.split(": ", 1) for line in header)
        key, name = doc["ID"], doc["이름"]
        if len(doc) != len(header) or key in hashes or name in docs:
            raise ValueError(f"중복된 필드, 이름 또는 ID · {path.name}")
        docs[name] = doc
        hashes[key] = hashlib.sha256("\n".join(header).encode()).hexdigest()

    def node(name, unit):
        doc = docs[name]
        value = re.fullmatch(r'"([0-9]+)' + unit + '"', doc["표시값"])
        if doc["종류"] != "노드" or not value:
            raise ValueError(f"{name} 표시값 또는 종류 확인")
        return value[1]

    def claim(name, pattern, theorem, left, right):
        doc = docs[name]
        links = f"[{docs[left]['ID']}, {docs[right]['ID']}]"
        match = re.fullmatch(pattern, doc["명제"])
        if not match or (
            doc["종류"],
            doc["연결노드"],
            doc["Lean모듈"],
            doc["Lean정리"],
        ) != ("관계명제", links, "Explore", theorem):
            raise ValueError(f"{name}의 원문 또는 Lean 연결 확인")
        return doc["ID"], match.groups()

    if len(docs) != 6 or node("주괴", "개") != "0":
        raise ValueError("이 예제는 노드 4개, 명제 2개와 시작 주괴 0개를 사용합니다.")
    p, params = claim(
        "쌍 보너스와 출력 상한", POWER, "Power.checked", "증기터빈", "석유 발전기"
    )
    f, recipe = claim("제작과 분해의 자원 보존", FORGE, "Forge.checked", "광석", "주괴")
    jobs = {
        p: ["power", node("증기터빈", " kW"), node("석유 발전기", " kW"), *params],
        f: ["forge", node("광석", "개"), *recipe],
    }
    return hashes, jobs, (ROOT / "Explore.lean").read_bytes()


def write_report(obj):
    with tempfile.NamedTemporaryFile(dir=RESULT.parent, delete=False) as handle:
        tmp = Path(handle.name)
        handle.write((json.dumps(obj, ensure_ascii=False, indent=2) + "\n").encode())
    try:
        os.replace(tmp, RESULT)
    finally:
        tmp.unlink(missing_ok=True)


def publish():
    pending = {"v": 1, "runId": str(uuid.uuid4()), "state": "pending"}
    write_report(pending)
    before = inputs()
    sources, jobs, _ = before
    lean = TOOL if TOOL.is_file() else shutil.which("lean")
    if not lean:
        raise RuntimeError("Lean 4.22.0 실행 파일을 찾을 수 없습니다.")
    checks, issues = {}, []
    for key, args in jobs.items():
        # 코드 1은 반례를 찾았을 때도 쓰므로 판정 태그와 종료 코드를 함께 확인한다.
        proc = subprocess.run(
            [lean, "-DwarningAsError=true", "--run", "Explore.lean", *args],
            cwd=ROOT,
            capture_output=True,
            encoding="utf-8",
            timeout=60,
            check=False,
        )
        print("lean --run Explore.lean", *args)
        print(proc.stdout, end="")
        title, _, evidence = proc.stdout.rstrip("\n").partition("\n")
        tag = title.partition(" ")[0]
        if (
            not evidence
            or proc.stderr
            or (tag, proc.returncode) not in {("[통과]", 0), ("[위반]", 1)}
        ):
            raise RuntimeError(proc.stderr or "Lean 실행 오류 또는 출력 누락")
        if tag == "[위반]":
            checks[key] = {"status": "failed", "detail": title}
            issues.append(
                {
                    "kind": "violation",
                    "targets": [key],
                    "related": [],
                    "message": title,
                    "evidence": evidence,
                }
            )
        else:
            checks[key] = {"status": "verified", "detail": proc.stdout.rstrip("\n")}
    if before != inputs() or json.loads(RESULT.read_bytes()) != pending:
        raise RuntimeError("검사 중 원본 또는 실행 회차가 변경되어 결과를 버렸습니다.")
    write_report(
        {
            **pending,
            "state": "complete",
            "sources": sources,
            "checks": checks,
            "issues": issues,
        }
    )
    return int(bool(issues))


if __name__ == "__main__":
    try:
        RESULT.parent.mkdir(exist_ok=True)
        with (RESULT.parent / "publish.lock").open("a+b") as lock:
            if os.name == "nt":
                import msvcrt

                msvcrt.locking(lock.fileno(), msvcrt.LK_NBLCK, 1)
            else:
                import fcntl

                fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
            sys.exit(publish())
    except (
        ValueError,
        KeyError,
        OSError,
        RuntimeError,
        subprocess.TimeoutExpired,
    ) as error:
        print("갱신 중단 ·", error, file=sys.stderr)
        sys.exit(2)
