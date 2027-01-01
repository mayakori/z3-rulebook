import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { mountPage, find } from "./page-fixture.js";

const ipc = mountPage("workspace.html", "main");
let flushPersonal, control, board;
const all = (s) => [...document.querySelectorAll(s)];
const key = (el, k, flags = { ctrlKey: true }) =>
  el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...flags }));
const button = (id) => find('[data-list="' + id + '"]');
const pin = (id) => find('[data-pin-id="' + id + '"]');
const ids = () => all("[data-pin-id]").map((b) => b.dataset.pinId);
const click = (b, opts) => b.dispatchEvent(new MouseEvent("click", { bubbles: true, ...opts }));
const doc = (id, name) => ({
  id,
  name,
  kind: "node",
  category: "설비",
  nodes: [],
  notes: [],
  file: id + ".md",
});
const docs = [
  doc("a", "가"),
  doc("b", "나"),
  doc("d", "다"),
  { ...doc("c", "출력 상한"), kind: "relation", nodes: ["a", "b"], text: "조건" },
];
const pointer = (target, event, x, y, button = 0) =>
  target.dispatchEvent(
    new PointerEvent("pointer" + event, {
      bubbles: true,
      cancelable: true,
      button,
      isPrimary: true,
      pointerId: 8,
      clientX: x,
      clientY: y,
    }),
  );
