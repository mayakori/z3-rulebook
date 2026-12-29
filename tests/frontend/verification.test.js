import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { test, expect, vi } from "vitest";
import { mount, find } from "./fixture.js";

const ipc = mount("workspace.html", "main");
const { reportMenu, solverReport } = await import("../../src/verification.js");
const { badge, evidence, tint } = await import("../../src/project.js");
await import("../../src/workspace.js");

const fixture = (path) =>
  JSON.parse(
    readFileSync(resolve(import.meta.dirname, "../../docs", path), "utf8"),
  );
function report(packet, statuses = {}, message = "") {
  const { engine, runId, scopes, checks: bindings, queries, issues } = packet;
  const checks = Object.fromEntries(
    Object.entries(bindings).map(([id, b]) => [
      id,
      {
        status:
          statuses[id] ||
          (issues.some((i) => i.targets.includes(id))
            ? "failed"
            : b.role === "constraint"
              ? "consistent"
              : "satisfied"),
        detail: "",
      },
    ]),
  );
  return {
    state: "complete",
    message,
    checks,
    issues,
    z3: { engine, runId, scopes, bindings, queries },
  };
}
const example = (name, statuses) =>
  report(fixture("verification-examples/" + name + "-v2.json"), statuses);
const docs = new Map(
  [
    ["c", "출력 상한"],
    ["b", "강화 효과"],
    ["goal", "최소 발전량"],
    ["eff-t", "터빈 효율"],
    ["eff-g", "발전기 효율"],
  ].map(([id, name]) => [id, { id, name }]),
);
function display(r, id = null) {
  const body = find("#entries");
  body.innerHTML =
    id === null ? reportMenu(r, docs) : solverReport(r, docs, id);
  return body;
}

test("solver verdict distinguishes infeasible, unknown, successful and missing evidence", () => {
  for (const [key, status, label, tone] of [
    ["pass", "satisfied", "범위 내 반례 없음", "ok"],
    ["unknown", "unknown", "미판정", "warn"],
    ["inactive", "inactive", "전제 불충족", "warn"],
  ]) {
    const r = example(key, { c: status }),
      view = display(r, "c");
    expect(view.textContent).toContain(label);
    expect(view.querySelector(".incident, .model")).toBeNull();
    expect(tint(r)).toBe(tone);
    expect(badge(evidence(r, "c"))).toContain(label);
  }
  const r = example("unknown", { c: "unverified" });
  const ce = r.z3.queries["q-cap"];
  ce.result = "sat";
  ce.reason = "재현되지 않음";
  expect(display(r, "c").textContent).toContain("근거 확인 불가");
});

test("an unsat core is one issue with three participants and no fabricated model", () => {
  const r = example("energy");
  const dialog = display(r);
  expect(dialog.querySelectorAll(".incident")).toHaveLength(1);
  expect(
    dialog.querySelectorAll(".incident .rg-issue[data-open]"),
  ).toHaveLength(3);
  expect(
    dialog.querySelector(".rg-pill, .model, details, .z3-scope"),
  ).toBeNull();
  expect(dialog.textContent).not.toMatch(/참여|판정 근거|검사 범위/);
  expect(dialog.textContent).toContain("최대 72 kJ");
  const body = display(r, "goal");
  expect(body.textContent).toContain("UNSAT");
  expect(body.textContent).toContain("TURBINE_EFFICIENCY → eff-t");
  expect(body.querySelectorAll(".jump")).toHaveLength(2);
  expect(body.querySelector("[data-open=goal]")).toBeNull();
  expect(body.querySelector("[data-open=eff-g]").textContent).toContain(
    "발전기 효율",
  );
});

test("impossible inputs and blocked follow-ups keep their separate reasons", () => {
  const r = example("inactive", { c: "impossible", b: "impossible" });
  const queries = r.z3.queries;
  Object.assign(queries["q-input"], { result: "unsat", reason: "입력 없음" });
  Object.assign(queries["q-all"], {
    result: "blocked",
    reason: "입력 검사 보류",
  });
  Object.assign(queries["q-when"], {
    result: "blocked",
    reason: "전체 검사 보류",
  });
  Object.assign(queries["q-cap"], {
    result: "blocked",
    reason: "적용 상태 없음",
  });
  const text = display(r, "c").textContent;
  expect(badge(evidence(r, "c"))).toContain("입력 조건 불가");
  expect(text).toContain("입력 조건 불가");
  expect(text).not.toContain("실행 오류");
  for (const q of Object.values(queries)) expect(text).toContain(q.reason);
  expect(display(r, "b").textContent).not.toContain("참여한 명제");
});

