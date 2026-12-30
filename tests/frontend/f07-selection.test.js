import { expect, test, vi } from "vitest";
import { find, mount } from "./fixture.js";

const ipc = mount("workspace.html", "main");
const workspace = await import("../../src/workspace.js");
const board = find("#rg-board");
const captured = new Set();
board.setPointerCapture = (id) => captured.add(id);
board.hasPointerCapture = (id) => captured.has(id);
board.releasePointerCapture = (id) => captured.delete(id);
board.getBoundingClientRect = () => ({ x: 20, y: 30, left: 20, top: 30, width: 720, height: 500, right: 740, bottom: 530 });
const nodes = ["증기터빈", "석유 발전기", "출력 강화", "증기"].map((name, i) => ({
  id: "tous"[i], kind: "node", nodes: [], notes: [], name, file: i + ".md", category: "설비",
}));
const claims = [
  ["c", "출력 상한", "to"], ["b", "강화 효과", "tu"], ["m", "증기 공급", "ts"],
  ["d", "별도 연결", "su"],
].map(([id, name, ids], i) => ({
  id, name, label: name, text: name, nodes: [...ids], kind: "relation",
  file: id + ".md", created: [2, 3, 1, 4][i], modified: [3, 2, 1, 4][i],
}));
const docs = [...nodes, ...claims];
const positions = [["t", { x: -180, y: 0 }], ["o", { x: 180, y: 0 }],
  ["u", { x: -180, y: 150 }], ["s", { x: 180, y: 150 }]];
const view = {
  version: 1, placed: [..."tous"], hidden: [], folded: [], selected: "t", mark: null,
  board: { positions, camera: { x: 0, y: 0, z: 1 }, fitted: false },
};
const card = (id) => find("[data-el=" + id + "]");
const label = (id) => find("[data-mark=" + id + "]");
const row = (id) => find("[data-rule=" + id + "]");
const active = () => Array.from(document.querySelectorAll(".rg-active"), (n) => n.dataset.el);
const title = () => find(".rg-identity h2")?.textContent;
const marked = (key) => Array.from(document.querySelectorAll("[data-" + key + '][aria-pressed="true"]'), (n) => n.dataset[key]).sort();
const saved = () => ipc.mock.calls.filter(([k]) => k === "save_personal").map(([, a]) => a.change.workspace);
const key = (name, flags = {}) => document.activeElement.dispatchEvent(
  new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true, ...flags }),
);
const click = (el, keys = {}) => el.dispatchEvent(new MouseEvent("click", { bubbles: true, ...keys }));
const ctrl = { ctrlKey: true }, shift = { shiftKey: true }, right = { button: 2 };

// Client origin of graph coordinates = (380,263). The board viewport is 720x500.
function point(type, x, y, options = {}, target = board) {
  const ev = new MouseEvent("pointer" + type, {
    bubbles: true, cancelable: true, clientX: x + 380, clientY: y + 263, ...options,
  });
  Object.defineProperties(ev, { isPrimary: { value: true }, pointerId: { value: 7 } });
  target.dispatchEvent(ev);
  if (type === "up") captured.clear();
}
const down = (el, x, y, keys) => point("down", x, y, keys, el);
const up = (x, y, keys) => point("up", x, y, keys);
const move = (x, y, keys) => point("move", x, y, keys);
function box(x, y, endX, endY, keys) {
  down(board, x, y, keys);
  move(endX, endY);
  up(endX, endY);
}
async function start(work = view, source = docs) {
  const project = crypto.randomUUID();
  const data = { project, revision: 1, folder: "발전 설비", warnings: [], watching: true,
    docs: structuredClone(source), personal: { workspace: structuredClone(work), keybindings: [] },
    report: { state: "complete", checks: {}, message: "문제 1건",
      issues: [{ targets: ["c"], related: [], message: "위반" }] } };
  ipc.mockImplementation(async (cmd) => cmd === "choose_folder" ? data : null);
  find("#choose").click();
  await vi.waitFor(() => expect(find("#choose").disabled).toBe(false));
  const call = (command = "state", args = {}) => workspace.control({ command, args, project });
  call.refresh = async (next) => {
    ipc.mockImplementation(async (cmd) => cmd === "refresh_folder" ? { ...data, docs: next, revision: 2 } : null);
    await call("sync");
  };
  return call;
}

