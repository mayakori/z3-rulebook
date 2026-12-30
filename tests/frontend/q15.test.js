import { afterEach, expect, test, vi } from "vitest";
import { mount, find } from "./fixture.js";

const ipc = mount("workspace.html", "main");
const { flushPersonal } = await import("../../src/workspace.js");
const all = (s) => Array.from(document.querySelectorAll(s));
const node = (id) => ({
  id,
  kind: "node",
  name: id,
  category: "설비",
  nodes: [],
  notes: [],
  file: id + ".md",
});
const docs = [
  node("t"),
  node("o"),
  node("u"),
  { ...node("c"), kind: "relation", nodes: ["t", "o"], text: "상한" },
];
const press = (target, key, opts = {}) =>
  target.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...opts }));
const board = find("#rg-board");
const dbl = (id) =>
  find(`[data-el="${id}"] .rg-node`).dispatchEvent(
    new MouseEvent("dblclick", { bubbles: true, button: 0 }),
  );
const saves = (key) =>
  ipc.mock.calls
    .filter(([c, x]) => c === "save_personal" && x.change[key])
    .map(([, x]) => x.change[key]);
const visit = (id, at) => ({ id, at });
const list = () => all("[data-visit-id]").map((b) => b.dataset.visitId);
const state = () => all("[data-sheet-index]").map((b) => b.textContent);
const open = async (personal = {}, extra = {}) => {
  const project = crypto.randomUUID();
  const data = {
    project,
    folder: "발전",
    docs,
    revision: 1,
    watching: true,
    warnings: [],
    report: { issues: [], checks: {}, state: "none", message: "없음" },
    personal: { appZoom: 200, ...personal },
    ...extra,
  };
  ipc.mockImplementation(async (name) => (name === "choose_folder" ? data : null));
  find("#choose").click();
  await vi.waitFor(() => expect(find("#choose").disabled).toBe(false));
  return project;
};
afterEach(async () => {
  await flushPersonal();
  window.dispatchEvent(new Event("blur"));
});
test("Q15 recent Ctrl+A cannot select hidden nodes for a later Ctrl+D", async () => {
  await open({ visits: { version: 1, paused: false, items: [visit("c", 100)] } });
  find("[data-list=t]").click();
  find("#recent-tab").click();
  const recent = find("[data-visit-id=c]");
  recent.focus();
  const unconsumed = press(recent, "a", { ctrlKey: true });
  press(recent, "b", { ctrlKey: true });
  expect(document.activeElement).toBe(board);
  press(board, "b", { ctrlKey: true });
  expect(find("#recent-tab").getAttribute("aria-selected")).toBe("true");
  press(board, "d", { ctrlKey: true });
  find("#favorites-tab").click();
  expect(all("[data-pin-id]").map(el => el.dataset.pinId)).toEqual(["t"]);
  expect(unconsumed).toBe(true);
  expect(find("#list-select").getAttribute("aria-pressed")).toBe("false");
});

