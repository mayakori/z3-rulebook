import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { find, mount } from "./fixture.js";

const ipc = mount("workspace.html","main");
const { control, flushPersonal } = await import("../../src/workspace.js");
const list = find("#rg-lib"), board = find("#rg-board");
const all = (s) => [...document.querySelectorAll(s)];
const btn = (id) => find('[data-list="' + id + '"]');
const group = (name) => find('[data-group="' + name + '"]');
const rows = (name) => [...group(name).closest("section").querySelectorAll("[data-list]")]
  .map((b) => b.dataset.list);
const chosen = () => all(".is-picked [data-list]").map((b) => b.dataset.list);
const cards = () => all("[data-el]").map((n) => n.dataset.el).sort();
const ctrl = {ctrlKey:true}, shift = {shiftKey:true}, alt = {altKey:true};
const click = (id, flags = ctrl) => btn(id).dispatchEvent(new MouseEvent("click", {bubbles:true, ...flags}));
const key = (el, key, flags = {}) => el.dispatchEvent(new KeyboardEvent("keydown",
  { bubbles:true, cancelable:true, key, ...flags }));
const query = (text) => {
  key(board,"f",ctrl);
  const field=find("#palette-query");
  field.value = text;
  field.dispatchEvent(new Event("input"));
  expect(field.value).toBe(text);
  expect(find("#command-palette").dataset.mode).toBe("find");
  expect(all("#palette-results [data-result]").map(el=>el.dataset.result)).toEqual(["e"]);
  expect(chosen()).toEqual(["d","e"]);
  key(field,"Escape",{});
};
const nodes = [..."abcde"].map((id,i) => ({
  id, name:["가","나","다","라","마"][i], category:i < 3 ? "설비" : "자원",
  file:id+".md", kind:"node", nodes:[], notes:[],
}));
const docs = [...nodes,{id:"r", kind:"relation", name:"관련", nodes:["b","e"], text:"관련"}];
const data = (workspace = null, source = docs) => ({
  project:crypto.randomUUID(), revision:1, folder:"발전 설비", watching:true, docs:source, warnings:[],
  report:{ state:"none", message:"결과 없음", issues:[], checks:{} },
  personal:{ workspace, appZoom:200, notice:"", keybindings:[] },
});
let project;
async function choose(folder) {
  ipc.mockImplementation(async cmd => cmd === "choose_folder" ? folder : null);
  find("#choose").click();
  await vi.waitFor(() => expect(find("#choose").disabled).toBe(false));
  project = folder.project;
}
const call = (command = "state", args = {}) => control({ command, args, project });
const saves = () => ipc.mock.calls.filter(([cmd])=>cmd==="save_personal").map(([,a])=>a.change.workspace);
const point = (type,x,y,target=window,opts={}) => target.dispatchEvent(new PointerEvent(type, {
  bubbles:true, cancelable:true, button:0, isPrimary:true, pointerId:7, clientX:x, clientY:y, ...opts,
}));
function layout() {
  let y = 50;
  for (const el of all(".rg-group")) {
    const top = y;
    y += 25;
    if (el.querySelector(".rg-folder").ariaExpanded === "true") {
      for (const row of el.querySelectorAll(".rg-lib-row")) {
        const box = new DOMRect(0,y,180,30);
        row.getBoundingClientRect = () => box;
        y += 30;
      }
    }
    const box = new DOMRect(0,top,180,y-top);
    el.getBoundingClientRect = () => box;
  }
}
function drag(id,x,y) {
  layout();
  const rect = btn(id).closest(".rg-lib-row").getBoundingClientRect();
  point("pointerdown",65,rect.top+15,btn(id));
  point("pointermove",x,y);
}
const release = (x,y) => point("pointerup",x,y);
const captures = new Set();
beforeEach(async () => {
  captures.clear();
  list.setPointerCapture = id => captures.add(id);
  list.releasePointerCapture = id => captures.delete(id);
  list.hasPointerCapture = id => captures.has(id);
  list.getBoundingClientRect = () => new DOMRect(0,50,180,400);
  board.getBoundingClientRect = () => new DOMRect(200,40,720,500);
  await choose(data());
});
afterEach(async () => {
  window.dispatchEvent(new Event("blur"));
  await flushPersonal();
});