test("F07 canvas clicks freeze modifiers and count nodes only", async () => {
  await start();
  down(card("o"), 180, 0, shift);
  expect(active()).toEqual(["t"]);
  up(184, 0, ctrl);
  expect(active()).toEqual(["t", "o"]);
  expect(title()).toBe("석유 발전기 - 선택 2개");
  click(label("c"));
  click(card("u"), shift);
  expect(title()).toBe("출력 강화 - 선택 3개");
  expect(marked("mark")).toEqual([]);
  click(card("u"), { ...ctrl, ...shift });
  expect(title()).toBe("석유 발전기 - 선택 2개");
  click(card("o"), ctrl);
  expect(title()).toBe("증기터빈");
  down(card("o"), 180, 0);
  up(184, 0, shift);
  expect(active()).toEqual(["o"]);
  down(board, -60, -70);
  expect(active()).toEqual(["o"]);
  up(-59, -70);
  expect(active()).toEqual([]);
  expect(title()).toBeUndefined();
});

test("F07 mixed rectangles use positive area and never select a wire", async () => {
  const call = await start();
  box(-103, -60, 103, 29); // touches the edges of both cards
  expect(active()).toEqual([]);
  expect(marked("mark")).toEqual(["c"]);
  box(-103, -29, -90, -45); // corner only
  expect(active()).toEqual([]);
  box(-91, -6, -82, 6);
  expect(marked("mark")).toEqual([]);
  box(104, 12, -104, -12);
  expect(active()).toEqual(["t","o"]);
  expect(marked("mark")).toEqual(["c"]);
  expect(title()).toBe("석유 발전기 - 선택 2개");
  await call("graph.zoomSet", { percent: 50 });
  box(-52, -8, 52, 8);
  expect(active()).toEqual(["t","o"]);
  expect(marked("mark")).toEqual(["c"]);
  box(-52, 0, 52, 0);
  expect(active()).toEqual([]);
  expect(marked("mark")).toEqual([]);
});

test("F07 toggle rectangle always recomputes from the press and sticks after five pixels", async () => {
  const call = await start();
  down(card("o"), 180, 0, shift);
  move(183, 4);
  expect(find(".rg-marquee")).toBeTruthy();
  up(183, 4, ctrl);
  expect(active()).toEqual(["t","o"]);
  down(label("c"), 0, 0, { ...ctrl, ...shift });
  move(-180, 8);
  expect(active()).toEqual(["o"]);
  move(-22, 5, shift);
  expect(active()).toEqual(["t", "o"]);
  up(-200, 8, shift);
  expect(active()).toEqual(["o"]);
  expect(marked("mark")).toEqual(["c"]);
  down(card("t"), -180, 0, shift);
  move(-175, 0);
  up(-180, 0);
  expect(active()).toEqual(["o"]);
  expect((await call()).board.positions).toEqual(positions);
  expect(find(".rg-marquee")).toBeNull();
});

test("F07 crossing the canvas reveals the overshoot and restores the camera on release or cancel", async () => {
  const call = await start();
  const before = (await call()).board;
  const origin = find("#rg-world").style.transform;
  for (const reason of ["cancel", "blur", "escape", "lostpointercapture"]) {
    down(board, -290, -80);
    move(900, 35);
    expect(find("#rg-world").style.transform).toContain("-180px");
    expect(active()).toEqual(["t","o"]);
    if (reason === "blur") window.dispatchEvent(new Event("blur"));
    else if (reason === "escape") key("Escape");
    else if (reason === "lostpointercapture") board.dispatchEvent(new Event(reason));
    else point(reason, 900, 35);
    expect(captured.size).toBe(0);
    up(900, 35);
    expect(active()).toEqual(["t"]);
    expect((await call()).board).toEqual(before);
    expect(find(".rg-marquee")).toBeNull();
    expect(saved()).toHaveLength(0);
  }
  box(-290, -80, 900, 35);
  expect(active()).toEqual(["t","o"]);
  expect((await call()).board).toEqual(before);
  expect(find("#rg-world").style.transform).toBe(origin);
});