const pinData = (items, folders = []) => ({ version: 1, folders, items });
const basic = (id, kind = "node", folder = "") => ({ id, name: id, kind, folder });
async function open(pins = null, source = docs, pinsReadOnly = false, report) {
  const data = {
    project: crypto.randomUUID(),
    folder: "발전",
    revision: 1,
    watching: true,
    warnings: [],
    docs: source,
    report: report ?? { issues: [], checks: {}, state: "none", message: "없음" },
    personal: { appZoom: 200, pins, pinsReadOnly },
  };
  ipc.mockImplementation(async (name) => (name === "choose_folder" ? data : null));
  find("#choose").click();
  await vi.waitFor(() => expect(find("#choose").disabled).toBe(false));
  return data;
}
const toggle = () => key(board, "d");
test("Q14 deferred reader relocation updates the original pin without changing its folder", async () => {
  let channel;
  const calls = [];
  const Previous = globalThis.BroadcastChannel;
  globalThis.BroadcastChannel = class {
    constructor(name) {
      if (name.startsWith("rulegraph.favorites.")) channel = this;
    }
    close() {}
    postMessage(msg) {
      calls.push(msg);
    }
  };
  try {
    const point = { line: 7, column: 1, left: "", right: "증기터빈" };
    const item = { ...basic("c", "position", "f"), origin: "c", point };
    await open(pinData([item], [{ id: "f", parent: "", name: "설비", collapsed: false }]));
    ipc.mockImplementation(async (cmd) => (cmd === "open_article" ? "reader-target" : null));
    fav();
    pin("c").click();
    await vi.waitFor(() => expect(calls.at(-1)?.type).toBe("locate"));
    const moved = { ...point, line: 15, column: 4, left: "고압 " };
    const send = (args) => channel.onmessage({ data: { label: "reader-target", revision: 1, ...args } });
    send({ type: "ready", revision: 0 });
    expect(calls.at(-1)).toMatchObject({
      type: "state",
      label: "reader-target",
      revision: 1,
      readOnly: false,
      keys: [JSON.stringify(["position", "c", 7, 1])],
    });
    send({ type: "toggle", revision: 0, item });
    expect(calls.at(-1)).toMatchObject({ type: "error", label: "reader-target" });
    expect(ids()).toEqual(["c"]);
    send({ type: "ready" });
    expect(calls.at(-1)).toMatchObject({ type: "locate", item: { id: "c", point } });
    send({ type: "located", point: moved, label: "reader-other" });
    expect(pin("c").textContent).toContain("7행");
    find("#choose").disabled = true;
    send({ type: "located", point: moved });
    expect(pin("c").textContent).toContain("7행");
    find("#choose").disabled = false;
    await vi.waitFor(() => expect(pin("c").textContent).toContain("15행 4열"));
    expect(pin("c").closest("[data-section]").dataset.section).toBe("f");
    const latest = () => calls.findLast((m) => m.type === "state").pinRevision;
    const oldRequest = { type: "unpin", item: { ...item, point: moved }, pinRevision: latest() };
    send({ type: "toggle", item: { ...item, point: moved } });
    expect(ids()).toEqual([]);
    const receipt = calls.findLast(m=>m.type==="record");
    expect(receipt.label).toBe("reader-target");
    send(oldRequest);
    expect(ids()).toEqual([]);
    key(board, "z");
    expect(ids()).toEqual([]);
    send({ type: "undo", token: receipt.token });
    expect(pin("c").textContent).toContain("15행 4열");
    send(oldRequest);
    expect(ids()).toEqual(["c"]);
    expect(pin("c").closest("[data-section]").dataset.section).toBe("f");
    send({ ...oldRequest, pinRevision: latest() });
    expect(ids()).toEqual([]);
    send({ type: "toggle", item: oldRequest.item });
    send(oldRequest);
    expect(ids()).toEqual(["c"]);
  } finally {
    globalThis.BroadcastChannel = Previous;
  }
});
test("Q14 a slow favorites redraw cannot turn a library drag into a click", () => {
  const lib = find("#rg-lib");
  lib.setPointerCapture = () => {};
  lib.hasPointerCapture = () => false;
  lib.getBoundingClientRect = () => new DOMRect(0, 50, 180, 400);
  find("#rg-lib .rg-group").getBoundingClientRect = () => new DOMRect(0, 50, 180, 140);
  all("#rg-lib .rg-lib-row").forEach((row, i) => {
    row.getBoundingClientRect = () => new DOMRect(0, 75 + 35 * i, 180, 35);
  });
  const clock = vi.spyOn(performance, "now").mockReturnValue(100);
  try {
    pointer(button("d"), "down", 60, 160);
    pointer(window, "move", 60, 83);
    pointer(window, "up", 60, 83);
    clock.mockReturnValue(800);
    click(button("d"), { detail: 1 });
    expect(all("[data-el]")).toHaveLength(0);
    pointer(button("d"), "down", 60, 83);
    pointer(window, "up", 60, 83);
    click(button("d"), { detail: 1 });
    expect(find("[data-el=d]")).toBeTruthy();
  } finally {
    clock.mockRestore();
  }
});
test("Q14 compact tabs retain a single element heading and keep both source controls accessible", async () => {
  await open(pinData([basic("a", "node", "f")], [
    { id: "p", parent: "", name: "설비", collapsed: false },
    { id: "f", parent: "p", name: "발전", collapsed: false },
  ]));
  expect(find("#library > h2")).toBeNull();
  expect(all("#rg-lib [data-list]")).toHaveLength(3);
  expect(find("#elements-tab").textContent).toBe("요소");
  expect(find("#favorites-tab").textContent).toBe("즐겨찾기");
  expect(find("#library .rg-qty, #count, #favorite-count")).toBeNull();
  expect(find("#library .library-toolbar #list-select")).toBeTruthy();
  expect(find("#library .filter, #find, #library input[type=search]")).toBeNull();
  key(find("#list-select"),"f");
  expect(find("#command-palette").dataset.mode).toBe("find");
  expect(document.activeElement).toBe(find("#palette-query"));
  key(find("#palette-query"),"Escape",{});
  find("#favorites-tab").click();
  expect(find("#favorites-tab").getAttribute("aria-selected")).toBe("true");
  expect(find("#favorite-panel > h2")).toBeNull();
  expect(find("#favorite-new")).toBeNull();
  expect(all("#library-nav button:not([role=tab])")).toHaveLength(0);
  expect(find("#favorites-tab").title).toBe("즐겨찾기");
  expect(find("#favorite-list .rg-qty")).toBeNull();
  expect(find("[data-pin-folder=f]").textContent).toBe("발전");
  expect(ids()).toEqual(["a"]);
  find("[data-pin-folder=p]").click();
  expect(ids()).toEqual([]);
  find("[data-pin-folder=p]").click();
  expect(ids()).toEqual(["a"]);
  find("#elements-tab").click();
  expect(find("#elements-tab").getAttribute("aria-selected")).toBe("true");
});
const fav = () => find("#favorites-tab").click();
beforeEach(async () => {
  ({ flushPersonal, control } = await import("../../src/workspace.js"));
  board = find("#rg-board");
  await open();
});
afterEach(async () => {
  window.dispatchEvent(new Event("blur"));
  await flushPersonal();
});

