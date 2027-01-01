import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { find, mount } from "./fixture.js";

const ipc = mount("workspace.html", "main");
const { control, flushPersonal } = await import("../../src/workspace.js");
const lib = find("#rg-lib"), board = find("#rg-board");
const all = (selector, el = document) => [...el.querySelectorAll(selector)];
const item = (id) => all("[data-list]").find((b) => b.dataset.list === id);
const group = (key) => all("[data-group]").find((b) => b.dataset.group === key);
const groups = () => all("[data-group]").map((b) => b.dataset.group);
const rows = (key) => all("[data-list]", group(key).closest("section")).map((b) => b.dataset.list);
const cards = () => all("[data-el]").map((el) => el.dataset.el).sort();
const saves = () => ipc.mock.calls.filter(([cmd]) => cmd === "save_personal").map(([, arg]) => arg);
const position = (id) => {
  const { left, top } = find('[data-el="' + id + '"]').style;
  return [parseFloat(left), parseFloat(top)];
};
const node = (id, name, category) => ({ kind: "node", id, name, category, file: id + ".md", nodes: [] });
const docs = [
  node("t", "증기터빈", "설비"), node("o", "석유 발전기", "설비"),
  node("s", "증기", "자원"), node("u", "출력 강화", "효과"),
  { id: "c", name: "출력 상한", kind: "relation", nodes: ["t", "o", "s"], text: "상한" },
  { id: "r", name: "강화", kind: "relation", nodes: ["o", "u"], text: "강화" },
];
function data(workspace = null, nodes = docs) {
  return {
    project: crypto.randomUUID(), revision: 1, folder: "발전 설비", watching: true, warnings: [],
    docs: nodes, personal: { workspace, appZoom: 200, notice: "", keybindings: [] },
    report: { state: "none", message: "결과 없음", checks: {}, issues: [] },
  };
}
async function choose(folder) {
  ipc.mockImplementation(async (cmd) => cmd === "choose_folder" ? folder : null);
  find("#choose").click();
  await vi.waitFor(() => expect(find("#choose").disabled).toBe(false));
}
function press(el, key, opts = {}) {
  const ev = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...opts });
  el.dispatchEvent(ev);
  return ev.defaultPrevented;
}
function click(el, opts = {}) {
  el.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1, ...opts }));
}
function search(value) {
  const field=find("#palette-query");
  press(board,"f",{ctrlKey:true});
  field.value=value;
  field.dispatchEvent(new Event("input"));
  expect(find("#command-palette").dataset.mode).toBe("find");
  expect(field.value).toBe(value);
  press(field,"Escape");
}
function point(type, x, y, el = window, opts = {}) {
  el.dispatchEvent(new PointerEvent(type, {
    bubbles: true, cancelable: true, button: 0, pointerId: 7, isPrimary: true,
    clientX: x, clientY: y, ...opts,
  }));
}
function start(el, x = 60, y = 150) {
  point("pointerdown", x, y, el);
}
const move = (x, y, opts) => point("pointermove", x, y, window, opts);
const end = (x, y, opts) => point("pointerup", x, y, window, opts);
const captured = new Set();
// jsdom has neither layout nor pointer capture. The list starts below its toolbar.
function layout() {
  let top = 80;
  for (const section of all(".rg-group")) {
    const y = top;
    top += 24;
    if (section.querySelector("button").ariaExpanded === "true") {
      const entries = all(".rg-lib-row", section);
      if (!entries.length) top += 20;
      for (const row of entries) {
        const r = new DOMRect(0, top, 180, 32);
        row.getBoundingClientRect = () => r;
        top += 32;
      }
    }
    const rect = new DOMRect(0, y, 180, top - y);
    section.getBoundingClientRect = () => rect;
  }
}
let folder;
beforeEach(async () => {
  captured.clear();
  for (const el of [lib, find("#rg-workbench")]) {
    el.setPointerCapture = (id) => captured.add(id);
    el.releasePointerCapture = (id) => captured.delete(id);
    el.hasPointerCapture = (id) => captured.has(id);
  }
  find("#rg-workbench").getBoundingClientRect = () => new DOMRect(0, 0, 1200, 540);
  lib.getBoundingClientRect = () => new DOMRect(0, 80, 180, 420);
  board.getBoundingClientRect = () => new DOMRect(200, 40, 720, 500);
  folder = data();
  await choose(folder);
  layout();
});
afterEach(async () => {
  window.dispatchEvent(new Event("blur"));
  await flushPersonal();
});