test("F07 rows and labels share ordered ranges and retain only relevant claims on representative change", async () => {
  await start();
  const order = () => Array.from(document.querySelectorAll("[data-rule]"), (n) => n.dataset.rule);
  expect(order()).toEqual(["c", "b", "m"]);
  click(row("c"));
  click(label("m"), shift);
  expect(marked("rule")).toEqual(["b","c","m"]);
  click(row("m"), ctrl);
  expect(marked("mark")).toEqual(["b","c"]);
  for (const [sort, ids] of [["name","bmc"], ["modified","cbm"], ["created","mcb"]]) {
    const select = find("#claim-sort");
    select.value = sort;
    select.dispatchEvent(new Event("change", { bubbles: true }));
    expect(order()).toEqual([...ids]);
    click(label("c"));
    click(row("b"), shift);
    const matches = marked("mark");
    click(row("c"));
    click(label("b"), shift);
    expect(marked("rule")).toEqual(matches);
    expect(matches).toEqual(sort === "name" ? ["b","c","m"] : ["b","c"]);
  }
  click(card("o"), shift);
  expect(title()).toBe("석유 발전기 - 선택 2개");
  expect(marked("mark")).toEqual(["c"]);
  click(label("d"));
  expect(title()).toBe("석유 발전기 - 선택 2개");
  expect(marked("mark")).toEqual(["d"]);
  click(label("c"), { altKey: true });
  expect(ipc).toHaveBeenCalledWith("open_article", expect.objectContaining({ id: "c" }));
  expect(marked("mark")).toEqual(["d"]);
});

test("F07 plain drag moves a group once and undo also restores displaced neighbours", async () => {
  const call = await start();
  click(card("u"), shift);
  down(card("t"), -180, 0);
  move(52, 0, ctrl);
  expect(card("o").style.left).toBe("212px");
  key("Escape");
  up(52, 0);
  expect((await call()).board.positions).toEqual(positions);
  expect(title()).toBe("출력 강화 - 선택 2개");
  down(card("u"), -180, 150);
  up(52, 150, shift);
  expect(active()).toEqual(["t", "u"]);
  expect(title()).toBe("출력 강화 - 선택 2개");
  const moved = (await call()).board.positions;
  expect(moved.map(([,p]) => p.x)).toEqual([52, 212, 52, 212]);
  key("z", ctrl);
  expect((await call()).board.positions).toEqual(positions);
  key("y", ctrl);
  expect((await call()).board.positions).toEqual(moved);
  down(card("o"), 212, 0);
  up(217, 0);
  expect(active()).toEqual(["o"]);
  expect(card("o").style.left).toBe("217px");
});

test("F07 moving a label preserves cards highlights and its saved coordinates", async () => {
  const call = await start();
  click(row("b"));
  down(label("c"), 0, 0);
  up(3, 4, ctrl);
  click(label("c"), { detail: 1 });
  expect(marked("mark")).toEqual(["b"]);
  expect(label("c").style.left).toBe("3px");
  expect(label("c").style.top).toBe("4px");
  expect((await call()).board.positions).toEqual(positions);
  down(label("c"), 3, 4);
  move(60, 30);
  point("cancel", 60, 30);
  up(60, 30);
  expect(label("c").style.left).toBe("3px");
  await workspace.flushPersonal();
  await start(saved().at(-1));
  expect(label("c").style.top).toBe("4px");
  expect(marked("mark")).toEqual(["b"]);
});

test("F07 short right click targets the press while right drag pans without a menu", async () => {
  const call = await start();
  click(card("o"), shift);
  click(label("c"));
  down(card("t"), -180, 0, right);
  up(-176, 0, right);
  expect(find('[role="menu"]:not([hidden])')?.textContent).toContain("노드 2개");
  expect(title()).toBe("석유 발전기 - 선택 2개");
  key("Escape");
  const camera = (await call()).board.camera;
  down(card("s"), 180, 150, right);
  move(183, 154, right);
  up(183, 154, right);
  expect(find('[role="menu"]:not([hidden])')).toBeNull();
  expect((await call()).board.camera).toEqual({ x: 3, y: 4, z: 1 });
  expect(active()).toEqual(["t","o"]);
  down(board, 0, -80, right);
  move(90, -80, right);
  key("Escape");
  up(90, -80, right);
  expect((await call()).board.camera).toEqual({ ...camera, x: 3, y: 4 });
  down(label("m"), 3, 79, right);
  up(3, 79, right);
  key("Escape");
  expect(active()).toEqual([]);
  expect(marked("mark")).toEqual(["m"]);
  down(card("s"), 183, 154, right);
  up(183, 154, right);
  down(card("t"), -177, 4);
  up(-177, 4);
  expect(active()).toEqual(["s"]);
  expect(marked("mark")).toEqual([]);
});