test("numerical model, ordered trajectory, and shorter-range evidence are distinct", () => {
  const r = report(
    fixture("examples/Lean 반례 탐색/.gamerules/verification.json"),
  );
  const view = display(r);
  expect(view.querySelectorAll(".incident")).toHaveLength(2);
  expect(view.querySelector("details, .model, .z3-scope")).toBeNull();
  const power = r.issues.find((i) => r.z3.queries[i.queryId].model.pairs);
  const craft = r.issues.find((i) => r.z3.queries[i.queryId].model.action_0);
  const powerView = display(r, power.targets[0]);
  expect(powerView.textContent).toContain("750 kW");
  expect(powerView.querySelectorAll(".z3-scope")).toHaveLength(2);
  expect(powerView.textContent).toContain("범위 내 반례 없음");
  const craftView = display(r, craft.targets[0]);
  const rows = craftView.querySelector("table.model").rows;
  expect(rows).toHaveLength(7);
  expect(rows[1].textContent).toContain("시작");
  expect(rows[4].textContent).toContain("분해");
  expect(rows[6].textContent).toContain("7개");
  expect(craftView.querySelectorAll(".z3-scope")).toHaveLength(2);
  expect(craftView.textContent).toContain("범위 내 반례 없음");
});

test("compact menus retain unresolved links without exposing raw evidence", () => {
  const unknown = example("unknown", { c: "unknown" });
  const menu = display(unknown);
  expect(menu.querySelector("[data-open=c]")).toBeTruthy();
  expect(menu.textContent).toContain("미판정");
  expect(menu.textContent).not.toContain("resource limit");
  expect(menu.querySelector("details")).toBeNull();
  const previous = fixture("verification-examples/power-v1.json");
  const legacy = { ...previous, message: "문제 1건" };
  const list = display(legacy);
  expect(list.querySelector(".incident [data-open=c]")).toBeTruthy();
  expect(list.querySelector("details, .model")).toBeNull();
  expect(list.textContent).not.toContain(previous.issues[0].evidence);
});

test("the report keeps untrusted fields inert and separates evidence from targets", () => {
  const r = example("power");
  const markup = '<img onerror="oops()">';
  r.z3.engine.modelRef = markup;
  r.z3.scopes.equal.context = markup;
  r.z3.queries["q-cap"].model.count.value = markup;
  r.issues[0].message = markup;
  const view = display(r, "c");
  expect(view.querySelector("img,script,[onerror]")).toBeNull();
  expect(view.textContent).toContain(markup);
  expect(view.querySelector("[data-open=b]").textContent).toContain("근거");
  expect(view.querySelector(".model").textContent).toContain("130 kW");
  const related = display(r, "b");
  expect(related.textContent).toContain("관련 근거로 연결됨");
  expect(related.querySelector(".incident .bad")).toBeNull();
  expect(related.querySelector("[data-open=c]")).toBeTruthy();
});

test("the real review button opens links and a pending refresh clears prior findings", async () => {
  const data = {
    folder: "설비",
    project: "one",
    revision: 1,
    watching: true,
    warnings: [],
    docs: [
      { id: "t", name: "증기터빈", kind: "node", nodes: [], value: "130 kW" },
      {
        id: "o",
        name: "석유 발전기",
        kind: "node",
        nodes: [],
        value: "120 kW",
      },
      {
        id: "c",
        name: "출력 상한",
        kind: "relation",
        nodes: ["t", "o"],
        text: "출력 제한",
      },
    ],
    report: { ...example("power"), message: "제약 위반 1건" },
  };
  const dropdown = find("#review");
  expect(dropdown.tagName).toBe("SECTION");
  expect(dropdown.hidden).toBe(true);
  let pending = false;
  ipc.mockImplementation(async (cmd) => {
    if (cmd === "choose_folder") return data;
    if (cmd === "refresh_folder" && pending)
      return {
        ...data,
        revision: 2,
        report: {
          state: "pending",
          message: "결과 갱신 대기",
          checks: {},
          issues: [],
        },
      };
    return null;
  });
  find("#choose").click();
  await vi.waitFor(() =>
    expect(find("#summary").textContent).toBe("Z3 · 제약 위반 1건"),
  );
  const toggle = find("#issues");
  const press = (target, key) =>
    target.dispatchEvent(
      new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }),
    );
  press(toggle, "ArrowDown");
  expect(toggle.getAttribute("aria-expanded")).toBe("true");
  expect(dropdown.hidden).toBe(false);
  expect(document.activeElement).toBe(find("#entries .rg-issue"));
  press(document.activeElement, "ArrowDown");
  expect(document.activeElement.dataset.open).toBe("b");
  press(document.activeElement, "ArrowUp");
  expect(document.activeElement.dataset.open).toBe("c");
  press(document.activeElement, "Escape");
  expect(document.activeElement).toBe(toggle);
  expect(dropdown.hidden).toBe(true);
  toggle.click();
  document.body.dispatchEvent(new Event("pointerdown", { bubbles: true }));
  expect(toggle.getAttribute("aria-expanded")).toBe("false");
  toggle.click();
  expect(find("#entries .incident [data-open=c]")).toBeTruthy();
  find("#entries .incident [data-open=c]").click();
  expect(dropdown.hidden).toBe(true);
  expect(ipc).toHaveBeenCalledWith("open_article", { id: "c", project: "one" });
  find("#issues").click();
  pending = true;
  window.dispatchEvent(new Event("focus"));
  await vi.waitFor(() =>
    expect(find("#summary").textContent).toBe("결과 갱신 대기"),
  );
  expect(find("#entries .model, #entries .incident, .flag")).toBeNull();
  expect(find("#entries").textContent).not.toContain("130 kW");
});