test("F07 the node canvas stays plain when empty zoomed and fitted", () => {
  const style = document.createElement("style");
  style.textContent = ["styles.css", "workspace.css"].map((file) =>
    readFileSync(resolve(import.meta.dirname, "../../src", file), "utf8")).join("\n");
  document.head.append(style);
  try {
    const background = () => getComputedStyle(board).backgroundImage;
    expect(getComputedStyle(find("#welcome")).backgroundImage).toContain("radial-gradient");
    expect(background()).toBe("none");
    click(item("t"));
    const fitted = find(".rg-ratio").textContent;
    find("[data-camera=in]").click();
    expect(find(".rg-ratio").textContent).toBe("115%");
    expect(background()).toBe("none");
    expect(press(board, "f")).toBe(true);
    expect(find(".rg-ratio").textContent).toBe(fitted);
    expect(background()).toBe("none");
    expect(find("[data-el=t].rg-active")).toBeTruthy();
    expect(find("[data-wire=c] path")).toBeTruthy();
  } finally {
    style.remove();
  }
});

test("F07 the plain canvas shows its dot grid only during a live Ctrl snap", () => {
  const style = document.createElement("style");
  style.textContent = ["styles.css", "workspace.css"].map((file) =>
    readFileSync(resolve(import.meta.dirname, "../../src", file), "utf8")).join("\n");
  document.head.append(style);
  const background = () => getComputedStyle(board).backgroundImage;
  const down = () => point("pointerdown", 560, 273, find("[data-el=t]"));
  for (const op of ["setPointerCapture", "releasePointerCapture", "hasPointerCapture"])
    board[op] = lib[op];
  try {
    click(item("t"), { altKey: true });
    down();
    point("pointermove", 580, 301, board);
    expect(background()).toBe("none");
    press(board, "Control", { ctrlKey: true });
    expect(background()).toContain("radial-gradient");
    expect(position("t")).toEqual([16, 32]);
    window.dispatchEvent(new KeyboardEvent("keyup", { key: "Control" }));
    expect(background()).toBe("none");
    expect(position("t")).toEqual([20, 28]);
    point("pointerup", 580, 301, board, { ctrlKey: true });
    expect(background()).toBe("none");
    expect(position("t")).toEqual([16, 32]);
    down();
    point("pointermove", 590, 320, board, { ctrlKey: true });
    expect(background()).toContain("radial-gradient");
    press(board, "Escape");
    expect(background()).toBe("none");
    expect(position("t")).toEqual([16, 32]);
  } finally {
    style.remove();
    for (const op of ["setPointerCapture", "releasePointerCapture", "hasPointerCapture"])
      delete board[op];
  }
});

test("F07 diagonal threshold shows a ghost and insertion line without a trailing click", async () => {
  start(item("t").querySelector(".entry-name"));
  move(64, 150);
  expect(find(".rg-ghost:not([hidden])")).toBeNull();
  expect(captured.size).toBe(0);
  move(63, 154);
  expect(find(".rg-ghost:not([hidden])")?.textContent).toBe("증기터빈");
  expect(captured.has(7)).toBe(true);
  expect(item("t").closest(".is-drag-source")).toBeTruthy();
  move(50, 121);
  expect(item("o").closest(".rg-lib-row").dataset.insert).toBe("before");
  end(50, 121);
  expect(rows("설비")).toEqual(["t", "o"]);
  expect(find("[data-insert],.is-drag-source,.rg-ghost:not([hidden])")).toBeNull();
  expect(captured.size).toBe(0);
  click(item("t"));
  expect(cards()).toEqual([]);
  await flushPersonal();
  expect(saves()).toHaveLength(1);
  start(item("o"));
  move(64, 150);
  end(64, 150);
  click(item("o"), { altKey: true });
  expect(cards()).toEqual(["o"]);
  expect(document.activeElement).toBe(board);
});