test("F07 related selection starts from one clicked element and excludes hidden endpoints", async () => {
  const call = await start();
  click(label("c"));
  down(label("c"), 0, 0, right);
  up(0, 0, right);
  find("[data-graph-action=related]").click();
  expect(active()).toEqual(["t","o"]);
  expect(marked("mark")).toEqual(["c"]);
  await call("node.hide", { id: "o" });
  down(card("t"), -180, 0, right);
  up(-180, 0, right);
  find("[data-graph-action=related]").click();
  expect(active()).toEqual(["t","u","s"]);
  expect(marked("mark")).toEqual(["b","m"]);
  expect(row("c").closest(".rg-rule-pair").classList.contains("obscured")).toBe(true);
  expect(find(".rg-rules").lastElementChild.contains(row("c"))).toBe(true);
});

test("F07 keyboard hide affects selected cards together and leaves source and other sheets intact", async () => {
  const call = await start();
  click(card("o"), shift);
  board.focus();
  key("Delete", ctrl);
  expect(active()).toEqual(["t","o"]);
  key("Backspace");
  expect((await call()).hidden.sort()).toEqual(["o","t"]);
  expect(active()).toEqual([]);
  expect((await call()).placed).toEqual(["u","s"]);
  expect(find("[data-list=o]")).toBeTruthy();
  expect(find("#summary").textContent).toBe("문제 1건");
  key("z", ctrl);
  expect(active()).toEqual(["t","o"]);
  expect((await call()).board.positions).toEqual(positions);
  expect(ipc.mock.calls.every(([name]) => ["choose_folder", "refresh_folder", "save_personal", "set_app_zoom"].includes(name))).toBe(true);
});

test("F07 CLI group set and hide validate every ID before any edit and expose both selections", async () => {
  const call = await start();
  const result = await call("selection.set", { ids: ["t","o"], claims: ["b","c"] });
  expect(result).toMatchObject({ selected: ["t","o"], representative: "o", marks: ["b","c"], mark: "c" });
  expect(active()).toEqual(["t","o"]);
  for (const [cmd, args] of [
    ["selection.set", { ids: ["u","absent"] }], ["node.hide", { ids: ["o","absent"] }],
    ["selection.set", { ids: ["s"], claims: ["t"] }], ["claim.highlight", { ids: ["b","u"] }],
  ]) await expect(call(cmd, args)).rejects.toThrow("TARGET_CHANGED");
  expect((await call()).selected).toEqual(["t","o"]);
  expect((await call()).hidden).toEqual([]);
  await call("node.hide", { id: "o" });
  expect((await call()).selected).toEqual(["t"]);
  await call("claim.highlight", { ids: ["b","m"] });
  expect(marked("rule")).toEqual(["b","m"]);
  await call("selection.set", { ids: [] });
  expect((await call()).marks).toEqual([]);
  await call("selection.set", { id: "o" });
  expect(active()).toEqual(["o"]);
  expect(find("#help-sheet").textContent).toMatch(/Ctrl.*Shift/s);
});

test("F07 refresh and restart keep selections by ID but reject collisions and removed claims", async () => {
  const call = await start();
  click(card("o"), shift);
  click(label("c"));
  click(label("m"), ctrl);
  await workspace.flushPersonal();
  const sheet = saved().at(-1);
  expect(sheet.selection.nodes).toEqual(["t","o"]);
  const renamed = docs.map((d) => d.id === "o" ? { ...d, name: "새 발전기", file: "new.md" } : d);
  await call.refresh(renamed);
  expect(title()).toBe("새 발전기 - 선택 2개");
  expect(marked("mark")).toEqual(["c","m"]);
  const other = await start(sheet, renamed);
  expect(active()).toEqual(["t","o"]);
  expect(marked("mark")).toEqual(["c","m"]);
  const conflict = { ...nodes[1], conflict: true };
  await other.refresh([...docs.filter((d) => !["o", "c"].includes(d.id)), conflict, { ...conflict, file: "copy.md" }]);
  expect(active()).toEqual(["t"]);
  expect(marked("mark")).toEqual(["m"]);
  expect(card("o")).toBeNull();
  expect(title()).toBe("증기터빈");
});
