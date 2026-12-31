"""Carry reviewed implementation regressions into task contracts and CI evidence."""

import argparse
import json
import os
import re
import subprocess
import tempfile
import tomllib
from contextlib import contextmanager, nullcontext
from pathlib import Path

from codex_harness import config, contracts

from . import policy

TOPICS = {"delay", "loss", "replay"}
PREFIX = "[D11/"
REGISTRY = policy.HERE / "lessons.toml"
DOCS = policy.ROOT / "docs"


def load():
    return tomllib.loads(REGISTRY.read_text("utf-8"))


def automated(catalog):
    return {
        row["case"]: row
        for row in policy.expand(catalog)
        if row["runner"] in policy.AUTOMATED
    }


def validate_lessons(records, cases):
    seen = set()
    latest = {}
    origins = set()
    rules = set()
    for item in records:
        if not isinstance(item, dict) or not all(
            isinstance(v, str) for v in item.values()
        ):
            raise ValueError("Expected text fields for a lesson")
        key, topic, origin = item["case"], item["topic"], item["origin"]
        if key not in cases or key in seen or not policy.reference(cases[key]):
            raise ValueError(f"{key}: missing or duplicate regression test")
        if topic not in TOPICS or item.get("previous") != latest.get(topic):
            raise ValueError(f"{key}: check topic and previous ({latest.get(topic)})")
        if not re.fullmatch(r"[A-Z0-9_.-]+\.[A-Z0-9_-]+@[0-9a-f]{7,40}", origin):
            raise ValueError(f"{key}: expected CASE@commit")
        rule = item["rule"].strip()
        if not rule or not item["missed"].strip() or rule in rules or origin in origins:
            raise ValueError(f"{key}: missing or duplicate implementation finding")
        seen.add(key)
        origins.add(origin)
        rules.add(rule)
        latest[topic] = key
    if latest.keys() != TOPICS:
        raise ValueError("Incomplete regression topics")


def selected(records, task):
    if not isinstance(task, dict) or task.keys() - {"topics", "through"}:
        raise ValueError("Use topics and through here, covers on the CI case")
    topics = task["topics"]
    if (
        not isinstance(topics, list)
        or not topics
        or any(not isinstance(topic, str) or topic not in TOPICS for topic in topics)
        or len(set(topics)) != len(topics)
    ):
        raise ValueError(f"Invalid topics: {topics}")
    # Completed tasks retain the cases known at their last reviewed revision.
    if "through" in task:
        stop = [item["case"] for item in records].index(task["through"])
        records = records[: stop + 1]
    items = [item for item in records if item["topic"] in topics]
    if {item["topic"] for item in items} != set(topics):
        raise ValueError("No lesson available for a selected topic")
    return items


def bindings(cases, tasks):
    by_task = {name: {} for name in tasks}
    for test, row in cases.items():
        if "covers" not in row:
            continue
        link = row["covers"]
        if not isinstance(link, dict) or set(link) != {"task", "lesson"}:
            raise ValueError(f"{test}: invalid covers")
        name, key = link["task"], link["lesson"]
        if not isinstance(name, str) or name not in tasks or name == "D11":
            raise ValueError(f"{test}: invalid task in covers")
        if not isinstance(key, str) or key in by_task[name]:
            raise ValueError(f"{test}: invalid or duplicate lesson {key}")
        by_task[name][key] = test
    return by_task


def plan_task(task, items, cases, contract, tests):
    keys = [item["case"] for item in items]
    # D11 tracks every original reproduction. A feature must bind its own test.
    baseline = contract["task_id"] == "D11"
    if baseline:
        tests = {key: key for key in keys}
    extra = tests.keys() - set(keys)
    if extra:
        raise ValueError(f"Unexpected lesson bindings: {sorted(extra)}")
    criteria = [c for c in contract["acceptance_criteria"] if not c.startswith(PREFIX)]
    for item in items:
        key = item["case"]
        test = tests.get(key)
        if test and not baseline:
            row = cases[test]
            if not config.matches(row["source"], contract["scope"]["allowed_paths"]):
                raise ValueError(f"{test}: test outside task scope")
            if not policy.reference(row):
                raise ValueError(f"{test}: missing task test")
        criteria.append(
            f"[D11/{item['topic']}/{key}] {item['rule']} "
            f"(근거 {item['origin']} · 작업 검사 {test or '등록 필요'})"
        )
    return {
        "topics": task["topics"],
        "stale": criteria != contract["acceptance_criteria"],
        "missing": [key for key in keys if key not in tests],
        "tests": tests,
    }, dict(contract, acceptance_criteria=criteria)