test("F07 folded and empty destinations accept a row and show its actual category", () => {
  group("자원").click();
  layout();
  start(item("t"));
  move(60, 175);
  expect(group("자원").closest(".rg-group").dataset.insert).toBe("inside");
  end(60, 175);
  expect(group("자원").ariaExpanded).toBe("true");
  expect(rows("자원")).toEqual(["s", "t"]);
  expect(item("t").querySelector(".rg-kind").textContent).toBe("설비");
  expect(group("자원").textContent).toBe("자원");
  expect(group("자원").querySelector(".rg-qty")).toBeNull();
  press(item("o"), "ArrowDown", { altKey: true });
  expect(rows("설비")).toEqual([]);
  expect(group("설비").closest("section").textContent).toContain("비어 있음");
  layout();
  start(item("t"), 50, 230);
  move(60, 95);
  end(60, 95);
  expect(rows("설비")).toEqual(["t"]);
  expect(item("t").querySelector(".rg-kind")).toBeNull();
  item("t").click();
  expect(find(".rg-kicker").textContent).toBe("설비");
});

test("F07 original categories fit the measured text area of each row including its path", async () => {
  const { fitCategories } = await import("../../src/library.js");
  const mockList = document.createElement("div");
  let listWidth = 120;
  Object.defineProperty(mockList, "clientWidth", { get: () => listWidth });
  const add = (width, name, file) => {
    const row = document.createElement("div");
    row.innerHTML = '<span class="entry-name"><span class="entry-title"></span><small></small></span><span class="rg-kind">설비</span>';
    const label = row.firstElementChild;
    label.getBoundingClientRect = () => new DOMRect(0, 0, width, 20);
    label.children[0].textContent = name;
    label.children[1].textContent = file;
    mockList.append(row);
    return row.lastElementChild;
  };
  const short = add(42, "증기", "");
  const long = add(42, "증기터빈", "");
  const duplicate = add(42, "증기", "동명/증기.md");
  const textWidths = { "": 0, "증기": 42, "증기터빈": 42.5, "동명/증기.md": 70 };
  let current;
  const range = vi.spyOn(document, "createRange").mockImplementation(() => ({
    selectNodeContents: (el) => { current = el; },
    getBoundingClientRect: () => new DOMRect(0, 0, textWidths[current.textContent], 16),
  }));
  try {
    fitCategories(mockList);
    expect([short.hidden, long.hidden, duplicate.hidden]).toEqual([false, true, true]);
    listWidth = 320;
    long.previousElementSibling.getBoundingClientRect = () => new DOMRect(0, 0, 43, 20);
    fitCategories(mockList);
    expect([short.hidden, long.hidden, duplicate.hidden]).toEqual([false, false, true]);
  } finally {
    range.mockRestore();
  }
});

test("F07 section drag moves the whole folded section and never drops on the board", () => {
  group("설비").click();
  layout();
  start(group("설비"), 60, 90);
  move(60, 183);
  expect(group("효과").closest("section").dataset.insert).toBe("after");
  expect(find(".rg-ghost").textContent).toBe("설비");
  end(60, 183);
  click(group("설비"));
  expect(groups()).toEqual(["자원", "효과", "설비"]);
  expect(group("설비").ariaExpanded).toBe("false");
  start(group("설비"));
  move(440, 230);
  expect(find(".rg-dropzone:not([hidden])")).toBeNull();
  end(440, 230);
  expect(groups()).toEqual(["자원", "효과", "설비"]);
  expect(cards()).toEqual([]);
});

test("F07 section arrows and Alt movement keep focus across boundaries and announce moves", async () => {
  const alt = { altKey: true };
  expect(press(group("자원"), "ArrowLeft")).toBe(true);
  expect(group("자원").ariaExpanded).toBe("false");
  expect(press(group("자원"), "ArrowRight")).toBe(true);
  expect(group("자원").ariaExpanded).toBe("true");
  expect(document.activeElement).toBe(group("자원"));
  group("자원").click();
  item("o").focus();
  expect(press(item("o"), "ArrowDown", alt)).toBe(true);
  expect(rows("설비")).toEqual(["t", "o"]);
  press(document.activeElement, "ArrowDown", alt);
  expect(rows("자원")).toEqual(["o", "s"]);
  expect(group("자원").ariaExpanded).toBe("true");
  expect(document.activeElement).toBe(item("o"));
  expect(find("#rg-announcer").textContent).toMatch(/석유 발전기.*자원.*1/);
  press(item("o"), "ArrowUp", alt);
  expect(rows("설비")).toEqual(["t", "o"]);
  press(group("자원"), "ArrowUp", alt);
  expect(groups()).toEqual(["자원", "설비", "효과"]);
  expect(document.activeElement).toBe(group("자원"));
  expect(find("#rg-announcer").textContent).toMatch(/자원.*1/);
  await flushPersonal();
  const count = saves().length;
  press(group("자원"), "ArrowUp", alt);
  for (const extra of [{ ctrlKey: true }, { metaKey: true }, { isComposing: true }])
    press(group("자원"), "ArrowDown", { ...alt, ...extra });
  expect(groups()).toEqual(["자원", "설비", "효과"]);
  expect(saves()).toHaveLength(count);
  item("t").focus();
  item("t").click();
  expect(document.activeElement).toBe(item("t"));
  expect(cards()).toEqual(["o", "s", "t"]);
});