test("F07 a background refresh during a short list press keeps its click", async () => {
  const old = btn("c");
  point("pointerdown",50,143,old,ctrl);
  ipc.mockImplementation(async cmd => cmd === "refresh_folder" ? {...data(),project,revision:2} : null);
  window.dispatchEvent(new Event("focus"));
  expect((await call()).dragging).toBe(true);
  release(51,143);
  await Promise.resolve();
  old.dispatchEvent(new MouseEvent("click", { bubbles:true, detail:1, ...ctrl }));
  await vi.waitFor(() => expect(chosen()).toEqual(["c"]));
  expect(cards()).toEqual([]);
});

test("F07 placing an existing companion independently is a reversible batch", async () => {
  click("b",{});
  click("e");
  find("#list-place").click();
  expect(cards()).toEqual(["b","e"]);
  key(board,"z",ctrl);
  expect(cards()).toEqual(["b","e"]);
  await flushPersonal();
  expect(saves().at(-1).companions).toEqual(["e"]);
  click("b",shift);
  expect(cards()).toEqual([]);
});

test("F07 list translation preserves existing six pixel card gaps", async () => {
  await choose(data({version:1,placed:["a","b"],hidden:[],selected:null,mark:null,folded:[],
    board:{positions:[["a",{x:0,y:0}],["b",{x:160,y:0}]],camera:{x:0,y:0,z:1},fitted:false}}));
  click("a");
  click("b");
  drag("a",610,273);
  release(610,273);
  expect((await call()).board.positions).toEqual([["a",{x:50,y:0}],["b",{x:210,y:0}]]);
});

test("F07 list range picks visible rows without placing until one batch commit", async () => {
  click("b");
  click("d",shift);
  expect(chosen()).toEqual(["b","c","d"]);
  click("c");
  expect(chosen()).toEqual(["b","d"]);
  expect(cards()).toEqual([]);
  expect(saves()).toHaveLength(0);
  expect(find("#list-place").textContent).toContain("2");
  find("#list-place").click();
  await flushPersonal();
  expect(cards()).toEqual(["b","d"]);
  expect((await call()).selected).toEqual(["b","d"]);
  expect(document.activeElement).toBe(board);
  expect(saves()).toHaveLength(1);
  key(board,"z",ctrl);
  expect(cards()).toEqual([]);
  key(board,"y",ctrl);
  expect(cards()).toEqual(["b","d"]);
});

test("F07 batch reorder preserves list order, cross-category membership and original source", async () => {
  click("c");
  click("a");
  drag("c",50,240);
  expect(find(".rg-ghost").textContent).toContain("2");
  expect(all(".is-drag-source")).toHaveLength(2);
  release(50,240);
  expect(rows("설비")).toEqual(["b"]);
  expect(rows("자원")).toEqual(["d","e","a","c"]);
  expect(chosen()).toEqual(["a","c"]);
  expect(cards()).toEqual([]);
  await flushPersonal();
  expect(saves()).toHaveLength(1);
  expect(nodes.map(n=>n.category)).toEqual(["설비","설비","설비","자원","자원"]);
  await choose(data(saves()[0]));
  expect(rows("자원")).toEqual(["d","e","a","c"]);
  expect(chosen()).toEqual([]);
});

test("F07 multi-row Alt movement keeps focus and undo restores one order change", async () => {
  click("b");
  click("c");
  key(btn("b"),"ArrowUp",alt);
  expect(rows("설비")).toEqual(["b","c","a"]);
  expect(document.activeElement).toBe(btn("b"));
  expect(chosen()).toEqual(["b","c"]);
  key(btn("b"),"z",ctrl);
  expect(rows("설비")).toEqual(["a","b","c"]);
  key(document.activeElement,"y",ctrl);
  expect(rows("설비")).toEqual(["b","c","a"]);
  key(btn("c"),"ArrowDown",alt);
  key(btn("b"),"ArrowDown",alt);
  expect(rows("자원")).toEqual(["b","c","d","e"]);
  expect(cards()).toEqual([]);
});

