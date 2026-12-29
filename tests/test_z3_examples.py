"""Exercise the external writer in copies only. Validate evidence, not just exit codes."""

import json
import shutil
import uuid
from pathlib import Path

import pytest
import z3

from docs.examples import verify_z3 as writer

SAMPLES = Path(__file__).resolve().parents[1] / "docs" / "examples"


def sample(tmp_path, name):
    return shutil.copytree(SAMPLES / name, tmp_path / name)


def original_plant(tmp_path):
    """The interactive example may already contain the revised per-unit cap."""
    root = sample(tmp_path, "발전 설비 예시")
    baseline = Path(__file__).parent / "fixtures/power-cap"
    shutil.copyfile(baseline / "original.md", root / "명제/출력 상한.md")
    shutil.copyfile(baseline / "verification.json", root / ".gamerules/verification.json")
    return root


def current(root):
    return json.loads((root / ".gamerules/verification.json").read_bytes())


def edit(root, path, old, new):
    file = root / path
    text = file.read_text("utf-8")
    assert old in text
    file.write_text(text.replace(old, new), encoding="utf-8")


def validate(root, code):
    p = writer.publish(root)
    assert writer.outcome(p) == code
    assert p == current(root)
    assert p["v"] == 2 and p["state"] == "complete"
    assert p["engine"]["version"] == z3.get_version_string()
    assert uuid.UUID(p["runId"]).version == 4
    assert writer.read(root)[1] == p["sources"]
    return p


def test_power_uses_doc_values_preserves_v1_and_does_not_need_lean(tmp_path):
    root = original_plant(tmp_path)
    prior = (root / ".gamerules/verification.v1.json").read_bytes()
    (root / ".gamerules/verification.json").write_bytes(prior)
    p = validate(root, 1)
    assert (root / ".gamerules/verification.v1.json").read_bytes() == prior
    assert p["sources"] == json.loads(prior)["sources"]
    assert len(p["checks"]) == 9 and len(p["issues"]) == 1
    assert p["issues"][0]["targets"] == ["c"] and p["issues"][0]["related"] == ["b"]
    assert p["queries"]["all/consistency"]["result"] == "sat"
    model = p["queries"]["all/counterexample/c"]["model"]
    n = int(model["count"]["value"])
    assert n > 0 and int(model["steam"]["value"]) == 130 * n
    assert int(model["oil"]["value"]) == 120 * n
    assert model["upgraded"]["value"] == "True"
    edit(root, "요소/증기터빈.md", "130 kW", "120 kW")
    edit(root, "요소/출력 강화.md", "30%", "20%")
    edit(root, "명제/강화 효과.md", "30%", "20%")
    edit(root, "명제/출력 상한.md", "Lean모듈: Power\nLean정리: Power.outputCap\n", "")
    fixed = validate(root, 0)
    assert fixed["queries"]["all/counterexample/c"]["result"] == "unsat"
    assert fixed["engine"]["modelRef"] != p["engine"]["modelRef"]
    assert not fixed["issues"]


def test_minimum_witness_path_and_new_inputs(tmp_path):
    root = sample(tmp_path, "Lean 반례 탐색")
    (root / "Explore.lean").unlink()
    r = validate(root, 1)
    assert len(r["issues"]) == 2
    for i in r["issues"]:
        key = i["targets"][0]
        q = r["queries"][i["queryId"]]
        assert q["result"] == "sat"
        assert r["queries"][f"prefix-{key}/counterexample/{key}"]["result"] == "unsat"
        m = q["model"]
        if "pairs" in m:
            assert [int(m[v]["value"]) for v in ("count", "pairs", "steam", "oil")] == [
                6,
                15,
                750,
                720,
            ]
        else:
            assert [m[f"action_{k}"]["value"] for k in range(6)] == [
                "시작",
                "제작",
                "제작",
                "분해",
                "제작",
                "분해",
            ]
            assert [int(m[f"ore_{k}"]["value"]) for k in range(6)] == [6, 3, 0, 5, 2, 7]
            assert m["bars_5"]["value"] == "0"
    edit(root, "명제/쌍 보너스와 출력 상한.md", "10 kW", "8 kW")
    edit(root, "명제/제작과 분해의 자원 보존.md", "광석 5개", "광석 4개")
    assert not validate(root, 0)["issues"]
    edit(root, "명제/쌍 보너스와 출력 상한.md", "1~6대", "1~7대")
    r = validate(root, 1)
    assert len(r["issues"]) == 1
    assert r["queries"][r["issues"][0]["queryId"]]["model"]["count"]["value"] == "7"