test("Q15 recent visits share tabs without mutating favorites or the graph", async () => {
  await open({
    pins: {
      version: 1,
      folders: [],
      items: [{ kind: "node", id: "t", name: "t", file: "t.md", folder: "" }],
    },
    visits: { version: 1, paused: false, items: [visit("c", 100), visit("gone", 50)] },
  });
  find("#favorites-tab").click();
  press(find("#favorites-tab"), "ArrowRight");
  expect(find("#recent-tab")?.getAttribute("aria-selected")).toBe("true");
  expect(list()).toEqual(["c", "gone"]);
  expect(find("[data-visit-id=gone]").disabled).toBe(true);
  find("[data-visit-id=c]").click();
  expect(ipc).toHaveBeenCalledWith("open_article", expect.objectContaining({ id: "c" }));
  find("[data-visit-remove=gone]").click();
  expect(list()).toEqual(["c"]);
  press(find("#recent-tab"), "F10", {shiftKey:true});
  expect(document.activeElement).toBe(find("#recent-pause"));
  press(find("#recent-pause"), "b", {ctrlKey:true});
  expect(find("#library").hidden).toBe(false);
  find("#recent-pause").click();
  await flushPersonal();
  expect(saves("visits").at(-1)).toEqual({ version: 1, paused: true, items: [visit("c", 100)] });
  expect(saves("pins")).toEqual([]);
  expect(all("[data-el]")).toHaveLength(0);
  press(find("#recent-tab"), "b", {ctrlKey:true});
  expect(find("#library").hidden).toBe(true);
  press(board, "b", {ctrlKey:true});
  expect(find("#library").hidden).toBe(false);
  expect(find("#recent-tab").getAttribute("aria-selected")).toBe("true");
  expect(list()).toEqual(["c"]);
  find("#favorites-tab").click();
  expect(find("[data-pin-id=t]")).toBeTruthy();
  press(find("#favorites-tab"), "Home");
  expect(find("#elements-tab").getAttribute("aria-selected")).toBe("true");
});
test("Q15 a warning-only refresh keeps focus on the same recent entry", async () => {
  const project = await open({ visits: { version: 1, paused: false, items: [visit("c", 500)] } });
  find("#recent-tab").click();
  const row = find("[data-visit-id=c]");
  row.focus();
  ipc.mockImplementation(async (name) => name === "refresh_folder" ? {
    project, folder: "발전", docs, revision: 2, watching: true, warnings: ["원본 확인"],
    report: { issues: [], checks: {}, state: "none", message: "없음" },
    personal: { appZoom: 200 },
  } : null);
  window.dispatchEvent(new Event("focus"));
  await vi.waitFor(() => expect(find("#warnings").hidden).toBe(false));
  expect(find("[data-visit-id=c]") === row).toBe(true);
  expect(document.activeElement === row).toBe(true);
  expect(saves("visits")).toEqual([]);
});
test("Q15 recent tab starts with visits and manages the list without a second header", async () => {
  await open({visits:{version:1,paused:false,items:[visit("c",Date.now())]}});
  const tab = find("#recent-tab");
  tab.click();
  expect(find("#recent-panel > h2, #recent-more, #recent-count")).toBeNull();
  expect(find("#recent-rows").firstElementChild.querySelector("[data-visit-id=c]")).toBeTruthy();
  expect(tab.title).toContain("1건");
  expect(find("#recent-menu").hidden).toBe(true);
  press(tab, "ContextMenu");
  expect(find("#recent-menu").hidden).toBe(false);
  press(find("#recent-pause"), "Escape");
  expect(find("#recent-menu").hidden).toBe(true);
  expect(document.activeElement).toBe(tab);
  press(tab, "F10", {shiftKey:true});
  find("#favorites-tab").click();
  expect(find("#recent-menu").hidden).toBe(true);
  expect(saves("visits")).toEqual([]);
});
test("Q15 tabs restore independent repeated sheets and leave single clicks out of history", async () => {
  await open();
  find("[data-list=t]").click();
  expect(state()).toEqual(["노드 뷰"]);
  dbl("t");
  dbl("o");
  dbl("t");
  expect(state()).toEqual(["노드 뷰", "t", "o", "t"]);
  expect(
    all("[data-el]")
      .map((el) => el.dataset.el)
      .sort(),
  ).toEqual(["o", "t"]);
  find("[data-sheet-index='1']").click();
  expect(state()).toEqual(["노드 뷰", "t"]);
  press(board, "ArrowLeft", { altKey: true });
  expect(state()).toHaveLength(4);
  find("[data-list=u]").click();
  press(board, "ArrowRight", { altKey: true });
  expect(state()).toHaveLength(2);
  expect(find("[data-el=u]")).toBeNull();
  find("#sheet-new").click();
  expect(state()).toEqual(["노드 뷰"]);
  expect(find("#visit-back").disabled).toBe(true);
  all("[data-work-tab]")[0].click();
  expect(state()).toHaveLength(2);
  await flushPersonal();
  const workspace = saves("workspace").at(-1);
  await open({ workspace });
  expect(state()).toEqual(["노드 뷰", "t"]);
  expect(all("[data-work-tab]")).toHaveLength(2);
  expect(find("#visit-back").disabled).toBe(true);
  expect(saves("visits")).toEqual([]);
});
test("Q15 orders only direct reads, caps at 200 and respects paused and deleted history", async () => {
  const { recordVisit } = await import("../../src/recent.js");
  const original = {
    version: 1,
    paused: false,
    items: Array.from({ length: 200 }, (_, i) => visit("old" + i, 500 - i)),
  };
  const first = recordVisit(original, "c", 600);
  expect(first.items).toHaveLength(200);
  expect(first.items.at(-1).id).toBe("old198");
  const second = recordVisit(first, "old5", 601);
  expect(second.items.slice(0, 2)).toEqual([visit("old5", 601), visit("c", 600)]);
  expect(second.items.filter((v) => v.id === "old5")).toHaveLength(1);
  expect(recordVisit({ ...first, paused: true }, "o", 700).items).toEqual(first.items);
  expect(original.items[0].id).toBe("old0");
});
test("Q15 pointer navigation keeps complete tab snapshots and returns to the opener", async () => {
  await open({ visits: { version: 1, paused: false, items: [visit("c", 500)] } });
  find("[data-list=t]").click();
  dbl("t");
  const mouse = (button) => {
    const e = new MouseEvent("mousedown", { button, cancelable: true, bubbles: true });
    board.dispatchEvent(e);
    expect(e.defaultPrevented).toBe(true);
  };
  mouse(3);
  expect(state()).toEqual(["노드 뷰"]);
  mouse(4);
  expect(state()).toEqual(["노드 뷰", "t"]);
  find("#recent-tab").click();
  const row = find("[data-visit-id=c]");
  row.focus();
  press(row, "d", { ctrlKey: true });
  await flushPersonal();
  expect(saves("pins")).toEqual([]);
  ipc.mockResolvedValueOnce("reader-child");
  row.click();
  await vi.waitFor(() =>
    expect(ipc).toHaveBeenCalledWith("open_article", expect.objectContaining({ id: "c" })),
  );
  await flushPersonal();
  find("#sheet-new").click();
  await flushPersonal();
  for (const saved of saves("workspace")) {
    for (const path of saved.navigation?.tabs || []) {
      for (const step of path) expect(step.view?.version).toBe(1);
    }
  }
  window.dispatchEvent(new CustomEvent("rulegraph-return", { detail: "reader-child" }));
  expect(state()).toEqual(["노드 뷰", "t"]);
  expect(document.activeElement).toBe(row);
  find("[data-visit-remove=c]").click();
  window.dispatchEvent(new CustomEvent("rulegraph-return", { detail: "reader-child" }));
  expect(document.activeElement).toBe(find("#recent-tab"));
});
test("Q15 uncertain documents and clearing preserve unconfirmed visits", async () => {
  const original = globalThis.BroadcastChannel;
  let visits;
  globalThis.BroadcastChannel = class {
    constructor(name) {
      if (name.startsWith("rulegraph.visits.")) visits = this;
    }
    postMessage() {}
    close() {}
  };
  const modal = find("#recent-confirm");
  modal.showModal = function () {
    this.open = true;
  };
  modal.close = function () {
    this.open = false;
  };
  try {
    await open(
      { visits: { version: 1, paused: false, items: [visit("c", 100), visit("gone", 20)] } },
      { warnings: ["일부 문서를 읽지 못했습니다."], incompleteScan: true },
    );
    find("#recent-tab").click();
    expect(find("[data-visit-id=gone] small").textContent).toBe("확인 필요");
    expect(find("[data-visit-id=gone]").disabled).toBe(true);
    const prompt = () => {
      find("#recent-tab").dispatchEvent(new MouseEvent("contextmenu",{bubbles:true,cancelable:true}));
      expect(find("#recent-menu").hidden).toBe(false);
      find("#recent-erase").click();
    };
    prompt();
    expect(find("#recent-dialog-title").textContent).toContain("2건");
    find("#recent-cancel").click();
    expect(list()).toEqual(["c", "gone"]);
    prompt();
    visits.onmessage({ data: { type: "visit", id: "t" } });
    visits.onmessage({ data: { type: "visit", id: "c" } });
    find("#recent-clear").click();
    expect(list()).toEqual(["c", "t"]);
    prompt();
    find("#recent-clear").click();
    expect(list()).toEqual([]);
    await flushPersonal();
    expect(saves("visits").at(-1).items).toEqual([]);
    expect(saves("pins")).toEqual([]);
  } finally {
    globalThis.BroadcastChannel = original;
    delete modal.showModal;
    delete modal.close;
  }
});
test("Q15 a reader pins across folder polls only for an unchanged document and origin", async () => {
  const original = globalThis.BroadcastChannel;
  let channel;
  const messages = [];
  globalThis.BroadcastChannel = class {
    constructor(name) {
      if (name.startsWith("rulegraph.favorites.")) channel = this;
    }
    postMessage(msg) {
      messages.push(msg);
    }
    close() {}
  };
  try {
    const documentVersions = { c: "claim-version", sim: "note-version" };
    const reading = [
      ...docs.slice(0, 3),
      { ...docs[3], notes: ["sim"] },
      { ...node("sim"), kind: "note" },
    ];
    await open({}, { revision: 5, docs: reading, documentVersions });
    find("#favorites-tab").click();
    const item = {
      kind: "position",
      origin: "c",
      id: "sim",
      point: { line: 15, column: 62, left: "터빈", right: "출력" },
    };
    const toggle = (revision, sourceVersion, originVersion) =>
      channel.onmessage({
        data: {
          label: "reader-a",
          type: "toggle",
          revision,
          sourceVersion,
          originVersion,
          item,
        },
      });
    toggle(4, "note-version", "claim-version");
    expect(messages.at(-1).type).toBe("error");
    expect(find("[data-pin-kind=position]")).toBeNull();
    toggle(5, "note-version", "claim-version");
    expect(find("[data-pin-kind=position]")?.dataset.pinId).toBe("sim");
    toggle(4, "edited", "claim-version");
    expect(messages.at(-1).type).toBe("error");
    toggle(5, "edited", "claim-version");
    expect(messages.at(-1).type).toBe("error");
    toggle(5, "note-version", "edited");
    expect(messages.at(-1).type).toBe("error");
    toggle(6, "note-version", "edited");
    expect(messages.at(-1).type).toBe("error");
    toggle(4);
    expect(messages.at(-1).type).toBe("error");
    toggle(5);
    expect(messages.at(-1).type).toBe("error");
    expect(find("[data-pin-kind=position]")?.dataset.pinId).toBe("sim");
    toggle(6, "note-version", "claim-version");
    expect(messages.at(-1).type).toBe("error");
    expect(find("[data-pin-kind=position]")?.dataset.pinId).toBe("sim");
    toggle(5, "note-version", "claim-version");
    expect(find("[data-pin-kind=position]")).toBeNull();
    await flushPersonal();
    expect(saves("pins").at(-1).items).toEqual([]);
  } finally {
    globalThis.BroadcastChannel = original;
  }
});
test("Q15 offscreen undo preserves hidden and missing positions", async () => {
  const { graphHistory } = await import("../../src/graph-history.js");
  const { snapshotSheet } = await import("../../src/personal.js");
  const state = {
    placed: new Set(["o"]),
    hidden: new Set(["t"]),
    missing: new Map(),
    folded: new Set(),
    selected: "o",
    mark: null,
    expanded: new Set(),
    companions: new Set(),
  };
  const index = { byId: new Map(docs.map((d) => [d.id, d])) };
  const before = {
    positions: [["o", { x: 12, y: 10 }]],
    labels: [],
    camera: { x: 0, y: 0, z: 1 },
    fitted: false,
  };
  const after = { ...before, positions: [["o", { x: 54, y: 42 }]] };
  const home = {
    view: snapshotSheet(
      state,
      after,
      {
        placed: ["gone"],
        board: {
          positions: [
            ["t", { x: 822, y: -10 }],
            ["gone", { x: -822, y: 10 }],
          ],
        },
      },
      index,
    ),
  };
  let page = home;
  const actions = new Map(),
    noDrag = { dragging: () => false };
  const history = graphHistory({
    commands: { register: (d) => actions.set(d.id, d) },
    graph: { ...noDrag, snapshot: () => after },
    list: noDrag,
    current: () => ({ state, index, page }),
    render() {},
  });
  history.record(history.snapshot(before));
  page = { center: "o" };
  for (const [id, pos] of [
    ["undo", before],
    ["redo", after],
  ]) {
    actions.get("graph." + id).run();
    const positions = new Map(home.view.board.positions);
    expect(positions.get("o")).toEqual(pos.positions[0][1]);
    expect(positions.get("t")).toEqual({ x: 822, y: -10 });
    expect(positions.get("gone")).toEqual({ x: -822, y: 10 });
    expect(home.view.placed).toContain("gone");
  }
});
test("Q15 pan and wheel use 256 undo steps independently of sheet navigation", async () => {
  const { graphHistory } = await import("../../src/graph-history.js");
  const actions = new Map(),
    calls = [];
  const noDrag = { dragging: () => false };
  const history = graphHistory({
    commands: { register: (d) => actions.set(d.id, d) },
    graph: { ...noDrag, restoreCamera: (v) => calls.push(v) },
    list: noDrag,
    current: () => ({ state: {} }),
    render() {},
  });
  const c = (x) => ({ x, y: 0, z: 1 });
  for (let i = 0; i < 300; i++) history.camera(c(i), c(i + 1));
  history.camera(c(300), c(301), true, 1000);
  history.camera(c(301), c(302), true, 1100);
  const undo = actions.get("graph.undo");
  const ctx = { rulesView: true, boardFocused: true };
  for (let i = 0; i < 256; i++) {
    expect(undo.enabled(ctx)).toBeTruthy();
    undo.run();
  }
  expect(calls[0]).toEqual(c(300));
  expect(calls.at(-1)).toEqual(c(45));
  expect(undo.enabled(ctx)).toBeFalsy();
});
