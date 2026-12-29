"""Read the bundled rules as data, run Z3 externally, publish Rulegraph v2."""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import stat
import sys
import tempfile
import uuid
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path

import yaml
import z3 as z

TIMEOUT_MS = 5000
SKIP = {".git", ".lake", ".obsidian", ".gamerules", "node_modules"}
BASE_KW = 100  # 0% row of the original turbine design. Body text is not executable.


class Header(yaml.BaseLoader):
    def construct_mapping(self, node, deep=False):
        parsed = super().construct_mapping(node, deep=deep)
        if len(parsed) != len(node.value):
            raise ValueError("중복된 YAML 필드")
        return parsed


def regular(path):
    if path.is_symlink() or (
        path.exists()
        and getattr(path.lstat(), "st_file_attributes", 0)
        & stat.FILE_ATTRIBUTE_REPARSE_POINT
    ):
        raise ValueError(f"연결 경로는 사용할 수 없습니다. {path.name}")
    return path


def read(root):
    docs, sources, seen = {}, {}, set()
    for here, dirs, files in os.walk(root, onerror=raise_io):
        dirs[:] = sorted(d for d in dirs if d not in SKIP)
        for name in dirs:
            regular(Path(here) / name)
        for name in sorted(files):
            if not name.lower().endswith(".md"):
                continue
            path = regular(Path(here) / name)
            if path.stat().st_size > 4 * 1024 * 1024:
                raise ValueError(f"문서가 너무 큽니다. {name}")
            lines = path.read_text("utf-8-sig").split("\n")
            if lines[0] != "---":
                continue
            raw = "\n".join(lines[1 : lines.index("---", 1)])
            doc = yaml.load(raw, Loader=Header)
            if not isinstance(doc, dict) or not doc.get("종류"):
                continue
            key = doc.get("ID")
            if not isinstance(key, str) or not key.strip() or key in seen:
                raise ValueError(f"ID 누락 또는 중복 · {name}")
            seen.add(key)
            if doc["종류"] in ("세부문서", "추가세부문서", "세부설명"):
                continue
            if doc["종류"] not in ("노드", "정의명제", "관계명제") or not doc.get(
                "이름"
            ):
                raise ValueError(f"지원하지 않는 문서 · {name}")
            docs[key] = doc
            sources[key] = hashlib.sha256(raw.encode()).hexdigest()
    return docs, sources


def raise_io(error):
    raise error


def require(ok, text):
    if not ok:
        raise ValueError(text)


def numbers(pattern, text):
    match = re.fullmatch(pattern, text)
    require(
        match and all(len(s) <= 9 for s in match.groups()),
        f"예제 규칙 또는 단위를 확인하세요. {text}",
    )
    return tuple(map(int, match.groups()))


def node(docs, key, name, category, unit):
    doc = docs[key]
    require(
        (doc["종류"], doc["이름"], doc["분류"]) == ("노드", name, category),
        f"{key} 노드 연결을 확인하세요.",
    )
    return numbers(unit, doc["표시값"])[0]


def relation(docs, key, links, pattern):
    doc = docs[key]
    require(
        doc["종류"] == "관계명제" and doc["연결노드"] == links,
        f"{key}의 연결을 확인하세요.",
    )
    return numbers(pattern, doc["명제"])


def value(label, val, unit=None, node_id=None, step=None):
    entry = {"label": label, "sort": str(val.sort()), "value": str(val)}
    if unit:
        entry["unit"] = unit
    if node_id:
        entry["nodeId"] = node_id
    if step is not None:
        entry["step"] = step
    return entry


def integer(model, expr):
    return model.eval(expr).as_long()


@dataclass
class Goal:
    label: str
    formula: z.BoolRef
    witness: Callable[[z.ModelRef, bool], tuple[dict, str, str, list[str]]]
    size: z.ArithRef | None = None
    unit: str = ""


@dataclass
class Scenario:
    context: str
    bounds: str
    domain: list[z.BoolRef]
    constraints: dict[str, tuple[str, z.BoolRef]]
    goals: dict[str, Goal]


def solver(expressions):
    s = z.Solver()
    s.set(timeout=TIMEOUT_MS)
    s.add(*expressions)
    return s