test("Q14 three tabs use actual text fit and keep both list names when space is tight", async () => {
  const { fitLibraryTabs } = await import("../../src/library-tabs.js");
  const strip = find("#library-tabs");
  const names = all("#library-tabs [role=tab] span");
  expect(names.map((el) => el.textContent)).toEqual(["요소", "즐겨찾기", "최근 방문"]);
  const title = names[1];
  let space = 44;
  Object.defineProperty(title, "clientWidth", { configurable: true, get: () => space });
  Object.defineProperty(title, "scrollWidth", { configurable: true, value: 45 });
  try {
    fitLibraryTabs(strip);
    expect(strip.classList.contains("compact-recent")).toBe(true);
    expect(find("#recent-tab").getAttribute("aria-label")).toBe("최근 방문");
    expect(find("#favorites-tab svg, #elements-tab svg")).toBeNull();
    space = 45;
    fitLibraryTabs(strip);
    expect(strip.classList.contains("compact-recent")).toBe(false);
  } finally {
    delete title.clientWidth;
    delete title.scrollWidth;
    strip.classList.remove("compact-recent");
  }
});

test("Q14 the favorites tab menu can create the first folder without a toolbar button", async () => {
  const tab = find("#favorites-tab");
  expect(find("#favorite-new")).toBeNull();
  tab.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
  expect(tab.getAttribute("aria-selected")).toBe("true");
  find("[data-graph-action=new-folder]").click();
  expect(document.activeElement).toBe(find("#favorite-title"));
  find("#favorite-title").value = "발전";
  find("#favorite-form").dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  expect(find("#favorite-list > [data-section] [data-pin-folder]").textContent).toBe("발전");
  key(tab, "F10", { shiftKey: true });
  expect(find("[data-graph-action=new-folder]")).toBeTruthy();
  key(document.activeElement, "Escape", {});
  await open(pinData([]), docs, true);
  tab.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
  expect(find("[data-graph-action=new-folder]")).toBeNull();
});

test("Q14 favorites follow active violations without marking related evidence or lost positions", async () => {
  const source = [
    ...docs.slice(0, 3),
    { ...docs[3], notes: ["guide"] },
    { ...docs[3], id: "other", nodes: ["d"], notes: ["guide"] },
    { ...doc("guide", "설명"), kind: "note" },
  ];
  const location = (origin, line) => ({
    ...basic("guide", "position"),
    origin,
    point: { line, column: 1, left: "", right: "출력" },
  });
  const pins = pinData([
    basic("a"),
    basic("d"),
    basic("c", "relation"),
    basic("other", "relation"),
    location("c", 8),
    location("other", 9),
    { ...location("c", 11), lost: true },
  ]);
  // Start with current metadata so opening the project needs no name/path repair.
  for (const entry of pins.items) {
    const doc = source.find((d) => d.id === entry.id);
    Object.assign(entry, { name: doc.name, file: doc.file });
  }
  const report = {
    state: "complete",
    checks: {},
    message: "제약 위반 1건",
    issues: [{ kind: "violation", targets: ["c"], related: ["other"], message: "상한" }],
  };
  const data = await open(pins, source, false, report);
  fav();
  const flags = () =>
    all(".favorite-row .flag.bad").map((el) => el.closest("[data-pin-id]").dataset.pinId);
  const before = ids();
  expect(flags()).toEqual(["a", "c", "guide"]);
  expect(pin("a").querySelector(".flag").title).toBe(button("a").querySelector(".flag").title);
  expect(pin("c").getAttribute("aria-label")).toContain("제약 위반");
  expect(pin("guide").title).toContain("제약 위반");
  expect(pin("other").querySelector(".flag")).toBeNull();
  const refresh = (revision, next) => {
    ipc.mockImplementation(async (cmd) =>
      cmd === "refresh_folder" ? { ...data, revision, report: next } : null,
    );
    window.dispatchEvent(new Event("focus"));
  };
  refresh(2, { ...report, state: "pending", issues: [] });
  await vi.waitFor(() => expect(flags()).toEqual([]));
  expect(pin("c").title).not.toContain("제약 위반");
  refresh(3, { ...report, issues: [{ kind: "self_conflict", targets: ["other"], related: [] }] });
  await vi.waitFor(() => expect(flags()).toEqual(["d", "other", "guide"]));
  expect(pin("other").title).toContain("명제 자체 모순");
  expect(ids()).toEqual(before);
  expect(
    ipc.mock.calls.filter(([cmd, args]) => cmd === "save_personal" && args.change.pins),
  ).toHaveLength(0);
});