test("F07 drop uses the release point in a panned zoomed sheet and reuses an existing card", async () => {
  const camera = { x: 80, y: -20, z: 2 };
  const view = {
    version: 1, placed: ["u"], hidden: ["s"], selected: "u", mark: null, folded: [],
    board: { camera, fitted: false, positions: [["u", { x: -180, y: -85 }], ["s", { x: 50, y: 90 }]] },
  };
  await choose(data(view));
  search("증 기 터");
  start(item("t"));
  move(600, 270);
  expect(find(".rg-dropzone:not([hidden])")?.textContent).toBe("");
  expect(find(".rg-ghost:not([hidden])")?.textContent).toBe("증기터빈");
  expect(find("[data-insert]")).toBeNull();
  end(780, 333);
  expect(cards()).toEqual(["o", "t", "u"]);
  expect(position("t")).toEqual([70, 40]);
  expect(position("u")).toEqual([-180, -85]);
  expect(find(".rg-active").dataset.el).toBe("t");
  expect(find("#palette-query").value).toBe("");
  expect(item("u")).toBeTruthy();
  expect(document.activeElement).toBe(board);
  start(item("t"));
  move(500, 153);
  end(500, 153);
  expect(cards()).toEqual(["o", "t", "u"]);
  expect(position("t")).toEqual([-70, -50]);
  await flushPersonal();
  expect(saves().at(-1).change.workspace.board).toMatchObject({ camera, fitted: false });
  start(item("s"));
  move(900, 513);
  end(900, 513);
  expect(position("s")).toEqual([130, 130]);
  expect(cards()).toEqual(["o", "s", "t", "u"]);
});

test("F07 an unchanged scan preserves the scroll target before pointer down", async () => {
  const turbine = item("t");
  const heading = group("효과");
  heading.click();
  const poll = async (data) => {
    ipc.mockImplementation(async (cmd) => cmd === "refresh_folder" ? data : null);
    window.dispatchEvent(new Event("focus"));
    await control({ command: "state", args: {}, project: folder.project });
  };
  await poll({ ...structuredClone(folder), revision: 2 });
  expect(turbine.isConnected).toBe(true);
  await poll({ ...structuredClone(folder), revision: 3, folderParent: "examples", warnings: ["확인"] });
  expect(find("#folder-path").textContent).toBe("examples\\발전 설비");
  expect(find("#warnings").hidden).toBe(false);
  expect(turbine.isConnected).toBe(true);
  expect(document.activeElement).toBe(heading);
  expect(heading.ariaExpanded).toBe("false");
  start(turbine);
  move(660, 240);
  end(660, 240);
  expect(position("t")).toEqual([100, -33]);
  await poll({ ...structuredClone(folder), revision: 4, report: {
    ...folder.report, issues: [{ targets: ["c"], related: [], message: "수정 필요" }],
  } });
  expect(item("t").querySelector(".flag")).toBeTruthy();
  expect(position("t")).toEqual([100, -33]);
});

test("F07 polling preserves issue keyboard navigation until the report changes", async () => {
  const poll = async (revision, message) => {
    const report = { ...folder.report, issues: [{ targets: ["c", "r"], related: [], message }] };
    const data = { ...structuredClone(folder), report, revision };
    ipc.mockImplementation(async (cmd) => cmd === "refresh_folder" ? data : null);
    window.dispatchEvent(new Event("focus"));
    await control({ command: "state", args: {}, project: folder.project });
  };
  await poll(2, "기존 보고서");
  press(find("#issues"), "ArrowDown");
  const entry = find("#entries .rg-issue");
  expect(entry.dataset.open).toBe("c");
  expect(document.activeElement === entry).toBe(true);
  await poll(3, "기존 보고서");
  expect(document.activeElement === entry).toBe(true);
  expect(press(entry, "ArrowDown")).toBe(true);
  expect(document.activeElement.dataset.open).toBe("r");
  await poll(4, "새 보고서");
  expect(find("#entries").textContent).toContain("새 보고서");
});