test("F07 a batch drop anchors the grabbed row and cancels without partial placement", async () => {
  click("a");
  click("b");
  drag("b",610,273);
  expect(find(".rg-dropzone:not([hidden])")).toBeTruthy();
  key(window,"Escape");
  release(610,273);
  expect(cards()).toEqual([]);
  expect(chosen()).toEqual(["a","b"]);
  expect(saves()).toHaveLength(0);
  drag("b",600,273);
  release(620,293);
  const sheet = await call();
  expect(cards()).toEqual(["a","b"]);
  expect(sheet.selected).toEqual(["a","b"]);
  const pos = new Map(sheet.board.positions);
  expect(pos.get("b")).toEqual({x:60,y:20});
  expect(Math.abs(pos.get("a").x-60)>=160 || Math.abs(pos.get("a").y-20)>=64).toBe(true);
  expect(sheet.board.camera).toEqual({x:0,y:0,z:1});
  expect(captures.size).toBe(0);
  key(board,"z",ctrl);
  expect(cards()).toEqual([]);
});

test("F07 list multi mode skips folded or conflicting rows and keeps valid picks across a filter", async () => {
  const conflict = {...nodes[1],conflict:true};
  await choose(data(null,[nodes[0],conflict,{...conflict,file:"duplicate.md"},...docs.slice(2)]));
  find("#list-select").click();
  click("a",{});
  click("c",shift);
  expect(chosen()).toEqual(["a","c"]);
  group("설비").click();
  key(btn("d"),"a",ctrl);
  expect(chosen()).toEqual(["d","e"]);
  query("마");
  expect(find("#list-place").textContent).toContain("2");
  key(btn("e"),"Enter");
  expect(cards()).toEqual(["d","e"]);
  expect(find("#palette-query").value).toBe("");
  expect(rows("자원")).toEqual(["d","e"]);
  expect(all("[data-list=b]:enabled")).toHaveLength(0);
});

test("F07 list selection does not leak across projects or survive a deleted drag target", async () => {
  click("b");
  click("d");
  drag("d",560,273);
  ipc.mockImplementation(async cmd => cmd === "refresh_folder"
    ? {...data(null,docs.filter(d=>d.id!=="b")),project,revision:2} : null);
  await call("sync");
  release(560,273);
  expect(cards()).toEqual([]);
  expect(captures.size).toBe(0);
  expect(chosen()).toEqual(["d"]);
  await choose(data());
  expect(chosen()).toHaveLength(0);
  expect(saves()).toHaveLength(0);
});

test("F07 a repeated batch drop moves existing cards and leaves the rest untouched", async () => {
  await call("node.show", {ids:["a","b","d"]});
  const before = (await call()).board;
  const old = new Map(before.positions);
  click("b");
  click("a");
  drag("a",770,413);
  release(770,413);
  const after = new Map((await call()).board.positions);
  expect(after.get("b")).not.toEqual(old.get("b"));
  expect(after.get("d")).toEqual(old.get("d"));
  expect(cards()).toEqual(["a","b","d"]);
  key(board,"z",ctrl);
  expect((await call()).board.positions).toEqual(before.positions);
});

test("F07 Ctrl extends a single list highlight without adding neighbours to the batch", async () => {
  click("a",{});
  click("c");
  expect(chosen()).toEqual(["a","c"]);
  expect(cards()).toEqual(["a"]);
  key(btn("c"),"Escape");
  expect(chosen()).toEqual([]);
  expect((await call()).selected).toEqual(["a"]);
});

test("F07 a restored area selection respects the custom list order on every scan", async () => {
  const sheet = {
    version:1, placed:["a","c"], hidden:[], folded:[], selected:"c", mark:null,
    selection:{ nodes:["a","c"], direct:null, claims:[], anchor:null },
    board:{positions:[["a",{x:0,y:0}],["c",{x:300,y:0}]],camera:{x:0,y:0,z:1},fitted:false},
    library:{groups:["설비","자원"], order:["c","a","b","d","e"],moved:[]},
  };
  const folder = data(sheet);
  await choose(folder);
  expect((await call()).representative).toBe("c");
  ipc.mockImplementation(async cmd => cmd === "refresh_folder" ? {...folder,revision:2} : null);
  await call("sync");
  expect((await call()).representative).toBe("c");
});
