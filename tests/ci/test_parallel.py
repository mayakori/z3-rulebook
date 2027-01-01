from threading import Barrier

from codex_harness import config, contracts, verify

from . import build_harness, run
from . import policy as p


def test_required_checks_overlap(monkeypatch, tmp_path):
    cfg = config.load(p.ROOT)
    cfg["verification"]["artifacts"] = []
    task = contracts.create(p.ROOT, cfg, "verify")
    barrier = Barrier(4, timeout=3)

    def probe(root, cfg, name, required):
        barrier.wait()
        status = "FAIL" if name == "lint" else "PASS"
        return {"name": name, "required": required, "status": status}

    monkeypatch.setattr(verify, "run_check", probe)
    report = verify.check(tmp_path, cfg, task)
    assert [c["name"] for c in report["checks"]] == list(p.REQUIRED)
    assert p.harness_verdict(report) == "FAIL"


def test_runner_overlap_and_repeats(monkeypatch, tmp_path):
    cases = [
        {"runner": r, "source": "file", "test": r, "case": r, "repeats": 2}
        for r in p.AUTOMATED
    ]
    keys = {c["runner"]: p.test_key(c) for c in cases}
    barrier = Barrier(4, timeout=3)
    attempts = {r: [] for r in keys}

    def probe(runner, tmp, commands, index):
        if index == 1:
            barrier.wait()
        attempts[runner].append(index)
        if index == 1 and runner == "node":
            raise OSError()
        failed = index == 1 and runner == "pytest"
        return int(failed), [(keys[runner], "FAIL" if failed else "PASS", 1, {})]

    monkeypatch.setattr(run, "confirm", probe)
    results, issues = run.collect(cases, tmp_path, {})
    assert all(a == [1, 2] for a in attempts.values())
    assert [(i["runner"], i["status"]) for i in issues] == [
        ("pytest", "FAIL"),
        ("node", "BLOCKED"),
    ]
    assert p.evaluate(results["pytest", keys["pytest"]], 2) == "FAIL"
    assert p.evaluate(results["node", keys["node"]], 2) == "BLOCKED"
    assert p.evaluate(results["rust", keys["rust"]], 2) == "PASS"


def test_main_job_is_serial():
    xml = (p.HERE / "jenkins.ps1").read_text("utf-8")
    assert xml.count("<concurrentBuild>") == 1
    assert "<concurrentBuild>false</concurrentBuild>" in xml


def test_locked_wheel_matches_source(tmp_path):
    rebuilt = tmp_path / build_harness.TARGET.name
    build_harness.build(rebuilt)
    assert rebuilt.read_bytes() == build_harness.TARGET.read_bytes()
