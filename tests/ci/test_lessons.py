"""Exercise the real task schema and CI selectors without modifying project files."""

import json
import subprocess
import tomllib
from copy import deepcopy

import pytest

from . import lessons, policy


def initial_ledger():
    data = lessons.load()
    data["lesson"] = lessons.selected(
        data["lesson"],
        {"topics": sorted(lessons.TOPICS), "through": "F14_CONTROL.REPLAY_DELETE"},
    )
    data["task"] = {"D11": {"topics": ["delay", "loss", "replay"]}}
    return data


def new_task(tmp_path, ledger, topics, task_id="NEXT"):
    contract = json.loads((policy.ROOT / "docs/D11-task.json").read_bytes())
    contract["task_id"] = task_id
    contract["acceptance_criteria"] = ["기존 수용 조건을 지킨다."]
    path = tmp_path / f"{task_id}-task.json"
    path.write_text(json.dumps(contract), encoding="utf-8")
    ledger["task"] = {task_id: {"topics": topics}}
    return path


@pytest.fixture
def catalog(monkeypatch):
    data = policy.catalog()
    rows = {}
    for group in data["behavior"]:
        for case in group["cases"]:
            case.pop("covers", None)
            rows[group["id"] + "." + case["key"]] = case
    monkeypatch.setattr(policy, "catalog", lambda: data)
    return rows


def test_registered_contracts_are_current():
    ledger = lessons.load()
    origins = {item["origin"] for item in ledger["lesson"]}
    assert {
        "F08_MAIN.UNPIN@d39f0f6",
        "F14_CONTROL.REFRESH@7c4e9a0",
        "F14_CONTROL.TARGET@7c4e9a0",
        "F18_MAIN.ACK@49d0e55",
        "F18_STORE.REPLAY@49d0e55",
    } <= origins
    plans = lessons.prepare(ledger)
    assert plans["D11"]["topics"] == ["delay", "loss", "replay"]
    issues = lessons.issues(plans)
    assert not issues, issues


def test_sync_selects_risks_and_preserves_the_harness_contract(tmp_path, catalog):
    ledger = initial_ledger()
    path = new_task(tmp_path, ledger, ["loss"])
    original = json.loads(path.read_bytes())
    plan = lessons.prepare(ledger, tmp_path)["NEXT"]
    assert plan["stale"] and json.loads(path.read_bytes()) == original
    lessons.prepare(ledger, tmp_path, write=True)
    first = path.read_bytes()
    contract = json.loads(first)
    criteria = contract.pop("acceptance_criteria")
    assert criteria[0] == original.pop("acceptance_criteria")[0]
    assert contract == original
    assert "F14_CONTROL.REFRESH" in str(criteria) and "F18_MAIN.ACK" in str(criteria)
    assert "F08_MAIN.UNPIN" not in str(criteria) and "F18_STORE.REPLAY" not in str(
        criteria
    )
    assert not lessons.prepare(ledger, tmp_path, write=True)["NEXT"]["stale"]
    assert path.read_bytes() == first


def test_recurrence_requires_a_new_criterion_and_executable_case(tmp_path, catalog):
    ledger = initial_ledger()
    path = new_task(tmp_path, ledger, ["loss"])
    for key in ["F14_CONTROL.REFRESH", "F03_VIEW.LOST_ACK"]:
        catalog[key]["covers"] = {"task": "NEXT", "lesson": key}
    assert not lessons.issues(lessons.prepare(ledger, tmp_path, write=True))
    previous = json.loads(path.read_bytes())["acceptance_criteria"]
    ledger["lesson"].append(
        {
            "case": "F03_VIEW.RETRY",
            "topic": "loss",
            "origin": "F03_VIEW.RETRY@abc1234",
            "previous": "F03_VIEW.LOST_ACK",
            "missed": "후속 쓰기도 실패할 수 있다.",
            "rule": "후속 쓰기 실패를 끼워 넣고 마지막 화면만 복원한다.",
        }
    )
    issues = lessons.issues(lessons.prepare(ledger, tmp_path))
    assert any("sync" in s for s in issues)
    assert any("F03_VIEW.RETRY" in s for s in issues)
    catalog["F03_VIEW.RETRY"]["covers"] = {
        "task": "NEXT",
        "lesson": "F03_VIEW.LOST_ACK",
    }
    with pytest.raises(ValueError, match="F03_VIEW.LOST_ACK"):
        lessons.prepare(ledger, tmp_path, write=True)
    catalog["F03_VIEW.RETRY"]["covers"]["lesson"] = "F03_VIEW.RETRY"
    assert not lessons.issues(lessons.prepare(ledger, tmp_path, write=True))
    updated = json.loads(path.read_bytes())["acceptance_criteria"]
    assert all(line in updated for line in previous)
    assert len(updated) == len(previous) + 1
    assert "후속 쓰기 실패" in updated[-1] and "F03_VIEW.RETRY" in updated[-1]