test("F07 a late unchanged scan keeps the current drag but a removed source cancels it", async () => {
  const scan = Promise.withResolvers();
  ipc.mockImplementation(async (cmd, args) =>
    cmd === "refresh_folder" && args.revision === 1 ? scan.promise : null);
  window.dispatchEvent(new Event("focus"));
  start(item("t"));
  move(660, 240);
  expect(captured.has(7)).toBe(true);
  scan.resolve({ ...structuredClone(folder), revision: 2, report: { ...folder.report, message: "갱신 완료" } });
  const snapshot = () => control({ command: "state", args: {}, project: folder.project });
  expect((await snapshot()).dragging).toBe(true);
  expect(find(".rg-ghost").hidden).toBe(false);
  expect(captured.has(7)).toBe(true);
  end(660, 240);
  expect(position("t")).toEqual([100, -33]);
  await flushPersonal();
  expect(saves()).toHaveLength(1);
  window.dispatchEvent(new Event("focus"));
  await snapshot();
  expect(find("#summary").textContent).toBe("갱신 완료");
  expect(position("t")).toEqual([100, -33]);

  start(item("u"));
  move(500, 300);
  ipc.mockImplementation(async (cmd) => cmd === "refresh_folder"
    ? { ...folder, docs: docs.filter((d) => d.id !== "u"), revision: 3 } : null);
  window.dispatchEvent(new Event("focus"));
  expect((await snapshot()).dragging).toBe(false);
  expect(captured.size).toBe(0);
  expect(item("u")).toBeUndefined();
  end(500, 300);
  expect(cards()).toEqual(["o", "s", "t"]);
  expect(saves()).toHaveLength(1);
});

test("F07 cancel blur lost capture outside drops and project changes leave no edits", async () => {
  for (const reason of ["Escape", "pointercancel", "lostpointercapture", "blur", "outside"]) {
    start(item("t"));
    move(660, 240);
    expect(captured.has(7)).toBe(true);
    if (reason === "Escape") expect(press(window, reason)).toBe(true);
    else if (reason === "blur") window.dispatchEvent(new Event(reason));
    else if (reason === "outside") end(1000, 90);
    else point(reason, 660, 240, lib);
    expect(find("[data-insert],.is-drag-source,.rg-ghost:not([hidden]),.rg-dropzone:not([hidden])")).toBeNull();
    expect(captured.size).toBe(0);
    end(660, 240);
    click(item("t"));
    expect(cards()).toEqual([]);
  }
  start(item("t"));
  move(660, 240);
  await choose(data());
  end(660, 240);
  expect(captured.size).toBe(0);
  expect(cards()).toEqual([]);
  expect(saves()).toHaveLength(0);
  click(item("t"), { altKey: true });
  expect(cards()).toEqual(["t"]);
});

test("F07 only the primary pointer can commit a move and a same slot is inert", () => {
  for (const opts of [{ button: 2 }, { isPrimary: false }]) {
    point("pointerdown", 60, 150, item("t"), opts);
    move(550, 290);
    end(550, 290);
  }
  expect(cards()).toEqual([]);
  start(item("t"));
  move(50, 140);
  // Touch and pen can transfer implicit capture from the button to the list.
  point("lostpointercapture", 50, 140, item("t"));
  end(600, 250, { pointerId: 9 });
  expect(captured.has(7)).toBe(true);
  expect(find("[data-insert]")).toBeNull();
  end(50, 140);
  expect(rows("설비")).toEqual(["o", "t"]);
  expect(saves()).toHaveLength(0);
});