def answer(report, scope, kind, s, *, target=None, blocked=None):
    qid = f"{scope}/{kind}" + (f"/{target}" if target else "")
    q = {"kind": kind, "scope": scope}
    report["queries"][qid] = q
    if target:
        q["target"] = target
    if blocked:
        q.update(result="blocked", reason=blocked)
    else:
        result = s.check()
        q["result"] = str(result)
        if result == z.unknown:
            q["reason"] = s.reason_unknown() or "판정 불가"
    return qid, q


def conflict(report, docs, scenario, tracked, s, qid, q):
    labels = [str(item) for item in s.unsat_core()]
    if not labels or any(label not in tracked for label in labels):
        q["reason"] = "모순을 원래 명제에 연결할 수 없습니다."
        return
    selected = sorted(labels)
    replay = solver(scenario.domain + [tracked[name][1] for name in selected])
    if replay.check() != z.unsat:
        q["reason"] = "모순 집합만으로 재확인하지 못했습니다."
        return
    q["core"] = [{"claimId": tracked[name][0], "label": name} for name in selected]
    ids = sorted({tracked[name][0] for name in selected})
    names = " · ".join(docs[key]["이름"] for key in ids)
    message = f"{names} 조건을 만족할 수 없습니다."
    evidence = scenario.bounds + "\n" + "\n".join(docs[key]["명제"] for key in ids)
    if set(ids) == {"eff-t", "eff-g", "goal"}:
        message, evidence = energy_reason(docs)
    report["issues"].append(
        {
            "kind": "contradiction" if len(ids) > 1 else "self_conflict",
            "targets": ids,
            "related": [],
            "queryId": qid,
            "message": message,
            "evidence": evidence,
        }
    )


def examine(report, docs, scope, case, *, minimize=True):
    report["scopes"][scope] = {"context": case.context, "bounds": case.bounds}
    tracked = {}
    for key, (tag, expr) in case.constraints.items():
        report["checks"].setdefault(key, {"role": "constraint", "scopes": []})[
            "scopes"
        ].append(scope)
        tracked[tag] = (key, expr)
    for key, g in case.goals.items():
        report["checks"].setdefault(
            key, {"role": "property", "scopes": [], "when": "항상"}
        )["scopes"].append(scope)
        tracked[g.label] = (key, g.formula)
    require(len(tracked) == len(case.constraints) + len(case.goals), "중복된 추적 이름")
    _, domain = answer(report, scope, "domain", solver(case.domain))
    if domain["result"] == "unsat":
        domain["reason"] = "검사 범위에 가능한 입력이 없습니다."
    full = solver(case.domain)
    for name, (_, expr) in tracked.items():
        full.assert_and_track(expr, name)
    qid, all_q = answer(
        report,
        scope,
        "consistency",
        full,
        blocked="입력 가능성 미확인" if domain["result"] != "sat" else None,
    )
    if all_q["result"] == "unsat":
        conflict(report, docs, case, tracked, full, qid, all_q)

    # No property (including the target) may be assumed during a witness search.
    base = case.domain + [expr for _, expr in case.constraints.values()]
    for key, goal in case.goals.items():
        _, guard = answer(
            report,
            scope,
            "feasibility",
            solver(base),
            target=key,
            blocked="전체 양립성 미확인" if all_q["result"] != "sat" else None,
        )
        if guard["result"] == "unsat":
            guard["reason"] = "이 명제가 적용될 수 있는 상태가 없습니다."
        bad = base + [z.Not(goal.formula)]
        search = solver(bad)
        qid, q = answer(
            report,
            scope,
            "counterexample",
            search,
            target=key,
            blocked="적용 가능한 전제 미확인" if guard["result"] != "sat" else None,
        )
        if q["result"] != "sat":
            continue
        model = search.model()
        minimal = False
        if minimize and goal.size is not None:
            # Only a separate UNSAT result for the shorter range justifies "first".
            while integer(model, goal.size) > 1:
                search.add(goal.size < integer(model, goal.size))
                if search.check() != z.sat:
                    break
                model = search.model()
            limit = integer(model, goal.size) - 1
            if limit == 0:
                minimal = True
            else:
                smaller = f"prefix-{key}"
                before = Scenario(
                    f"{docs[key]['이름']} · 더 작은 범위",
                    f"같은 조건에서 {limit}{goal.unit}까지 확인합니다.",
                    case.domain + [goal.size <= limit],
                    case.constraints,
                    {key: goal},
                )
                examine(report, docs, smaller, before, minimize=False)
                minimal = (
                    report["queries"][f"{smaller}/counterexample/{key}"]["result"]
                    == "unsat"
                )
        if not all(z.is_true(model.eval(expr)) for expr in bad):
            q["reason"] = "모델에서 원래 조건을 다시 확인하지 못했습니다."
            continue
        values, message, evidence, related = goal.witness(model, minimal)
        q["model"] = values
        report["issues"].append(
            {
                "kind": "violation",
                "queryId": qid,
                "targets": [key],
                "related": related,
                "message": message,
                "evidence": evidence,
            }
        )