test("Q14 lists and claims have no star or menu add and a shortcut can remove a focused position", async () => {
  const menu = (el) =>
    el.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
  button("a").click();
  expect(find("#library .pin-star, #rg-inspect .pin-star, [data-star], #favorites-tab svg")).toBeNull();
  menu(button("a"));
  expect(find("[data-graph-action=favorite]")).toBeNull();
  menu(find("[data-rule=c]"));
  expect(find("[data-graph-action=favorite]")).toBeNull();
  expect(find("[data-graph-action=codex]")).toBeTruthy();
  key(document.activeElement,"Escape",{});
  toggle();
  menu(button("a"));
  const remove = find("[data-graph-action=favorite]");
  expect(remove.textContent).toContain("해제");
  remove.click();
  fav();
  expect(ids()).toEqual([]);
  expect(find("#favorite-list .hint").textContent).toContain("Ctrl+D");
  expect(find("#favorite-list .hint").textContent).not.toContain("☆");
  const item = {
    ...basic("c", "position"),
    origin: "c",
    point: { line: 7, column: 1, left: "", right: "조건" },
  };
  await open(pinData([basic("a"), item]));
  fav();
  expect(find("#library .pin-star, [data-unpin]")).toBeNull();
  pin("c").focus();
  key(pin("c"), "d");
  expect(ids()).toEqual(["a"]);
  key(board, "z");
  expect(ids()).toEqual(["a", "c"]);
});

test("Q14 narrow list labels keep full names and separate file paths in both tabs", async () => {
  const name = '석유 발전기 "증설" <예비> · 2호기';
  const category = "발전과 저장 설비";
  const source = ["a", "b"].map((id) => ({
    ...doc(id, name),
    category,
    file: id + "/시설/세부 원문.md",
  }));
  await open(pinData([basic("a")]), source);
  const checkLabel = (el) => {
    expect(el.querySelector(".entry-title")?.textContent).toBe(name);
    expect(el.querySelector(".entry-name small")?.textContent).toBe(source[0].file);
  };
  checkLabel(button("a"));
  expect(button("a").title).toBe(source[0].file);
  expect(button("a").querySelector(".entry-title").title).toContain(name);
  expect(button("a").querySelector(".entry-title").title).toContain(category);
  expect(find("[data-group]").title).toBe(category);
  fav();
  checkLabel(pin("a"));
  expect(pin("a").title).toContain(name);
  expect(pin("a").title).toContain(source[0].file);
  expect(ids()).toEqual(["a"]);
});

test("Q14 a hidden library never captures the board favorite shortcut", () => {
  button("a").click();
  click(button("d"), { ctrlKey: true });
  expect(button("d").getAttribute("aria-pressed")).toBe("true");
  key(board, "b");
  expect(find("#library").hidden).toBe(true);
  toggle();
  key(board, "b");
  expect(button("d").getAttribute("aria-pressed")).toBe("true");
  fav();
  expect(ids()).toEqual(["a"]);
});

test("Q14 the same footer survives pinning, saving, unpinning and feedback expiry", async () => {
  const bar = find("footer");
  const feedback = find("#favorite-status");
  const check = (message) => {
    expect(bar.hidden).toBe(false);
    expect(find("footer")).toBe(bar);
    expect(bar.contains(feedback)).toBe(true);
    expect(feedback.textContent).toBe(message);
  };
  check("");
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  try {
    button("a").click();
    toggle();
    check("즐겨찾기 추가 1개");
    await flushPersonal();
    check("즐겨찾기 추가 1개");
    vi.advanceTimersByTime(1200);
    fav();
    click(pin("a"), { ctrlKey: true });
    toggle();
    await flushPersonal();
    vi.advanceTimersByTime(1000);
    check("즐겨찾기 해제 1개");
    expect(ids()).toEqual([]);
    vi.advanceTimersByTime(1100);
    check("");
    expect(find("#status").textContent).toBe("");
  } finally {
    vi.useRealTimers();
  }
});