@contextmanager
def write_lock(registry):
    # Hold the OS lock from the first read until the last atomic replacement.
    folder = policy.ROOT / ".harness" if registry == REGISTRY else registry.parent
    folder.mkdir(exist_ok=True)
    with (folder / "lessons.lock").open("a+b") as stream:
        if os.name == "nt":
            import msvcrt

            stream.seek(0)
            msvcrt.locking(stream.fileno(), msvcrt.LK_NBLCK, 1)
        else:
            import fcntl

            fcntl.flock(stream, fcntl.LOCK_EX | fcntl.LOCK_NB)
        yield


def replace_file(path, before, content):
    if config.linked(path):
        raise ValueError(f"Linked path: {path.name}")
    with tempfile.TemporaryDirectory(dir=path.parent) as directory:
        tmp = Path(directory) / path.name
        tmp.write_bytes(content)
        if path.read_bytes() != before:
            raise ValueError(f"{path.name} changed during sync")
        tmp.replace(path)


def task_files(directory, tasks):
    found = {}
    for path in directory.glob("*-task.json"):
        before = config.safe(directory, path.name).read_bytes()
        contract = json.loads(before)
        name = contract["task_id"]
        if name in tasks:
            if name in found:
                raise ValueError(f"{name}: duplicate task ID")
            found[name] = (path, before, contract)
        elif any(c.startswith(PREFIX) for c in contract["acceptance_criteria"]):
            raise ValueError(f"{name}: missing task registration")
    return found


def prepare(ledger, directory=DOCS, *, write=False, task_id=None):
    """Preflight all bindings and contracts before publishing any changes."""
    cases = automated(policy.catalog())
    records = ledger["lesson"]
    validate_lessons(records, cases)
    tasks = ledger["task"]
    targets = bindings(cases, tasks)
    files = task_files(directory, tasks)
    if task_id is not None:
        tasks = {task_id: tasks[task_id]}
    cfg = config.load(policy.ROOT)
    plans = {}
    changes = []
    for name, task in tasks.items():
        if not re.fullmatch(r"[a-zA-Z0-9_-]{1,60}", name):
            raise ValueError(f"Invalid task ID: {name}")
        if name not in files:
            raise ValueError(f"{name}: missing docs/*-task.json contract")
        path, before, contract = files[name]
        contracts.create(policy.ROOT, cfg, "", contract)
        items = selected(records, task)
        plan, updated = plan_task(task, items, cases, contract, targets[name])
        contracts.create(policy.ROOT, cfg, "", updated)
        plans[name] = plan
        if write and plan["stale"]:
            changes.append((name, path, before, updated))
    for name, path, before, updated in changes:
        content = json.dumps(updated, ensure_ascii=False, indent=2) + "\n"
        replace_file(path, before, content.encode("utf-8"))
        plans[name]["stale"] = False
    return plans


def issues(plans):
    pending = []
    for name, plan in plans.items():
        if plan["stale"]:
            pending.append(
                f"{name}: uv run --locked python -m tests.ci.lessons sync {name}"
            )
        for key in plan["missing"]:
            pending.append(
                f'{name}: add covers={{task="{name}", lesson="{key}"}} in tests/ci/cases.toml'
            )
    return pending


def results(plans, evidence):
    """Use the current run's reconciled cases, including every failed attempt."""
    rows = {row["case"]: row for row in evidence}
    reports = {}
    for name, plan in plans.items():
        investigate = []
        blocked = list(plan["missing"])
        for key, test in plan["tests"].items():
            row = rows.get(test, {})
            status = policy.verdict(
                [
                    row.get("status"),
                    policy.evaluate(row.get("observed", []), row.get("repeats", 1)),
                ]
            )
            if status == "FAIL":
                investigate.append(key)
            elif status != "PASS":
                blocked.append(key)
        reports[name] = {
            "status": policy.verdict(
                [
                    "BLOCKED" if blocked or plan["stale"] else "PASS",
                    "FAIL" if investigate else "PASS",
                ]
            ),
            "tests": plan["tests"],
            "investigate": investigate,
            "blocked": blocked,
        }
    return reports