# The five definitions describe roles and fuel/upgrade links in this discrete model.
# They do not formalize the physics of hot gas, combustion or a rotating shaft.
DEFINITIONS = {
    "t": "팽창하는 증기로 회전축을 돌려 발전기를 구동하는 설비다.",
    "o": "석유를 태워 전력을 생산하는 설비다.",
    "s": "증기터빈을 움직이는 고온의 기체다.",
    "f": "석유 발전기에 공급하는 액체 연료다.",
    "u": "설비를 더 짓지 않고 터빈의 기본 출력을 높이는 업그레이드다.",
}


def plant(docs):
    shown = node(docs, "t", "증기터빈", "설비", r"([0-9]+) kW")
    oil = node(docs, "o", "석유 발전기", "설비", r"([0-9]+) kW")
    steam = node(docs, "s", "증기", "자원", r"([0-9]+) kg/s")
    fuel = node(docs, "f", "석유", "자원", r"([0-9]+) L/s")
    bonus = node(docs, "u", "출력 강화", "강화", r"\+([0-9]+)%")
    (pct,) = relation(
        docs,
        "b",
        ["u", "t"],
        r"출력 강화를 적용하면 증기터빈의 기본 출력이 ([0-9]+)% 증가한다\.",
    )
    (req_s,) = relation(
        docs,
        "m",
        ["s", "t"],
        r"증기터빈을 가동하려면 증기가 초당 ([0-9]+) kg 이상 공급되어야 한다\.",
    )
    (req_f,) = relation(
        docs,
        "d",
        ["f", "o"],
        r"석유 발전기를 가동하려면 석유가 초당 ([0-9]+) L 이상 공급되어야 한다\.",
    )
    if docs["c"]["라벨"] == "출력 ≤":
        relation(
            docs, "c", ["t", "o"],
            r"같은 수의 설비를 가동할 때 증기터빈의 총출력은 석유 발전기의 총출력을 넘을 수 없다\.",
        )
        allowance = 0
    else:
        (allowance,) = relation(
            docs, "c", ["t", "o"],
            r"같은 수의 설비를 가동할 때 증기터빈의 총출력은 석유 발전기의 총출력보다 대당 최대 ([0-9]+) kW까지 높을 수 있다\.",
        )
        require(allowance > 0, "추가 허용량은 양수여야 합니다.")
    for key, text in DEFINITIONS.items():
        doc = docs["def-" + key]
        require(
            (doc["종류"], doc["소유노드"], doc["명제"]) == ("정의명제", key, text),
            f"정의 변경 · {key}",
        )
    for key, label in (
        ("b", f"강화 +{pct}%"),
        ("m", f"{req_s} kg/s 이상"),
        ("d", f"{req_f} L/s 이상"),
        ("c", f"대당 +{allowance} kW 이내" if allowance else "출력 ≤"),
    ):
        require(docs[key]["라벨"] == label, f"라벨과 원문을 확인하세요. {key}")

    n, kw = z.Ints("count steam_per_unit")
    upgraded = z.Bool("upgraded")
    steam_kw, oil_kw = n * kw, n * oil
    steam_source, oil_source, upgrade_target = z.Strings(
        "steam_source oil_source upgrade_target"
    )
    steam_receiver, oil_receiver = z.Strings("steam_receiver oil_receiver")
    constraints = {
        "def-t": ("TURBINE_FUEL", steam_source == "s"),
        "def-o": ("GENERATOR_FUEL", oil_source == "f"),
        "def-s": ("STEAM_FEEDS", steam_receiver == "t"),
        "def-f": ("OIL_FEEDS", oil_receiver == "o"),
        "def-u": ("UPGRADE_TARGET", upgrade_target == "t"),
        "m": (
            "STEAM_SUPPLY",
            z.And(
                steam_source == docs["m"]["연결노드"][0],
                steam_receiver == docs["m"]["연결노드"][1],
                z.IntVal(steam) >= req_s,
            ),
        ),
        "d": (
            "OIL_SUPPLY",
            z.And(
                oil_source == docs["d"]["연결노드"][0],
                oil_receiver == docs["d"]["연결노드"][1],
                z.IntVal(fuel) >= req_f,
            ),
        ),
        "b": (
            "BOOST",
            z.And(
                upgrade_target == docs["b"]["연결노드"][1],
                z.IntVal(bonus) == pct,
                100 * z.IntVal(shown) == BASE_KW * (100 + pct),
                kw == z.If(upgraded, shown, BASE_KW),
            ),
        ),
    }

    def witness(model, _minimal):
        count = integer(model, n)
        active = z.is_true(model.eval(upgraded))
        left, right = integer(model, steam_kw), integer(model, oil_kw)
        require(
            count > 0
            and left == (shown if active else BASE_KW) * count
            and right == oil * count
            and left > right + allowance * count,
            "발전량 재현 실패",
        )
        values = {
            "count": value("설비별 대수", model.eval(n), "대"),
            "upgraded": value("강화 적용", model.eval(upgraded), node_id="u"),
            "boost": value("적용한 강화율", z.IntVal(pct if active else 0), "%", "u"),
            "steam": value("증기터빈 총출력", model.eval(steam_kw), "kW", "t"),
            "oil": value("석유 발전기 총출력", model.eval(oil_kw), "kW", "o"),
        }
        how = f"기본 {BASE_KW} kW에 {pct}% 강화" if active else "기본 출력"
        cap = right + allowance * count
        limit = f"석유 발전기 {right} kW"
        if allowance:
            limit = f"허용 상한 {cap} kW ({limit} + {allowance} kW × {count}대)"
        return (
            values,
            f"증기터빈이 출력 상한을 {left - cap} kW 초과합니다.",
            f"각 {count}대, {how}. 증기터빈 {left} kW > {limit}.",
            ["b"] if active else [],
        )

    return Scenario(
        "발전 설비 · 강화 선택 가능",
        f"동일한 양의 정수 대수. 대당 증기 {steam} kg/s, 석유 {fuel} L/s. 기본 {BASE_KW} kW. 정의는 공급·강화 연결을 확인합니다.",
        [n >= 1],
        constraints,
        {"c": Goal("CAP", steam_kw <= oil_kw + allowance * n, witness)},
    )