test("Q14 partial recovery never queues a stale snapshot during folder switching", async () => {
  await open(pinData([basic("a")]), docs, true);
  fav();
  expect(pin("a").textContent).toContain("가");
  expect(find("#favorite-new")).toBeNull();
  expect(find("#favorite-form").hidden).toBe(true);
  expect(find("[data-unpin]")).toBeNull();
  pin("a").focus();
  key(pin("a"), "d");
  expect(ids()).toEqual(["a"]);
  expect(await flushPersonal()).toBe(true);
  expect(ipc.mock.calls.filter(([cmd, args]) => cmd === "save_personal" && args.change.pins)).toEqual(
    [],
  );
  await open();
  fav();
  expect(ids()).toEqual([]);
});

test("Q14 cascading relocation collisions keep every original key unique", async () => {
  const { pinKey, pointAt, reconcilePins, togglePins } = await import("../../src/favorite-model.js");
  const runs = ["aaa", "bbb", "bbb"].map((text, i) => ({ text, line: i + 1, column: 1 }));
  const original = pinData(
    runs.map((run) => ({ ...basic("c", "position"), origin: "c", point: pointAt(run, 0, runs) })),
  );
  const moved = reconcilePins(original, new Map([["c", docs.at(-1)]]), {
    c: [{ ...runs[0], line: 2 }, runs[2]],
  });
  expect(new Set(moved.items.map(pinKey)).size).toBe(3);
  expect(moved.items.every((p) => p.lost)).toBe(true);
  expect(togglePins(moved, [moved.items[0]]).items).toHaveLength(2);
});

test("Q14 replacing pins discards only outdated pin undo and redo steps", async () => {
  const data = await open();
  button("a").click();
  expect(toggle()).toBe(false);
  expect(toggle()).toBe(false);
  board.focus();
  key(board, "z");
  fav();
  expect(ids()).toEqual(["a"]);
  await flushPersonal();
  data.personal.pins = pinData([basic("b")]);
  ipc.mockImplementation(async cmd => cmd === "refresh_folder" ? data : null);
  await control({ command:"sync", project:data.project, args:{personal:true,replacePins:true} });
  fav();
  expect(ids()).toEqual(["b"]);
  board.focus();
  expect(key(board, "y")).toBe(true);
  expect(key(board, "z")).toBe(false);
  expect(find("[data-el=a]")).toBeNull();
  expect(ids()).toEqual(["b"]);
  expect(key(board, "y")).toBe(false);
  expect(find("[data-el=a]")).toBeTruthy();
  expect(ids()).toEqual(["b"]);
});
test("Q14 mixed selection adds only missing pins then removes all with one undo per gesture", async () => {
  button("a").click();
  toggle();
  find('[data-rule="c"]').click();
  expect(toggle()).toBe(false);
  fav();
  expect(ids()).toEqual(["a", "c"]);
  toggle();
  expect(ids()).toEqual([]);
  key(board, "z");
  expect(ids()).toEqual(["a", "c"]);
  key(board, "z");
  expect(ids()).toEqual(["a"]);
  key(board, "y");
  expect(ids()).toEqual(["a", "c"]);
  expect(key(find("#palette-query"), "d")).toBe(true);
  expect(key(board, "d", { ctrlKey: true, repeat: true })).toBe(true);
  expect(ids()).toEqual(["a", "c"]);
  await flushPersonal();
  const saved = ipc.mock.calls
    .filter(([cmd, args]) => cmd === "save_personal" && args.change.pins)
    .at(-1)[1].change.pins;
  await open(saved, [doc("a", "가 변경"), doc("x", "출력 상한")]);
  fav();
  expect(ids()).toEqual(["a", "c"]);
  expect(pin("a").textContent).toContain("가 변경");
  expect(pin("c").textContent).toContain("삭제됨");
  expect(pin("c").getAttribute("aria-label")).toContain("삭제됨");
});

test("Q14 list picks follow library order and moving a favorite never reorders sources", () => {
  click(button("d"), { ctrlKey: true });
  click(button("a"), { ctrlKey: true });
  key(button("a"), "d");
  fav();
  expect(ids()).toEqual(["a", "d"]);
  key(pin("d"), "ArrowUp", { altKey: true });
  expect(ids()).toEqual(["d", "a"]);
  expect(all("[data-list]").map((b) => b.dataset.list)).toEqual(["a", "b", "d"]);
  key(pin("d"), "z");
  expect(ids()).toEqual(["a", "d"]);
  expect(all(".rg-node")).toHaveLength(0);
});