def test_unrelated_and_completed_contracts_do_not_drift(tmp_path, catalog):
    ledger = initial_ledger()
    path = new_task(tmp_path, ledger, ["loss"])
    task = ledger["task"]["NEXT"]
    task["through"] = "F14_CONTROL.REFRESH"
    catalog["F14_CONTROL.REFRESH"]["covers"] = {
        "task": "NEXT",
        "lesson": "F14_CONTROL.REFRESH",
    }
    lessons.prepare(ledger, tmp_path, write=True)
    saved = path.read_bytes()
    assert b"F18_MAIN.ACK" not in saved
    ledger["lesson"][0]["rule"] += " 변경된 지연 기준."
    assert not lessons.issues(lessons.prepare(ledger, tmp_path))
    assert path.read_bytes() == saved


def test_invalid_records_and_contracts_fail_before_writing(tmp_path, catalog):
    ledger = initial_ledger()
    path = new_task(tmp_path, ledger, ["loss"])
    before = path.read_bytes()
    for field, value in [
        ("previous", "NO.CASE"),
        ("case", "NO.CASE"),
        ("topic", "typo"),
        ("origin", "invalid"),
        ("missed", " "),
        ("rule", ""),
        ("rule", 1),
        ("missed", []),
    ]:
        invalid = deepcopy(ledger)
        invalid["lesson"][0][field] = value
        with pytest.raises(ValueError):
            lessons.prepare(invalid, tmp_path, write=True)
    duplicate = deepcopy(ledger)
    duplicate["lesson"].append(duplicate["lesson"][-1])
    with pytest.raises(ValueError):
        lessons.prepare(duplicate, tmp_path, write=True)
    assert path.read_bytes() == before
    weak = json.loads(before)
    weak["required_checks"].remove("rust")
    path.write_text(json.dumps(weak), encoding="utf-8")
    with pytest.raises(ValueError, match="mandatory"):
        lessons.prepare(ledger, tmp_path, write=True)
    assert json.loads(path.read_bytes()) == weak


def test_results_distinguish_recurrence_from_missing_evidence(tmp_path, catalog):
    ledger = initial_ledger()
    new_task(tmp_path, ledger, sorted(lessons.TOPICS), "D11")
    plans = lessons.prepare(ledger, tmp_path, write=True)
    rows = [
        {"case": "F08_MAIN.UNPIN", "status": "PASS", "observed": [{"status": "PASS"}]},
        {
            "case": "F14_CONTROL.REFRESH",
            "status": "FAIL",
            "observed": [{"status": "FAIL", "detail": "private"}, {"status": "PASS"}],
        },
        {"case": "F14_CONTROL.TARGET", "status": "BLOCKED", "observed": []},
        {"case": "F03_VIEW.LOST_ACK", "status": "PASS", "observed": []},
    ]
    report = lessons.results(plans, rows)["D11"]
    assert report["investigate"] == ["F14_CONTROL.REFRESH"]
    assert set(report["blocked"]) == {
        "F14_CONTROL.TARGET",
        "F03_VIEW.LOST_ACK",
        "F14_CONTROL.REPLAY_DELETE",
    }
    assert report["status"] == "FAIL" and "private" not in str(report)