test("F07 filtered sorting preserves hidden rows and arbitrary IDs and cannot leak into a new scan", async () => {
  const id = '특수"] <b>', category = '개인" <script>';
  const nodes = [node(id, "<b>증기</b>", category), node("u", "출력 강화", category),
    node("a", "증기터빈", category), node("b", "석유", "자원")];
  const initial = data(null, nodes);
  await choose(initial);
  search("증기");
  group("자원").click();
  expect(group("자원").ariaExpanded).toBe("false");
  await flushPersonal();
  expect(saves()).toHaveLength(1);
  expect(saves()[0].change.workspace.folded).toContain("자원");
  const beforeSort = saves().length;
  const [first, second] = rows(category);
  expect(first).toBe(id);
  press(item(id), "ArrowDown", { altKey: true });
  expect(rows(category)).toEqual([second, first, "u"]);
  expect(document.activeElement).toBe(item(id));
  start(item(id));
  move(600, 255);
  expect(find(".rg-ghost").textContent).toBe("<b>증기</b>");
  expect(find(".rg-ghost b, #rg-lib b, #rg-lib script")).toBeNull();
  point("pointercancel",600,255);
  end(600, 255);
  expect(cards()).toEqual([]);
  expect(rows(category)).toEqual(["a", id, "u"]);
  expect(rows("자원")).toEqual(["b"]);
  expect(group("자원").ariaExpanded).toBe("false");
  await flushPersonal();
  expect(saves()).toHaveLength(beforeSort+1);
  start(item(id));
  move(600,255);
  expect(find(".rg-ghost:not([hidden])")).toBeTruthy();
  ipc.mockImplementation(async cmd => cmd==="refresh_folder"
    ? {...initial,revision:2,docs:nodes.filter(n=>n.id!==id)} : null);
  await control({command:"sync",project:initial.project,args:{}});
  end(600,255);
  expect(item(id)).toBeUndefined();
  expect(find(".rg-ghost:not([hidden])")).toBeNull();
  expect(cards()).toEqual([]);
  expect(rows(category)).toEqual(["a","u"]);
});

test("F07 Shift toggles centres and keeps shared neighbours and independent cards", async () => {
  click(item("t"), { altKey: true });
  click(item("u"), { altKey: true });
  click(item("t"));
  expect(cards()).toEqual(["t", "u"]);
  click(item("t"));
  expect(cards()).toEqual(["o", "s", "t", "u"]);
  click(item("o"), { shiftKey: true });
  expect(find(".rg-active").dataset.el).toBe("o");
  await flushPersonal();
  await choose(data(saves().at(-1).change.workspace));
  click(item("t"), { shiftKey: true });
  expect(cards()).toEqual(["o", "s", "t", "u"]);
  expect(find(".rg-active").dataset.el).toBe("o");
  click(item("o"), { shiftKey: true });
  expect(cards()).toEqual(["u"]);
  click(item("t"), { shiftKey: true });
  expect(cards()).toEqual(["o", "s", "t", "u"]);
  click(item("t"), { shiftKey: true });
  expect(cards()).toEqual(["u"]);
});

test("F07 Ctrl previews a list drop collision and cancels or commits it without changing the camera", async () => {
  click(item("u"), { altKey: true });
  const camera = find("#rg-world").style.transform;
  expect(position("u")).toEqual([0, 0]);
  start(item("s"));
  move(560, 273);
  expect(position("u")).toEqual([0, 0]);
  press(window, "Control", { ctrlKey: true });
  expect(position("u")).not.toEqual([0, 0]);
  expect(find("[data-el=u].rg-displaced")).toBeTruthy();
  press(window, "Escape");
  expect(position("u")).toEqual([0, 0]);
  start(item("s"));
  move(560, 273, { ctrlKey: true });
  move(100, 125);
  expect(position("u")).toEqual([0, 0]);
  move(560, 273, { ctrlKey: true });
  end(560, 273, { ctrlKey: true });
  expect(position("s")).toEqual([0, 0]);
  expect(Math.abs(position("u")[1])).toBeGreaterThanOrEqual(64);
  expect(find(".rg-displaced")).toBeNull();
  expect(find("#rg-world").style.transform).toBe(camera);
  await flushPersonal();
  expect(saves().at(-1).change.workspace.board.fitted).toBe(false);
});