test("Q14 folder hierarchy preserves children and rejects duplicate siblings", async () => {
  const { folderEdit, emptyPins } = await import("../../src/favorite-model.js");
  let s = folderEdit(emptyPins(), { op: "create", id: "p", name: "설비", parent: "" });
  s = folderEdit(s, { op: "create", id: "k", name: "출력", parent: "p" });
  expect(() => folderEdit(s, { op: "create", id: "dup", name: "출력", parent: "p" })).toThrow();
  s.items = [{ id: "a", kind: "node", name: "가", folder: "p" }];
  const next = folderEdit(s, { op: "dissolve", id: "p" });
  expect(next.items[0].folder).toBe("");
  expect(next.folders).toMatchObject([{ id: "k", parent: "" }]);
  expect(s.items[0].folder).toBe("p");
});

test("Q14 submitting the folder form creates a folder and rejects a duplicate name", async () => {
  await open(pinData([], [{id:"parent",name:"발전",parent:"",collapsed:false}]));
  fav();
  const create = () => {
    find("[data-manage=parent]").click();
    find("[data-graph-action=child]").click();
    find("#favorite-title").value = "설비";
    find("#favorite-form").dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  };
  create();
  expect(find('[data-section="parent"] [data-section] [data-pin-folder]')?.textContent).toContain("설비");
  expect(find("#favorite-form").hidden).toBe(true);
  create();
  expect(find("#favorite-form").hidden).toBe(false);
  expect(find("#favorite-form [role=alert]").textContent).toMatch(/이름/);
  key(find("#favorite-title"), "Escape", {});
  expect(find("#favorite-form").hidden).toBe(true);
});

test("Q14 anchors follow the original right side and reject ambiguous or removed text", async () => {
  const { pointAt, relocate } = await import("../../src/favorite-model.js");
  const runs = [{ line: 30, column: 1, text: "기존 증기터빈" }];
  const a = pointAt(runs[0], 3);
  expect(a).toMatchObject({ line: 30, column: 4 });
  expect(relocate(a, [{ line: 35, column: 1, text: "기존 고압 증기터빈" }])).toMatchObject({
    line: 35,
    column: 7,
  });
  expect(relocate(a, [{ line: 30, column: 1, text: "기존 설비" }])).toBeNull();
  expect(
    relocate(a, [
      { ...runs[0], line: 31 },
      { ...runs[0], line: 33 },
    ]),
  ).toBeNull();
});

test("Q14 folder placement deduplicates claims with positions and skips missing IDs", async () => {
  const { placement } = await import("../../src/favorite-model.js");
  const byId = new Map(docs.map((d) => [d.id, d]));
  const result = placement(
    [
      { id: "a", kind: "node" },
      { id: "c", kind: "relation" },
      { id: "c", origin: "c", kind: "position", point: { line: 1, column: 1 } },
      { id: "z", kind: "node" },
    ],
    byId,
  );
  expect(result).toMatchObject({ nodes: ["a", "b"], claims: ["c"], skipped: 1 });
});

test("Q14 favorite drops use the board, cancel cleanly and undo a complete folder", async () => {
  const group = { id: "f", parent: "", name: "설비", collapsed: false };
  await open(pinData([basic("a", "node", "f"), basic("c", "relation", "f"), basic("d")], [group]));
  fav();
  board.getBoundingClientRect = () => new DOMRect(200, 0, 720, 480);
  const captures = new Set(),
    tree = find("#favorite-list");
  tree.setPointerCapture = (id) => captures.add(id);
  tree.hasPointerCapture = (id) => captures.has(id);
  tree.releasePointerCapture = (id) => captures.delete(id);
  const drag = (el, cancel = false) => {
    pointer(el, "down", 25, 70);
    pointer(window, "move", 350, 140);
    if (cancel) key(window, "Escape", {});
    pointer(window, "up", 350, 140);
  };
  const cards = () =>
    all("[data-el]")
      .map((el) => el.dataset.el)
      .sort();
  drag(pin("d"), true);
  expect(cards()).toEqual([]);
  expect(captures.size).toBe(0);
  drag(pin("d"));
  expect(cards()).toEqual(["d"]);
  drag(find("[data-pin-folder=f]"));
  expect(cards()).toEqual(["a", "b", "d"]);
  expect(ids()).toEqual(["a", "c", "d"]);
  key(board, "z");
  expect(cards()).toEqual(["d"]);
});