def test_plan_and_record_commands_update_only_the_applicable_task(tmp_path, catalog):
    # Replay the initial two losses independently of future additions to the registry.
    registry = tmp_path / "lessons.toml"
    seeds = initial_ledger()["lesson"]
    registry.write_text(
        "".join(lessons.lesson_text(item) for item in seeds), encoding="utf-8"
    )
    path = new_task(tmp_path, {}, ["loss"])
    other = new_task(tmp_path, {}, ["delay"], "OTHER")

    def run(*args):
        return lessons.main(args, registry=registry, directory=tmp_path)

    assert run("plan", "NEXT", "loss") == 2
    assert run("plan", "OTHER", "delay") == 2
    assert "등록 필요" in path.read_text("utf-8")
    before = other.read_bytes()
    head = subprocess.check_output(
        ["git", "rev-parse", "HEAD"], cwd=policy.ROOT, text=True
    ).strip()
    record = (
        "record",
        "loss",
        "F03_VIEW.RETRY",
        head,
        "--missed",
        "두 번째 쓰기의 실패",
        "--rule",
        '마지막 변경 "B"만 재시도한다.',
    )
    assert run(*record) == 2
    current = registry.read_bytes()
    findings = tomllib.loads(current.decode())["lesson"]
    assert findings[-1]["previous"] == "F03_VIEW.LOST_ACK"
    assert findings[-1]["origin"] == f"F03_VIEW.RETRY@{head}"
    assert "F03_VIEW.RETRY" in path.read_text("utf-8")
    assert run(*record) == 2
    assert registry.read_bytes() == current and other.read_bytes() == before
    with pytest.raises(SystemExit):
        run("record", "loss", "NO.CASE", head, "--missed", "X", "--rule", "Y")
    assert registry.read_bytes() == current


def test_contract_cannot_be_detached_or_bound_to_a_missing_test(tmp_path, catalog):
    ledger = initial_ledger()
    path = new_task(tmp_path, ledger, ["delay"])
    lessons.prepare(ledger, tmp_path, write=True)
    before = path.read_bytes()
    task = ledger["task"].pop("NEXT")
    with pytest.raises(ValueError, match="NEXT"):
        lessons.prepare(ledger, tmp_path)
    ledger["task"]["NEXT"] = task
    task["tests"] = {"F08_MAIN.UNPIN": "SOLVER.POWER"}
    with pytest.raises(ValueError, match="covers"):
        lessons.prepare(ledger, tmp_path, write=True)
    del task["tests"]
    catalog["F03_VIEW.RETRY"]["covers"] = {"task": "NEXT", "lesson": "F08_MAIN.UNPIN"}
    catalog["F03_VIEW.RETRY"]["test"] = "NO.CASE"
    with pytest.raises(ValueError, match="F03_VIEW.RETRY"):
        lessons.prepare(ledger, tmp_path, write=True)
    assert path.read_bytes() == before


def test_binding_requires_in_scope_test_and_unique_contract_id(tmp_path, catalog):
    ledger = initial_ledger()
    path = new_task(tmp_path, ledger, ["delay"])
    other_name = path.rename(tmp_path / "F07-task.json")
    main = json.loads(other_name.read_bytes())
    main["objective"] = "Explain the [D11/ marker."
    other_name.write_text(json.dumps(main), encoding="utf-8")
    assert lessons.prepare(ledger, tmp_path)["NEXT"]["missing"] == ["F08_MAIN.UNPIN"]
    path.write_bytes(other_name.read_bytes())
    with pytest.raises(ValueError, match="NEXT"):
        lessons.prepare(ledger, tmp_path)
    path.unlink()
    catalog["F08_MAIN.UNPIN"]["covers"] = {"task": "NEXT", "lesson": "F08_MAIN.UNPIN"}
    with pytest.raises(ValueError, match="scope"):
        lessons.prepare(ledger, tmp_path)


def test_competing_writer_cannot_erase_a_registration(tmp_path, catalog):
    registry = tmp_path / "lessons.toml"
    registry.write_text(
        "".join(lessons.lesson_text(item) for item in initial_ledger()["lesson"]),
        encoding="utf-8",
    )
    before = registry.read_bytes()
    path = new_task(tmp_path, {}, ["loss"])
    original = path.read_bytes()
    with lessons.write_lock(registry), pytest.raises(SystemExit):
        lessons.main(["plan", "NEXT", "loss"], registry=registry, directory=tmp_path)
    assert path.read_bytes() == original and registry.read_bytes() == before
    assert (
        lessons.main(["plan", "NEXT", "loss"], registry=registry, directory=tmp_path)
        == 2
    )
    assert registry.read_bytes() != before