def test_empty_crafting_domain_does_not_block_power_witness(tmp_path):
    root = sample(tmp_path, "Lean 반례 탐색")
    edit(root, "요소/광석.md", "6개", "2개")
    p = validate(root, 1)
    assert p["queries"]["forge/domain"]["result"] == "unsat"
    assert p["queries"]["forge/consistency"]["result"] == "blocked"
    assert len(p["issues"]) == 1
    q = p["queries"][p["issues"][0]["queryId"]]
    assert q["scope"] == "power" and q["model"]["count"]["value"] == "6"


def test_three_claim_core_is_actually_incompatible(tmp_path):
    root = sample(tmp_path, "Z3 발전 효율")
    p = validate(root, 1)
    ids = {"eff-t", "eff-g", "goal"}
    assert len(p["issues"]) == 1 and set(p["issues"][0]["targets"]) == ids
    q = p["queries"][p["issues"][0]["queryId"]]
    assert q["result"] == "unsat" and {t["claimId"] for t in q["core"]} == ids
    case = writer.prepare(root)[2]["all"]
    for omitted in ids:
        s = writer.solver(
            case.domain
            + [
                formula
                for key, (_, formula) in case.constraints.items()
                if key != omitted
            ]
        )
        assert s.check() == z3.sat
    edit(root, "명제/최소 발전량.md", "75 kJ", "72 kJ")
    edit(root, "요소/전기 에너지.md", "75 kJ", "72 kJ")
    assert validate(root, 0)["queries"]["all/consistency"]["result"] == "sat"


def test_unknown_is_not_a_violation(tmp_path, monkeypatch):
    root = sample(tmp_path, "발전 설비 예시")
    solve = writer.solver

    def limited(expressions):
        s = solve(expressions)
        s.set(rlimit=1)
        return s

    monkeypatch.setattr(writer, "solver", limited)
    p = validate(root, 2)
    assert not p["issues"]
    assert p["queries"]["all/domain"]["result"] == "unknown"
    assert p["queries"]["all/domain"]["reason"]
    assert p["queries"]["all/consistency"]["result"] == "blocked"
    assert all("model" not in q and "core" not in q for q in p["queries"].values())


@pytest.mark.parametrize("change", ["source", "new_run"])
def test_discard_if_superseded(tmp_path, monkeypatch, change):
    root = sample(tmp_path, "발전 설비 예시")
    run = writer.verify
    new_id = str(uuid.uuid4())

    def interrupted(inputs, run_id):
        assert current(root) == {"v": 2, "runId": run_id, "state": "pending"}
        p = run(inputs, run_id)
        if change == "source":
            edit(root, "요소/증기.md", "12 kg/s", "11 kg/s")
        else:
            writer.replace(
                root / ".gamerules/verification.json",
                {"state": "pending", "v": 2, "runId": new_id},
            )
        return p

    monkeypatch.setattr(writer, "verify", interrupted)
    with pytest.raises(ValueError):
        writer.publish(root)
    assert current(root)["state"] == "pending"
    if change == "new_run":
        assert current(root)["runId"] == new_id


def test_f14_exported_headers_recheck_the_edited_cap(tmp_path):
    root = original_plant(tmp_path)
    assert current(root)["sources"] == writer.read(root)[1]
    edit(root, "명제/출력 상한.md", "출력 ≤", "대당 +5 kW 이내")
    edit(
        root,
        "명제/출력 상한.md",
        "석유 발전기의 총출력을 넘을 수 없다.",
        "석유 발전기의 총출력보다 대당 최대 5 kW까지 높을 수 있다.",
    )
    docs, sources = writer.read(root)
    report = writer.verify(writer.prepare_export(docs, sources), str(uuid.uuid4()))
    assert writer.outcome(report) == 1
    issue, = report["issues"]
    assert issue["targets"] == ["c"]
    assert "5 kW 초과" in issue["message"]
    assert "125 kW" in issue["evidence"]
    assert report["queries"]["all/counterexample/c"]["result"] == "sat"
    assert report["sources"] == sources
    assert current(root)["sources"]["c"] != sources["c"]
    with pytest.raises(ValueError):
        writer.prepare_export(docs, dict(list(sources.items())[1:]))


def test_f14_external_stdin_has_no_source_folder_dependency(tmp_path):
    import subprocess
    import sys

    docs, sources = writer.read(SAMPLES / "발전 설비 예시")
    run = str(uuid.uuid4())
    request = {"headers": docs, "sources": sources, "runId": run}
    cmd = [sys.executable, str(SAMPLES / "verify_z3.py"), "--stdin"]
    result = subprocess.run(
        cmd, check=False, input=json.dumps(request).encode(), cwd=tmp_path, capture_output=True
    )
    assert result.returncode == 1, result.stderr
    payload = json.loads(result.stdout)
    assert payload["runId"] == run
    assert payload["issues"][0]["targets"] == ["c"]
    assert payload["queries"]["all/counterexample/c"]["result"] == "sat"
    assert not list(tmp_path.iterdir())