test("Q14 canvas context wins over an unfinished library selection", () => {
  button("a").click();
  click(button("d"), { ctrlKey: true });
  board.setPointerCapture = () => {};
  board.hasPointerCapture = () => false;
  pointer(find("[data-el=b]"), "down", 260, 120, 2);
  pointer(board, "up", 260, 120, 2);
  expect(find("[data-graph-action=favorite]")).toBeNull();
  key(document.activeElement, "Escape", {});
  toggle();
  fav();
  expect(ids()).toEqual(["b"]);
});

test("Q14 a lost point cannot be erased by a normal toggle and can be repaired in place", async () => {
  let bridge;
  vi.stubGlobal(
    "BroadcastChannel",
    class {
      constructor(name) {
        if (name.startsWith("rulegraph.favorites.")) bridge = this;
      }
      close() {}
      postMessage() {}
    },
  );
  try {
    const point = { line: 7, column: 3, left: "기존", right: "터빈" };
    const item = { ...basic("c", "position", "f"), origin: "c", point };
    await open(
      pinData([{ ...item, lost: true }], [{ id: "f", parent: "", name: "설비", collapsed: false }]),
    );
    fav();
    const send = (type) =>
      bridge.onmessage({
        data: { type, item, key: JSON.stringify(["position", "c", 7, 3]), revision: 1 },
      });
    send("toggle");
    expect(pin("c")?.textContent).toContain("위치 유실");
    send("repair");
    expect(pin("c").textContent).not.toContain("위치 유실");
    expect(pin("c").closest("[data-section]").dataset.section).toBe("f");
  } finally {
    vi.unstubAllGlobals();
  }
});

test("Q14 only an identified migration moves a pin to a peer document",async()=>{
  const {pointAt,reconcilePins}=await import("../../src/favorite-model.js");
  const runs=[{line:6,column:1,text:"반복"},{line:9,column:1,text:"반복"}];
  const moved=runs.map(row=>({...row,line:row.line+3}));
  moved[0].legacyLineDelta=3;
  const owner={id:"c",kind:"relation",name:"출력 상한",notes:["x","y"],file:"c.md"};
  const docs=new Map([["c",owner],...["x","y"].map(id=>[id,{id,name:"동명 문서",kind:"note",file:id+".md"}])]);
  const original={items:[{kind:"position",id:"c",origin:"c",point:pointAt(runs[1],1,runs)},owner]};
  const uncertain=reconcilePins(original,docs,{c:[]});
  expect(uncertain.items[0]).toMatchObject({id:"c",lost:true});
  docs.set("c",{...owner,legacyNoteId:"y"});
  const updated=reconcilePins(original,docs,{c:moved});
  expect(updated.items[0]).toMatchObject({id:"y",origin:"c",file:"y.md",point:{line:12,column:2}});
  expect(updated.items[1]).toMatchObject({kind:"relation",id:"c"});
});

test("Q14 identical text keeps the chosen line while a deleted suffix cannot hijack a pin", async () => {
  const { pointAt, relocate } = await import("../../src/favorite-model.js");
  const runs = [
    { line: 4, column: 2, text: "같은 글자" },
    { line: 8, column: 1, text: "같은 글자" },
  ];
  const pin = pointAt(runs[1], 1, runs);
  expect(relocate(pin, runs)).toMatchObject({ line: 8, column: 2 });
  // A detached first tab has a different YAML line count. The body itself
  // must still match in full before using this shift for duplicate snippets.
  const moved = runs.map(r=>({...r,line:r.line+3}));
  moved[0].legacyLineDelta=3;
  expect(relocate(pin,moved)).toEqual(pointAt(moved[1],1,moved));
  expect(relocate(pin,[...moved,{line:16,column:1,text:"외부 변경"}])).toBeNull();
  const end = pointAt({ line: 1, column: 1, text: "비교한다." }, 3);
  expect(relocate(end, [{ line: 5, column: 1, text: "터빈은 회전한다." }])).toBeNull();
});