def power_and_forge(docs):
    by_name = {d["이름"]: key for key, d in docs.items()}
    t, o, s, b, p, f = [
        by_name[name]
        for name in (
            "증기터빈",
            "석유 발전기",
            "광석",
            "주괴",
            "쌍 보너스와 출력 상한",
            "제작과 분해의 자원 보존",
        )
    ]
    unit = node(docs, t, "증기터빈", "설비", r"([0-9]+) kW")
    oil = node(docs, o, "석유 발전기", "설비", r"([0-9]+) kW")
    stock = node(docs, s, "광석", "재료", r"([0-9]+)개")
    require(
        node(docs, b, "주괴", "재료", r"([0-9]+)개") == 0, "시작 주괴는 0개여야 합니다."
    )
    bonus, plants = relation(
        docs,
        p,
        [t, o],
        r"증기터빈 한 쌍마다 ([0-9]+) kW를 더해도 1~([0-9]+)대에서 총출력이 같은 대수의 석유 발전기를 넘지 않는다\.",
    )
    cost, produced, bars_in, recovered, steps = relation(
        docs,
        f,
        [s, b],
        r"광석 ([0-9]+)개로 주괴 ([0-9]+)개를 제작하고 주괴 ([0-9]+)개를 광석 ([0-9]+)개로 분해한다\. "
        r"최대 ([0-9]+)회 안에 주괴를 전부 소진하고 시작보다 많은 광석을 남길 수 없다\.",
    )
    require(
        1 <= plants <= 256 and 1 <= steps <= 15 and cost > 0 and bars_in > 0,
        "원래 예제의 범위를 확인하세요.",
    )
    n, length = z.Ints("plant_count actions")
    pairs = (n * (n - 1)) / 2
    left, right = unit * n + bonus * pairs, oil * n
    ore = [z.Int(f"ore_{i}") for i in range(steps + 1)]
    bars = [z.Int(f"bars_{i}") for i in range(steps + 1)]
    make = [z.Bool(f"make_{i}") for i in range(steps)]
    domain = [
        length >= 1,
        length <= steps,
        ore[0] == stock,
        bars[0] == 0,
    ]
    for i in range(steps):
        a, j = ore[i], bars[i]
        after_a, after_j = ore[i + 1], bars[i + 1]
        craft = z.And(a >= cost, after_a == a - cost, after_j == j + produced)
        recycle = z.And(j >= bars_in, after_a == a + recovered, after_j == j - bars_in)
        domain.append(
            z.If(
                i < length,
                z.If(make[i], craft, recycle),
                z.And(after_a == a, after_j == j),
            )
        )

    def power(model, smallest):
        count = integer(model, n)
        actual, cap = integer(model, left), integer(model, right)
        require(
            1 <= count <= plants
            and actual == unit * count + bonus * (count * (count - 1) // 2)
            and actual > cap == oil * count,
            "출력 상한 재현 실패",
        )
        values = {
            "count": value("설비별 대수", model.eval(n), "대"),
            "pairs": value("터빈 쌍", model.eval(pairs), "쌍", t),
            "bonus": value("쌍당 보너스", z.IntVal(bonus), "kW", t),
            "steam": value("증기터빈 총출력", model.eval(left), "kW", t),
            "oil": value("석유 발전기 총출력", model.eval(right), "kW", o),
        }
        first = "최초 " if smallest else ""
        return (
            values,
            f"{first}{count}대에서 증기터빈이 {actual - cap} kW 초과합니다.",
            f"{unit} × {count} + {bonus} × {integer(model, pairs)} = {actual} kW > {cap} kW.",
            [],
        )

    def forge(model, smallest):
        k = integer(model, length)
        a, j = stock, 0
        require(1 <= k <= steps, "행동 수 오류")
        values = {}
        route = []
        for i in range(k + 1):
            action = "시작"
            if i:
                if z.is_true(model.eval(make[i - 1])):
                    action = "제작"
                    a, j = a - cost, j + produced
                else:
                    action = "분해"
                    a, j = a + recovered, j - bars_in
                route.append(action)
            require(
                a >= 0
                and j >= 0
                and a == integer(model, ore[i])
                and j == integer(model, bars[i]),
                "행동 재현 실패",
            )
            values[f"action_{i}"] = {
                "label": "행동",
                "value": action,
                "sort": "Action",
                "step": i,
            }
            values[f"ore_{i}"] = value("광석", model.eval(ore[i]), "개", s, i)
            values[f"bars_{i}"] = value("주괴", model.eval(bars[i]), "개", b, i)
        require(a > stock and j == 0, "최종 재고 재현 실패")
        first = "최소 " if smallest else ""
        return (
            values,
            f"{first}{k}회로 광석이 {a - stock}개 늘어납니다.",
            f"광석 {stock}개 → {a}개, 남은 주괴 0개. " + " → ".join(route),
            [],
        )

    # These two games share no variables. A lack of legal crafting actions
    # must not make the independent power comparison vacuous.
    return {
        "power": Scenario(
            "쌍 보너스와 출력 상한",
            f"설비 1~{plants}대, 서로 다른 터빈 한 쌍당 {bonus} kW.",
            [n >= 1, n <= plants],
            {},
            {p: Goal("PAIR_CAP", left <= right, power, n, "대")},
        ),
        "forge": Scenario(
            "제작과 분해의 자원 보존",
            f"시작 광석 {stock}개, 주괴 0개. 제작·분해 1~{steps}회.",
            domain,
            {},
            {
                f: Goal(
                    "NO_GAIN",
                    z.Not(z.And(bars[-1] == 0, ore[-1] > stock)),
                    forge,
                    length,
                    "회",
                )
            },
        ),
    }


def energy_inputs(docs):
    start = node(docs, "steam", "증기 에너지", "에너지", r"주기당 ([0-9]+) kJ")
    (tur,) = relation(
        docs,
        "eff-t",
        ["steam", "shaft"],
        r"축 에너지는 증기 에너지의 ([0-9]+)%를 넘을 수 없다\.",
    )
    (gen,) = relation(
        docs,
        "eff-g",
        ["shaft", "electric"],
        r"전기 에너지는 축 에너지의 ([0-9]+)%를 넘을 수 없다\.",
    )
    require(
        docs["goal"]["소유노드"] == "electric" and docs["goal"]["종류"] == "정의명제",
        "최소 발전량 연결 오류",
    )
    (goal,) = numbers(
        r"한 주기의 전기 에너지는 ([0-9]+) kJ 이상이어야 한다\.", docs["goal"]["명제"]
    )
    return start, tur, gen, goal


def energy_reason(docs):
    start, tur, gen, goal = energy_inputs(docs)
    cap = z.simplify(z.RealVal(start * tur * gen) / 10000)
    return (
        f"한 주기에 {goal} kJ가 필요하지만 최대 {cap} kJ입니다.",
        f"{start} kJ × {tur}% × {gen}% = {cap} kJ. 두 효율과 최소 발전량을 동시에 충족할 수 없습니다.",
    )


def energy(docs):
    start, tur, gen, goal = energy_inputs(docs)
    shaft, electric = z.Reals("shaft electric")
    return Scenario(
        "한 주기의 발전 효율",
        f"증기 {start} kJ 사용, 축과 전기 에너지는 0 이상의 실수.",
        [shaft >= 0, electric >= 0],
        {
            "eff-t": ("TURBINE_EFFICIENCY", 100 * shaft <= tur * start),
            "eff-g": ("GENERATOR_EFFICIENCY", 100 * electric <= gen * shaft),
            "goal": ("MINIMUM_ELECTRIC_OUTPUT", electric >= goal),
        },
        {},
    )


def prepare(root):
    return prepare_export(*read(root))


def prepare_export(docs, sources):
    """Validate a model.export snapshot without opening the source directory."""
    require(set(docs) == set(sources), "검증 입력과 헤더 ID가 다릅니다.")
    require(all(d.get("ID") == k for k, d in docs.items()), "헤더 ID 불일치")
    if set(docs) == {
        "s",
        "t",
        "o",
        "f",
        "u",
        "m",
        "d",
        "b",
        "c",
        *("def-" + k for k in DEFINITIONS),
    }:
        cases = {"all": plant(docs)}
    elif set(docs) == {"steam", "shaft", "electric", "eff-t", "eff-g", "goal"}:
        cases = {"all": energy(docs)}
    elif len(docs) == 6 and any(
        d["이름"] == "제작과 분해의 자원 보존" for d in docs.values()
    ):
        cases = power_and_forge(docs)
    else:
        raise ValueError("지원하는 예제의 노드와 명제 ID를 확인하세요.")
    claims = {k for k, d in docs.items() if d["종류"] != "노드"}
    require(
        claims
        == set().union(
            *(c.constraints.keys() | c.goals.keys() for c in cases.values())
        ),
        "원본 명제와 검사 범위 불일치",
    )
    return docs, sources, cases


def model_ref(sources):
    payload = json.dumps(
        [sources, TIMEOUT_MS, z.get_version_string()], sort_keys=True
    ).encode()
    return "sha256:" + hashlib.sha256(Path(__file__).read_bytes() + payload).hexdigest()


def verify(inputs, run_id):
    docs, sources, cases = inputs
    report = {
        "v": 2,
        "runId": run_id,
        "state": "complete",
        "sources": sources,
        "engine": {
            "name": "z3",
            "version": z.get_version_string(),
            "modelRef": model_ref(sources),
        },
        "scopes": {},
        "checks": {},
        "queries": {},
        "issues": [],
    }
    for scope, case in cases.items():
        examine(report, docs, scope, case)
    return report


def outcome(report):
    if report["issues"]:
        return 1
    return 2 if any("reason" in q for q in report["queries"].values()) else 0


def replace(path, report):
    content = (json.dumps(report, ensure_ascii=False, indent=2) + "\n").encode()
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as fp:
        tmp = Path(fp.name)
        fp.write(content)
        fp.flush()
        os.fsync(fp.fileno())
    try:
        regular(path.parent)
        os.replace(tmp, regular(path))
    finally:
        tmp.unlink(missing_ok=True)


def publish(root):
    # Run only the trusted verifier. Treat all files in the example as data.
    inputs = prepare(root)
    ref = model_ref(inputs[1])
    folder = regular(root / ".gamerules")
    folder.mkdir(exist_ok=True)
    path = regular(folder / "verification.json")
    # Same single-writer lock as each previous external Lean example.
    lockname = "publish.lock" if "forge" in inputs[2] else "verify.lock"
    with regular(folder / lockname).open("a+b") as lock:
        if os.name == "nt":
            import msvcrt

            msvcrt.locking(lock.fileno(), msvcrt.LK_NBLCK, 1)
        else:
            import fcntl

            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        if path.exists():
            old = path.read_bytes()
            prior = json.loads(old)
            require(
                isinstance(prior, dict) and prior.get("v") in (1, 2),
                "기존 결과 버전을 확인하세요.",
            )
            if prior["v"] == 1:
                backup = regular(folder / "verification.v1.json")
                if backup.exists() and backup.read_bytes() != old:
                    backup = regular(
                        folder
                        / (
                            "verification.v1-"
                            + hashlib.sha256(old).hexdigest()
                            + ".json"
                        )
                    )
                if not backup.exists():
                    with backup.open("xb") as saved:
                        saved.write(old)
                require(backup.read_bytes() == old, "이전 결과 보관 실패")
        pending = {"v": 2, "runId": str(uuid.uuid4()), "state": "pending"}
        replace(path, pending)
        report = verify(inputs, pending["runId"])
        require(
            read(root)[1] == inputs[1]
            and ref == report["engine"]["modelRef"] == model_ref(inputs[1]),
            "검사 도중 원본이 바뀌어 게시를 중단합니다.",
        )
        require(
            json.loads(regular(path).read_bytes()) == pending,
            "다른 검증 회차가 시작됐습니다.",
        )
        replace(path, report)
        return report


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    inputs = parser.add_mutually_exclusive_group(required=True)
    inputs.add_argument("folder", type=Path, nargs="?")
    inputs.add_argument("--stdin", action="store_true", help="CLI의 model.export와 runId를 읽고 JSON만 출력")
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="출력만 확인하고 결과 파일을 변경하지 않습니다.",
    )
    args = parser.parse_args()
    if args.stdin:
        data = json.loads(sys.stdin.buffer.read(32 * 1024 * 1024 + 1))
        run = data["runId"]
        parsed = uuid.UUID(run)
        require(parsed.version == 4 and str(parsed) == run, "회차 ID를 확인하세요.")
        report = verify(prepare_export(data["headers"], data["sources"]), run)
        sys.stdout.buffer.write(
            (json.dumps(report, ensure_ascii=False, separators=(",", ":")) + "\n").encode()
        )
        return outcome(report)
    root = regular(args.folder.absolute())
    report = verify(prepare(root), str(uuid.uuid4())) if args.dry_run else publish(root)
    print("Z3", report["engine"]["version"], "·", root.name)
    for qid, q in report["queries"].items():
        print(qid, q["result"], q.get("reason", ""))
        if q.get("core"):
            print(
                "   ", ", ".join(e["label"] + " → " + e["claimId"] for e in q["core"])
            )
    for issue in report["issues"]:
        print(issue["message"], issue["evidence"])
    return outcome(report)


if __name__ == "__main__":
    try:
        sys.exit(main())
    except (
        KeyError,
        TypeError,
        ValueError,
        OSError,
        yaml.YAMLError,
        z.Z3Exception,
    ) as exc:
        print("검증 중단 ·", exc, file=sys.stderr)
        sys.exit(2)