test("F07 personal order survives search rename missing IDs conflicts and switching folders", async () => {
  const alt = { altKey: true };
  press(item("t"), "ArrowDown", alt);
  press(group("자원"), "ArrowUp", alt);
  expect(groups()).toEqual(["자원", "설비", "효과"]);
  expect(rows("자원")).toEqual(["t", "s"]);
  group("자원").click();
  expect(all("#rg-lib [data-list]")).toHaveLength(4);
  search("증기");
  expect(all("#rg-lib [data-list]")).toHaveLength(4);
  expect(find("#elements-tab").textContent).toBe("요소");
  expect(group("자원").disabled).toBe(false);
  expect(rows("자원")).toEqual(["t", "s"]);
  expect(group("자원").ariaExpanded).toBe("false");
  await flushPersonal();
  const saved = saves().at(-1);
  expect(saved.project).toBe(folder.project);
  const view = saved.change.workspace;
  expect(JSON.stringify(view)).not.toMatch(/\.md|증기터빈|석유 발전기|project|query/);
  await choose(data());
  expect(groups()).toEqual(["설비", "자원", "효과"]);
  const conflict = { ...docs[0], conflict: true };
  await choose(data(view, [conflict, { ...conflict, file: "copy.md" }, ...docs.slice(1)]));
  expect(all("[data-list=t]:disabled")).toHaveLength(2);
  start(item("t"));
  move(500, 200);
  end(500, 200);
  expect(cards()).toEqual([]);
  group("자원").click();
  await flushPersonal();
  await choose(data(saves().at(-1).change.workspace, docs.slice(1)));
  press(group("효과"), "ArrowUp", alt);
  await flushPersonal();
  const newDocs = [
    { ...docs[0], name: "새 터빈", file: "next.md" }, ...docs.slice(1), node("new", "가", "자원"),
  ];
  await choose(data(saves().at(-1).change.workspace, newDocs));
  expect(groups()).toEqual(["자원", "효과", "설비"]);
  expect(rows("자원")).toEqual(["t", "s", "new"]);
  expect(item("t").textContent).toContain("새 터빈");
  expect(item("t").title).toBe("next.md");
});

test("F07 section sorting while a node is missing preserves its row and keyboard focus on refresh", async () => {
  async function refresh(docs, revision, count) {
    ipc.mockImplementation(async (cmd) =>
      cmd === "refresh_folder" ? { ...folder, revision, docs } : null);
    window.dispatchEvent(new Event("focus"));
    await vi.waitFor(() => expect(all("#rg-lib [data-list]")).toHaveLength(count));
  }
  press(item("t"), "ArrowDown", { altKey: true });
  expect(rows("자원")).toEqual(["t", "s"]);
  await refresh(docs.slice(1), 2, 3);
  press(group("자원"), "ArrowUp", { altKey: true });
  await refresh(docs, 3, 4);
  expect(rows("자원")).toEqual(["t", "s"]);
  expect(groups()).toEqual(["자원", "설비", "효과"]);
  expect(document.activeElement).toBe(group("자원"));
});

test("F07 disabled duplicate IDs do not offset valid keyboard or pointer insertions", async () => {
  const conflict = { ...node("a", "가", "설비"), conflict: true };
  const view = {
    version: 1, placed: [], hidden: [], selected: null, mark: null, folded: [],
    board: { positions: [], camera: { x: 0, y: 0, z: 1 }, fitted: true },
    library: { groups: ["설비"], order: ["a", "o", "t"], moved: [] },
  };
  await choose(data(view, [conflict, { ...conflict, file: "copy.md" }, ...docs]));
  expect(rows("설비")).toEqual(["a", "a", "o", "t"]);
  press(item("t"), "ArrowUp", { altKey: true });
  expect(rows("설비")).toEqual(["a", "a", "t", "o"]);
  layout();
  start(item("o"), 50, 215);
  move(50, 180);
  expect(item("t").closest(".rg-lib-row").dataset.insert).toBe("before");
  end(50, 180);
  expect(rows("설비")).toEqual(["a", "a", "o", "t"]);
  await flushPersonal();
  expect(saves().at(-1).change.workspace.library.order).toEqual(["a", "o", "t", "s", "u"]);
  view.library.order = ["u", "t", "a", "o"];
  await choose(data(view, [conflict, { ...conflict, file: "copy.md" },
    ...docs.slice(0, 2), { ...docs[3], category: "설비" }]));
  layout();
  start(item("u"), 50, 120);
  move(50, 154);
  expect(item("t").closest(".rg-lib-row").dataset.insert).toBe("after");
  end(50, 154);
  expect(rows("설비")).toEqual(["t", "u", "a", "a", "o"]);
});