def lesson_text(item):
    lines = [f"{k} = {json.dumps(v, ensure_ascii=False)}" for k, v in item.items()]
    return "\n[[lesson]]\n" + "\n".join(lines) + "\n"


def record(ledger, args):
    """Accept a new, reproducible boundary once, even when submission is retried."""
    if not re.fullmatch(r"[0-9a-f]{7,40}", args.commit):
        raise ValueError("Expected a local test commit")
    source = subprocess.run(
        ["git", "--no-lazy-fetch", "show", f"{args.commit}:tests/ci/cases.toml"],
        cwd=policy.ROOT,
        capture_output=True,
        check=False,
    )
    if source.returncode:
        raise ValueError(f"Missing test catalog at {args.commit}")
    previous = automated(tomllib.loads(source.stdout.decode("utf-8")))
    current = automated(policy.catalog())
    case = args.case
    if (
        case not in previous
        or case not in current
        or any(
            previous[case][k] != current[case][k]
            for k in ("runner", "source", "test", "input", "expected")
        )
    ):
        raise ValueError(f"{case}: no matching case at {args.commit}")
    item = {
        "topic": args.topic,
        "case": case,
        "origin": f"{case}@{args.commit}",
        "missed": args.missed.strip(),
        "rule": args.rule.strip(),
    }
    for old in ledger["lesson"]:
        if old["case"] == case:
            if all(old[k] == v for k, v in item.items()):
                return ""
            raise ValueError(f"{case}: register a distinct reproduction")
        if old["topic"] == args.topic:
            item["previous"] = old["case"]
    return lesson_text(item)


def registration(ledger, args):
    if not re.fullmatch(r"[a-zA-Z0-9_-]{1,60}", args.task):
        raise ValueError("Invalid task ID")
    current = ledger.get("task", {}).get(args.task)
    if current:
        if current["topics"] != args.topics:
            raise ValueError(f"{args.task}: review existing topics before editing")
        return ""
    return f"\n[task.{args.task}]\ntopics = {json.dumps(args.topics)}\n"


def execute(args, registry, directory):
    before = registry.read_bytes()
    ledger = tomllib.loads(before.decode("utf-8"))
    extra = ""
    if args.action == "plan":
        extra = registration(ledger, args)
    if args.action == "record":
        extra = record(ledger, args)
    task_id = getattr(args, "task", None)
    if extra:
        content = before + extra.encode("utf-8")
        ledger = tomllib.loads(content.decode("utf-8"))
        prepare(ledger, directory, task_id=task_id)
        # Publish the source first. An interrupted contract update is repairable with sync.
        replace_file(registry, before, content)
    return prepare(ledger, directory, write=args.action != "check", task_id=task_id)


def main(argv=None, *, registry=REGISTRY, directory=DOCS):
    parser = argparse.ArgumentParser(description=__doc__)
    actions = parser.add_subparsers(dest="action", required=True)
    for action in ("check", "sync"):
        actions.add_parser(action).add_argument("task", nargs="?")
    plan = actions.add_parser(
        "plan", help="register a task and update its acceptance criteria"
    )
    plan.add_argument("task")
    plan.add_argument("topics", nargs="+", choices=sorted(TOPICS))
    finding = actions.add_parser(
        "record", help="append a confirmed reproduction and sync open tasks"
    )
    finding.add_argument("topic", choices=sorted(TOPICS))
    finding.add_argument("case")
    finding.add_argument("commit")
    finding.add_argument("--missed", required=True)
    finding.add_argument("--rule", required=True)
    args = parser.parse_args(argv)
    try:
        with nullcontext() if args.action == "check" else write_lock(registry):
            plans = execute(args, registry, directory)
        pending = issues(plans)
    except (ValueError, KeyError, OSError) as error:
        parser.error(str(error))
    print(
        json.dumps({"tasks": plans, "pending": pending}, ensure_ascii=False, indent=2)
    )
    return 2 if pending else 0


if __name__ == "__main__":
    raise SystemExit(main())
