import { expect, test, vi } from "vitest";
import { find, mount } from "./fixture.js";

const ipc = mount("workspace.html", "main");
let resizeBoard;
vi.stubGlobal("ResizeObserver", class {
  constructor(callback) { this.callback = callback; }
  observe(element) {
    if (element.id === "rg-board") resizeBoard = this.callback;
  }
  disconnect() {}
});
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
    docs: structuredClone(source), personal: { workspace: structuredClone(work), keybindings: [], appZoom: 200 },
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
  call.poll = async (next) => {
    ipc.mockImplementation(async (cmd) => cmd === "refresh_folder" ? { ...data, docs: next, revision: 2 } : null);
    window.dispatchEvent(new Event("focus"));
    return call();
  };
  return call;
}

const labelPoint = (id) => {
  const { left, top } = label(id).style;
  return { x: parseFloat(left), y: parseFloat(top) };
};
const labelLine = [["c", { x: -160, y: -100 }], ["b", { x: 0, y: -100 }], ["m", { x: 160, y: -100 }]];
const withLabels = (labels, camera = view.board.camera) =>
  ({ ...view, board: { ...view.board, labels, camera } });

test("F18 a manually placed warning follows the same endpoint motion as a normal relation", async () => {
  const call=await start(withLabels([["c",{x:20,y:-65}],["b",{x:-180,y:100}]]));
  expect(label("c").classList.contains("rg-err")).toBe(true);
  const original=(await call()).board;
  down(card("t"),-180,0);
  move(-160,-30);
  expect(labelPoint("c")).toEqual({x:30,y:-80});
  expect(labelPoint("b")).toEqual({x:-170,y:85});
  expect((await call()).board).toEqual(original);
  key("Escape");up(-160,-30);
  expect(labelPoint("c")).toEqual({x:20,y:-65});
  down(card("t"),-180,0);
  move(-165,-22);
  up(-140,-40);
  expect(labelPoint("c")).toEqual({x:40,y:-85});
  expect(labelPoint("b")).toEqual({x:-160,y:80});
  key("z",ctrl);
  expect(labelPoint("c")).toEqual({x:20,y:-65});
  key("y",ctrl);
  expect(labelPoint("c")).toEqual({x:40,y:-85});
  await workspace.flushPersonal();
  const restored=await start(saved().at(-1));
  expect(labelPoint("c")).toEqual({x:40,y:-85});
  await restored("node.move",{id:"o",x:200,y:0});
  expect(labelPoint("c")).toEqual({x:50,y:-85});
  expect(labelPoint("b")).toEqual({x:-160,y:80});
});

test("F18 both endpoints move a hand-placed warning by the full snapped displacement", async () => {
  const call=await start();
  down(label("c"),0,0);
  up(8,-50);
  click(card("o"),shift);
  down(card("t"),-180,0);
  up(-151,-28,ctrl);
  const p=new Map((await call()).board.positions).get("t");
  expect(p).toEqual({x:-144,y:-32});
  expect(labelPoint("c")).toEqual({x:44,y:-82});
  expect(new Map((await call()).board.labels).get("c")).toEqual(labelPoint("c"));
});

test("F18 wheel sorts related claims without taking focus or scrolling the inspector",async()=>{
  await start();
  const select=find("#claim-sort");
  const side=find("#rg-inspect-body");
  board.focus();
  side.scrollTop=46;
  const wheel=(deltaY,extra={})=>select.dispatchEvent(new WheelEvent("wheel",{
    deltaY,bubbles:true,cancelable:true,...extra,
  }));
  const order=()=>[...side.querySelectorAll("[data-rule]")].map(el=>el.dataset.rule).join("");
  expect(select.value).toBe("status");
  const changes=[];
  select.addEventListener("change",()=>changes.push(select.value));
  for (const [delta,value,rows] of [
    [-100,"status","cbm"],[100,"name","bmc"],[100,"modified","cbm"],[100,"created","mcb"],
    [100,"created","mcb"],[100,"created","mcb"],[-100,"modified","cbm"],[-100,"name","bmc"],
    [-100,"status","cbm"],[-100,"status","cbm"],
  ]){
    expect(wheel(delta)).toBe(false);
    expect(find("#claim-sort")).toBe(select);
    expect(select.value).toBe(value);
    expect(order()).toBe(rows);
    expect(document.activeElement).toBe(board);
    expect(side.scrollTop).toBe(46);
  }
  expect(changes).toEqual(["name","modified","created","modified","name","status"]);
  // F08 captures Ctrl+wheel for app zoom. It never advances the sort field.
  expect(wheel(100,{ctrlKey:true})).toBe(false);
  expect(changes).toHaveLength(6);
  expect(wheel(0,{deltaX:100})).toBe(true);
  expect(select.value).toBe("status");
  expect(side.dispatchEvent(new WheelEvent("wheel",{deltaY:100,bubbles:true,cancelable:true}))).toBe(true);
  expect(select.value).toBe("status");
});

test("F07 legacy sheets preserve graph travel at four percent beyond the viewport", async () => {
  const call = await start({ ...view, placed: ["t"], board: {
    positions: [["t", {x:0,y:0}]], fitted: false, camera: {x:0,y:0,z:0.04},
  }});
  down(card("t"), 0, 0);
  move(5, 0);
  expect(card("t").style.left).toBe("125px");
  move(24, 12);
  expect(card("t").style.left).toBe("600px");
  expect(card("t").style.top).toBe("300px");
  key("Escape");
  up(24, 12);
  expect((await call()).board.positions).toEqual([["t",{x:0,y:0}]]);
});

test("F07 wire context uses four screen pixels and does not leak hover or text focus", async () => {
  const call = await start();
  await call("graph.zoomSet", {percent:200});
  find("#palette-query").focus();
  move(-170,4);
  expect(label("c").classList.contains("hot")).toBe(true);
  point("over", 0, 0, {}, label("c"));
  point("move", 0, 0, {}, label("c"));
  expect(find("[data-wire=c]").classList.contains("hot")).toBe(true);
  point("out", 0, 0, {}, label("c"));
  move(-170, 4);
  expect(label("c").classList.contains("hot")).toBe(true);
  point("move", -360, 0, {}, card("t"));
  expect(label("c").classList.contains("hot")).toBe(false);
  down(board, -170, 5, right);
  up(-170, 5, right);
  expect(find("[data-graph-action=fit]")).toBeTruthy();
  key("Escape");
  expect(document.activeElement).toBe(find("#palette-query"));
  down(board, -170, 4, right);
  up(-170, 4, right);
  expect(marked("mark")).toEqual(["c"]);
  expect(active()).toEqual([]);
  key("Escape");
  expect(marked("mark")).toEqual(["c"]);
  expect(document.activeElement).toBe(find("#palette-query"));
  await workspace.flushPersonal();
  await start(saved().at(-1));
  expect(marked("mark")).toEqual(["c"]);
  expect(active()).toEqual([]);
});

test("F07 cancelled camera and layout previews never escape into the persisted view", async () => {
  const call = await start();
  const before = (await call()).board;
  down(card("o"), 180, 0);
  move(242, 37);
  find("[data-group]").click();
  key("Escape");
  up(242, 37);
  await workspace.flushPersonal();
  expect(saved().at(-1).board.positions).toEqual(positions);
  expect((await call()).board).toEqual(before);
  expect(active()).toEqual(["t"]);
  down(board,-260,-60);
  move(-840,100);
  find("[data-group]").click();
  window.dispatchEvent(new Event("blur"));
  up(-840,100);
  await workspace.flushPersonal();
  expect(saved().at(-1).board.camera).toEqual(before.camera);
  expect(active()).toEqual(["t"]);
});

test("F07 live refresh and reload keep the range anchor distinct from the document target", async () => {
  const call = await start();
  click(row("c"));
  click(label("m"), shift);
  expect((await call()).mark).toBe("m");
  await call.refresh(docs);
  expect((await call()).mark).toBe("m");
  await workspace.flushPersonal();
  const savedRange = saved().at(-1);
  click(row("b"), shift);
  expect(marked("rule")).toEqual(["b","c"]);
  const reloaded = await start(savedRange);
  expect((await reloaded()).mark).toBe("m");
  click(row("b"), shift);
  expect(marked("rule")).toEqual(["b","c"]);
});

test("F07 extreme valid centre coordinates stay within the personal snapshot limits", async () => {
  const call = await start();
  await call("node.move", { id: "t", x: 1e8, y: -1e8 });
  await workspace.flushPersonal();
  const sheet = saved().at(-1);
  expect(Object.values(sheet.board.bounds).every(n => Math.abs(n) <= 1e8)).toBe(true);
  const reload = await start(sheet);
  expect((await reload()).board.positions).toContainEqual(["t", {x:1e8, y:-1e8}]);
});

test("F07 a removed menu target cancels the whole command and reports the change", async () => {
  const call = await start();
  click(card("o"), shift);
  down(card("o"), 180, 0, right);
  up(180, 0, right);
  const oldHide = find("[data-graph-action=hide]");
  expect(oldHide).toBeTruthy();
  await call.refresh(docs.filter((d) => d.id !== "o"));
  expect(find("[data-graph-action=hide]")).toBeNull();
  expect(find("#status").textContent).toContain("대상");
  oldHide.click();
  expect((await call()).hidden).toEqual([]);
  expect(card("t")).toBeTruthy();
});

test("F07 repeated conflict refreshes never revive a pruned highlight", async () => {
  const call = await start();
  await call("selection.set", { ids: ["o","t"], claims: ["b"] });
  const conflict = { ...nodes[0], conflict: true };
  const changed = [conflict, ...docs.slice(1), { ...conflict, file: "copy.md" }];
  for (let i = 0; i < 2; i++) {
    await call.refresh(changed);
    expect((await call()).selected).toEqual(["o"]);
    expect((await call()).marks).toEqual([]);
  }
  await call.refresh(docs);
  expect((await call()).selected).toEqual(["o","t"]);
  expect((await call()).marks).toEqual([]);
});

test("F07 manual labels push a chain in either direction and undo as one placement", async () => {
  const call = await start(withLabels(labelLine));
  expect((await call()).appZoom).toBe(200);
  click(row("m"));
  const original = (await call()).board;
  const xs = () => ["c", "b", "m"].map((id) => labelPoint(id).x);
  down(label("c"), -160, -100);
  move(-116, -100);
  expect(xs()).toEqual([-116, 32, 180]);
  expect((await call()).board).toEqual(original);
  move(-116, -150);
  expect(xs()).toEqual([-116, 0, 160]);
  key("Escape");
  up(-116, -150);
  expect(xs()).toEqual([-160, 0, 160]);
  down(label("m"), 160, -100);
  up(116, -100);
  expect(xs()).toEqual([-180, -32, 116]);
  expect(marked("mark")).toEqual(["m"]);
  expect(active()).toEqual(["t"]);
  expect((await call()).board.positions).toEqual(positions);
  const moved = (await call()).board.labels;
  expect(new Map(moved).get("c")).toEqual({x:-180, y:-100});
  key("z", ctrl);
  expect(xs()).toEqual([-160, 0, 160]);
  key("y", ctrl);
  expect(xs()).toEqual([-180, -32, 116]);
  await workspace.flushPersonal();
  await start(saved().at(-1));
  expect(xs()).toEqual([-180, -32, 116]);
  expect(marked("mark")).toEqual(["m"]);
});

test("F07 dragging a later label pushes an earlier automatic label at the current graph zoom", async () => {
  const call = await start(withLabels([["b", {x:0, y:-65}]], {x:0,y:0,z:0.5}));
  const initial = (await call()).board;
  const curve = () => find("[data-wire=c] path").getAttribute("d");
  const original = curve();
  down(label("b"), 0, -32);
  move(0, -7);
  expect(labelPoint("b")).toEqual({x:0,y:-15});
  expect(labelPoint("c")).toEqual({x:0,y:14});
  expect(curve()).not.toBe(original);
  point("cancel", 0, -7);
  up(0,-7);
  expect(curve()).toBe(original);
  expect((await call()).board).toEqual(initial);
  down(label("b"), 0, -32);
  up(0,-7);
  expect(labelPoint("c").y).toBe(14);
  await call.refresh([...docs].reverse());
  expect(labelPoint("c").y).toBe(14);
  expect((await call()).board.positions).toEqual(positions);
  expect(marked("mark")).toEqual([]);
});

test("F07 overlapping saved labels separate on render and node movement avoids manual labels", async () => {
  const coincident = labelLine.map(([id]) => [id,{x:0,y:-100}]);
  const separated = (a,b) => Math.abs(labelPoint(a).x-labelPoint(b).x) >= 148 ||
    Math.abs(labelPoint(a).y-labelPoint(b).y) >= 29;
  await start(withLabels(coincident));
  expect(separated("c","b") && separated("c","m") && separated("b","m")).toBe(true);
  expect(saved()).toHaveLength(0);
  await start(withLabels([["b",{x:0,y:60}],["d",{x:0,y:255}]]));
  click(card("o"), shift);
  down(card("t"), -180, 0);
  // b shares one endpoint. c must still detour when b is within 29px.
  move(-180,64);
  expect(labelPoint("b")).toEqual({x:0,y:92});
  expect(separated("c","b")).toBe(true);
  move(-180,54);
  expect(separated("c","b")).toBe(true);
  expect(separated("m","b")).toBe(true);
  up(-180,54);
  expect(separated("c","b")).toBe(true);
  expect(labelPoint("b")).toEqual({x:0,y:87});
  expect(labelPoint("d")).toEqual({x:0,y:255});
  key("z", ctrl);
  expect(labelPoint("b")).toEqual({x:0,y:60});
  expect(labelPoint("c")).toEqual({x:0,y:0});
});

test("F07 label contact uses measured widths and heights and leaves hidden labels alone", async () => {
  const dims = { c:[68,24], b:[92,34] };
  const spies = ["offsetWidth","offsetHeight"].map((prop, i) =>
    vi.spyOn(HTMLElement.prototype, prop, "get").mockImplementation(function () {
      return dims[this.dataset.mark]?.[i] || 0;
    }));
  try {
    const manual = [["c",{x:-100,y:-90}],["b",{x:0,y:-90}],["absent",{x:86,y:-90}]];
    const call = await start(withLabels(manual));
    down(label("c"), -100,-90);
    move(-86,-90);
    expect(labelPoint("b")).toEqual({x:0,y:-90});
    up(-60,-90);
    expect(labelPoint("b")).toEqual({x:26,y:-90});
    expect(new Map((await call()).board.labels).get("absent")).toEqual({x:86,y:-90});
    down(label("c"),-60,-90);
    move(-60,-135);
    move(26,-135);
    up(26,-110);
    expect(labelPoint("b")).toEqual({x:26,y:-75});
  } finally {
    spies.forEach((spy) => spy.mockRestore());
  }
});

test("F07 the first confirmed drag preserves repaired manual positions on redraw and redo", async () => {
  const call = await start(withLabels([["c", {x:0,y:-100}], ["b", {x:0,y:-100}]]));
  const shown = labelPoint("b");
  expect(shown.y).not.toBe(-100);
  expect(saved()).toHaveLength(0);
  down(label("c"), 0, -100);
  up(0, -80);
  expect(labelPoint("b")).toEqual(shown);
  await call.refresh(docs);
  expect(labelPoint("b")).toEqual(shown);
  key("z", ctrl);
  expect(labelPoint("b")).toEqual(shown);
  key("y", ctrl);
  expect(labelPoint("b")).toEqual(shown);
  expect(new Map((await call()).board.labels).get("b")).toEqual(shown);
  expect(new Map((await call()).board.labels).has("m")).toBe(false);
});

test("F07 a panel resize remeasures labels without changing saved locations", async () => {
  let width = 72;
  const spy = vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockImplementation(function () {
    return this.dataset.mark ? width : 0;
  });
  try {
    const manual = [["c",{x:-40,y:-90}], ["b",{x:40,y:-90}]];
    const call = await start(withLabels(manual));
    expect(labelPoint("b").y).toBe(-90);
    width = 88;
    resizeBoard();
    expect(Math.abs(labelPoint("c").y - labelPoint("b").y)).toBeGreaterThanOrEqual(29);
    expect((await call()).board.labels).toEqual(manual);
    width = 72;
    resizeBoard();
    expect(labelPoint("b").y).toBe(-90);
    expect(saved()).toHaveLength(0);
    down(label("c"), -40,-90);
    move(-30,-90);
    width = 88;
    resizeBoard();
    key("Escape");
    up(-30,-90);
    expect(Math.abs(labelPoint("c").y - labelPoint("b").y)).toBeGreaterThanOrEqual(29);
    expect((await call()).board.labels).toEqual(manual);
  } finally {
    spy.mockRestore();
  }
});

test("F07 a same-project refresh cannot drop a captured rectangle or label gesture", async () => {
  const call = await start(withLabels(labelLine));
  down(label("c"), -160,-100,shift);
  expect((await call.poll(docs)).dragging).toBe(true);
  expect(captured.has(7)).toBe(true);
  move(180,10);
  expect(find(".rg-marquee")).toBeTruthy();
  up(180,10);
  expect((await call()).selected).toEqual(["t","o"]);
  down(label("c"),-160,-100);
  move(-116,-100);
  const renamed = docs.map(d => d.id === "b" ? {...d, label:"강화 +30%"} : d);
  expect((await call.poll(renamed)).dragging).toBe(true);
  up(-116,-100);
  await vi.waitFor(() => expect(label("b").textContent).toContain("강화 +30%"));
  expect(labelPoint("b").x).toBe(32);
  expect(labelPoint("m").x).toBe(180);
  down(label("b"),32,-100);
  move(56,-100);
  await call.poll(docs);
  key("Escape");
  up(56,-100);
  await vi.waitFor(() => expect(label("b").textContent).toContain("강화 효과"));
  expect(labelPoint("b").x).toBe(32);
  down(label("b"),32,-100);
  move(56,-100);
  expect((await call.poll(docs.filter(d => d.id !== "b"))).dragging).toBe(false);
  up(56,-100);
  expect(label("b")).toBeNull();
  expect(labelPoint("m").x).toBe(180);
});

test("F07 a poll between right press and release preserves the new menu for the same objects", async () => {
  const call = await start();
  click(card("o"), shift);
  down(card("t"), -180,0,right);
  expect((await call.poll(docs)).dragging).toBe(true);
  up(-180,0,right);
  await Promise.resolve();
  expect(find("[data-graph-action=related]")).toBeTruthy();
  expect(active()).toEqual(["t","o"]);
  await call.poll(docs);
  expect(find("[data-graph-action=hide]")).toBeTruthy();
  key("Escape");
  expect(find("[data-graph-action=hide]")).toBeNull();
});

test("F07 dragging a label never displaces a card even across undo and reload", async () => {
  const call = await start();
  click(row("b"));
  const before = (await call()).board;
  down(label("c"),0,0);
  move(64,0);
  expect(labelPoint("c")).toEqual({x:64,y:0});
  expect(card("o").style.left).toBe("180px");
  expect(card("t").style.left).toBe("-180px");
  expect((await call()).board).toEqual(before);
  key("Escape");
  up(64,0);
  expect((await call()).board).toEqual(before);
  down(label("c"),0,0);
  up(64,0);
  expect(card("o").style.left).toBe("180px");
  expect(active()).toEqual(["t"]);
  expect(marked("mark")).toEqual(["b"]);
  key("z",ctrl);
  expect((await call()).board.positions).toEqual(positions);
  expect(labelPoint("c")).toEqual({x:0,y:0});
  key("y",ctrl);
  expect(card("o").style.left).toBe("180px");
  await workspace.flushPersonal();
  await start(saved().at(-1));
  expect(card("o").style.left).toBe("180px");
  expect(labelPoint("c")).toEqual({x:64,y:0});
});

test("F07 closing the gap between connected cards detours the label instead of moving the opposite card", async () => {
  const call = await start();
  down(card("t"),-180,0);
  move(-80,0);
  expect(card("o").style.left).toBe("180px");
  expect(labelPoint("c")).toEqual({x:50,y:80});
  move(-180,0);
  expect(card("o").style.left).toBe("180px");
  expect(labelPoint("c")).toEqual({x:0,y:0});
  up(-80,0);
  expect(card("o").style.left).toBe("180px");
  expect(active()).toEqual(["t"]);
  key("z",ctrl);
  expect((await call()).board.positions).toEqual(positions);
  down(card("u"),-180,150);
  up(-180,71);
  expect(card("t").style.top).toBe("0px");
  expect(labelPoint("b")).toEqual({x:-26,y:35.5});
});

test("F07 narrow saved gaps detour labels without changing restored card positions", async () => {
  const close = { ...view, placed:["t","o"], board:{ ...view.board,
    positions:[["t",{x:0,y:0}],["o",{x:200,y:0}]] } };
  await start(close);
  expect(card("t").style.left).toBe("0px");
  expect(card("o").style.left).toBe("200px");
  expect(labelPoint("c")).toEqual({x:100,y:80});
  expect(saved()).toHaveLength(0);
});

test("F07 a moving group keeps card clearance independent of intervening labels", async () => {
  const call = await start();
  click(card("u"), shift);
  down(card("t"), -180,0);
  up(52,0);
  expect((await call()).board.positions.map(([,p]) => p.x)).toEqual([52,212,52,212]);
  for (const [id, y] of [["c",0], ["d",150]]) {
    expect(labelPoint(id).x).toBe(132);
    expect(Math.abs(labelPoint(id).y - y)).toBeGreaterThanOrEqual(46.5);
  }
  expect(active()).toEqual(["t","u"]);
  key("z",ctrl);
  expect((await call()).board.positions).toEqual(positions);
});

test("F07 changing label width on resize never moves the cards", async () => {
  let width = 70;
  const size = vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockImplementation(function () {
    return this.dataset.mark ? width : 0;
  });
  try {
    await start({...view,placed:["t","o"],board:{...view.board,
      positions:[["t",{x:0,y:0}],["o",{x:240,y:0}]]}});
    expect(labelPoint("c")).toEqual({x:120,y:0});
    width = 90;
    resizeBoard();
    expect(card("o").style.left).toBe("240px");
    expect(labelPoint("c")).toEqual({x:120,y:80});
    width = 70;
    resizeBoard();
    expect(card("o").style.left).toBe("240px");
    expect(labelPoint("c")).toEqual({x:120,y:0});
    expect(saved()).toHaveLength(0);
  } finally {
    size.mockRestore();
  }
});

test("F07 a crowded automatic label cannot move a nearby card or a manual label", async () => {
  const call = await start({...view,placed:["t","o","u"],board:{...view.board,
    positions:[["t",{x:0,y:0}],["o",{x:200,y:0}],["u",{x:0,y:200}]],
    labels:[["b",{x:400,y:0}]]}});
  expect(card("o").style.left).toBe("200px");
  expect(labelPoint("b")).toEqual({x:400,y:0});
  expect(labelPoint("c")).toEqual({x:100,y:80});
  await call.refresh(docs);
  expect(card("o").style.left).toBe("200px");
  expect(labelPoint("b")).toEqual({x:400,y:0});
  expect(saved()).toHaveLength(0);
});

test("F07 adjoining narrow links never move cards or drift on redraw", async () => {
  const line = [["t",{x:0,y:0}],["o",{x:200,y:0}],["u",{x:400,y:0}]];
  const sheet = { ...view, placed:["t","o","u"], board:{...view.board,positions:line} };
  const links = [claims[0], {...claims[1],nodes:["o","u"]}];
  const call = await start(sheet,[...nodes,...links]);
  for (const order of [links, [...links].reverse(), links.map(edge =>
    ({...edge,nodes:[...edge.nodes].reverse()}))]) {
    await call.refresh([...nodes,...order]);
    expect((await call()).board.positions).toEqual(line);
    expect(labelPoint("c")).toEqual({x:100,y:80});
    expect(labelPoint("b")).toEqual({x:300,y:80});
  }
  expect(saved()).toHaveLength(0);
});

test("F07 a detoured label allows parallel group travel even on a tight sheet", async () => {
  const call = await start({...view, placed:["t","o"], board:{...view.board,
    positions:[["t",{x:0,y:0}],["o",{x:245,y:-45}]],
    bounds:{left:-77,right:322,top:-100,bottom:100}}});
  const hub = labelPoint("c");
  expect(hub.y).not.toBe(-22.5);
  click(card("o"),shift);
  down(card("t"),0,0);
  up(0,10);
  expect((await call()).board.positions).toEqual([["t",{x:0,y:10}],["o",{x:245,y:-35}]]);
  expect(labelPoint("c")).toEqual({x:hub.x,y:hub.y+10});
});

test("F07 a same-content poll after Escape preserves the measured card and list focus", async () => {
  const call = await start();
  const old = card("t");
  const item = find("[data-list=t]");
  down(old,-180,0);
  move(-156,12);
  key("Escape");
  up(-156,12);
  item.focus();
  await call.poll(structuredClone(docs));
  expect(old.isConnected).toBe(true);
  expect(card("t")).toBe(old);
  expect(old.style.left).toBe("-180px");
  expect(document.activeElement).toBe(item);
  const renamed = docs.map(d => d.id === "t" ? {...d, name:"새 증기터빈"} : d);
  await call.poll(renamed);
  expect(card("t").textContent).toContain("새 증기터빈");
  expect(find("[data-list=t]").textContent).toContain("새 증기터빈");
  expect(saved()).toHaveLength(0);
});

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

const releaseCtrl = () => window.dispatchEvent(new KeyboardEvent("keyup", { key: "Control" }));
const centre = id => [parseFloat(card(id).style.left), parseFloat(card(id).style.top)];

test("F07 pressing and releasing Ctrl snaps a grabbed centre without needing pointer motion", async () => {
  const call = await start();
  down(card("t"), -163, 9); // 17px right and 9px down from the card centre.
  move(-149, 20);
  expect(centre("t")).toEqual([-166,11]);
  key("Control", ctrl);
  expect(centre("t")).toEqual([-160,16]);
  expect(find(".rg-marquee")).toBeNull();
  expect((await call()).board.positions).toEqual(positions);
  key("Control", {code:"ControlRight", ctrlKey:true});
  window.dispatchEvent(new KeyboardEvent("keyup", {key:"Control",code:"ControlLeft",ctrlKey:true}));
  expect(centre("t")).toEqual([-160,16]);
  releaseCtrl();
  expect(centre("t")).toEqual([-166,11]);
  key("Control", ctrl);
  move(-144, 23, ctrl);
  expect(centre("t")).toEqual([-160,16]);
  move(-132, 30, ctrl);
  expect(centre("t")).toEqual([-144,16]);
  up(-132, 30, ctrl);
  releaseCtrl();
  expect(centre("t")).toEqual([-144,16]);
  await workspace.flushPersonal();
  expect(saved()).toHaveLength(1);
  expect(new Map(saved()[0].board.positions).get("t")).toEqual({x:-144,y:16});
  key("z",ctrl);
  expect((await call()).board.positions).toEqual(positions);
  key("y",ctrl);
  expect(centre("t")).toEqual([-144,16]);
});

test("F07 the dotted grid and snapped card share the board origin through pan and zoom", async () => {
  const camera = { x:37, y:-11, z:2 };
  const call = await start({...view,placed:["t"],board:{...view.board, camera,
    positions:[["t",{x:-43,y:21}]]}});
  down(card("t"), -49,31);
  move(-26,22,ctrl);
  expect(centre("t")).toEqual([-32,16]);
  up(-26,22,ctrl);
  const pitch = parseFloat(board.style.backgroundSize);
  expect(pitch).toBe(32);
  const corner = board.style.backgroundPosition.split(" ").map(parseFloat);
  const screen = [360+camera.x-32*camera.z,233+camera.y+16*camera.z];
  for (const i of [0,1]) expect(Number.isInteger((screen[i]-corner[i])/pitch-0.5)).toBe(true);
  expect((await call()).board.camera).toEqual(camera);
  await call("graph.zoomSet", {percent:50});
  down(card("t"),-7,5);
  up(3,12,ctrl);
  expect(centre("t")).toEqual([-16,32]);
  expect(parseFloat(board.style.backgroundSize)).toBe(8);
});

test("F07 group snapping uses the grabbed member and reversibly pushes neighbours", async () => {
  const call = await start();
  click(card("u"), shift);
  down(card("t"), -180,0);
  move(52,11);
  expect(centre("o")).toEqual([212,0]);
  key("Control",ctrl);
  expect(centre("t")).toEqual([48,16]);
  expect(centre("u")).toEqual([48,166]);
  expect(centre("o")).toEqual([208,0]);
  expect(centre("s")).toEqual([208,150]);
  releaseCtrl();
  expect(centre("t")).toEqual([52,11]);
  expect(centre("o")).toEqual([212,0]);
  up(52,11,ctrl);
  expect(active()).toEqual(["t","u"]);
  expect((await call()).representative).toBe("u");
  expect(centre("o")).toEqual([208,0]);
  key("z",ctrl);
  expect((await call()).board.positions).toEqual(positions);
});

test("F07 snapping respects sheet limits and cancelling never leaves a snap or a placement", async () => {
  const call = await start({...view,placed:["t"],board:{...view.board,
    positions:[["t",{x:0,y:0}]],bounds:{left:-120,top:-100,right:104,bottom:100}}});
  for (const reason of ["escape","cancel","blur"]) {
    down(card("t"),0,0);
    move(26,11);
    for (let i=0; i<3; i++) {
      key("Control",ctrl);
      expect(centre("t")).toEqual([27,16]);
      releaseCtrl();
      expect(centre("t")).toEqual([26,11]);
    }
    key("Control",ctrl);
    if (reason === "escape") key("Escape");
    if (reason === "cancel") point("cancel",26,11);
    if (reason === "blur") window.dispatchEvent(new Event("blur"));
    up(26,11,ctrl);
    releaseCtrl();
    expect(centre("t")).toEqual([0,0]);
    expect(board.classList.contains("rg-snapping")).toBe(false);
    expect((await call()).dragging).toBe(false);
  }
  expect(saved()).toHaveLength(0);
  down(card("t"),0,0);
  move(4,0,ctrl);
  key("Control",ctrl);
  expect(centre("t")).toEqual([0,0]);
  releaseCtrl();
  up(13,11);
  expect(centre("t")).toEqual([13,11]);
});

test("F07 plain drag moves a group once and undo also restores displaced neighbours", async () => {
  // Keep the original card-only 160px clearance check with labels manually
  // out of the way. GROUPROOM covers the same drag with intervening labels.
  const call = await start(withLabels([["c",{x:0,y:-100}],["d",{x:0,y:250}]]));
  click(card("u"), shift);
  down(card("t"), -180, 0);
  move(52, 0);
  expect(card("o").style.left).toBe("212px");
  move(52, 0, ctrl);
  expect(card("o").style.left).toBe("208px");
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

test("F08 both delete keys unplace the group without adding any hidden nodes", async () => {
  const call=await start();
  click(card("o"),shift);
  board.focus();
  for (const k of ["Delete","Backspace"]) {
    key(k);
    expect((await call()).hidden).toEqual([]);
    expect((await call()).placed.sort()).toEqual(["s","u"]);
    expect(find("[data-list=t]")).toBeTruthy();
    key("z",ctrl);
    expect(active()).toEqual(["t","o"]);
    expect(find("#work-notice").textContent).toBe("실행 취소 배치 삭제");
    expect((await call()).board.positions).toEqual(positions);
    key("y",ctrl);
    expect((await call()).hidden).toEqual([]);
    expect(find("#work-notice").textContent).toBe("다시 실행 배치 삭제");
    key("z",ctrl);
  }
});

test("F07 keyboard hide affects selected cards together and leaves source and other sheets intact", async () => {
  const call = await start();
  const {shortcuts} = await import("../../src/common.js");
  const previous = shortcuts.keymap().overrides;
  shortcuts.applyKeybindings([
    {command:"node.unplace",key:"Delete",aliases:[]},
    {command:"node.hide",key:"Backspace"},
  ]);
  click(card("o"), shift);
  board.focus();
  key("Delete", ctrl);
  expect(active()).toEqual(["t","o"]);
  try {
    key("Backspace");
  } finally {
    shortcuts.applyKeybindings(previous);
  }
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

test("F09C attaches the mixed selection once and keeps the draft across review",async()=>{
  const call=await start();
  await call("selection.set",{ids:["t","o"],claims:["c"]});
  const open=()=>key("P",{...ctrl,...shift,code:"KeyP"});
  const items=()=>[...document.querySelectorAll(".codex-item")];
  board.focus();
  open();
  const input=find("#palette-query");
  expect(document.activeElement).toBe(input);
  expect(items()).toHaveLength(0);
  input.value="비교해 줘";
  input.dispatchEvent(new Event("input"));
  key("Escape");
  const menu=()=>{
    down(card("t"),-180,0,right);
    up(-180,0,right);
    return find("[data-graph-action=codex]");
  };
  expect(menu().textContent).toContain("3개");
  find("[data-graph-action=codex]").click();
  expect(input.value).toBe("비교해 줘");
  expect(items()).toHaveLength(3);
  input.setSelectionRange(1,2);
  items()[2].dispatchEvent(new Event("pointerenter"));
  expect(find("#codex-preview").textContent).toContain("c.md");
  expect(document.activeElement).toBe(input);
  key("Escape");
  key("ArrowDown");
  expect(document.activeElement).toBe(items()[0].firstChild);
  expect(find("#codex-preview").hidden).toBe(false);
  key("Tab");
  key("Tab");
  expect(document.activeElement).toBe(items()[1].firstChild);
  expect(find("#codex-preview").textContent).toContain(items()[1].firstChild.textContent);
  key("Escape");
  expect(document.activeElement).toBe(input);
  key("Enter",{...ctrl,isComposing:true});
  expect(find("#codex-review")).toBeNull();
  key("Enter",ctrl);
  expect(find("#codex-review").textContent).toContain("출력 상한");
  key("Enter",{...ctrl,repeat:true});
  expect(find("#codex-review")).toBeTruthy();
  key("Enter",ctrl);
  expect(input.selectionStart).toBe(1);
  key("Enter");
  await vi.waitFor(()=>expect(find("#codex-status").textContent).toContain("복사하지 못했습니다"));
  key("Escape");
  expect(menu().disabled).toBe(true);
  key("Escape");
  key("`",{...ctrl,code:"Backquote"});
  expect(items()).toHaveLength(3);
  for(const item of items())item.querySelector("button:last-child").click();
  expect(items()).toHaveLength(0);
  expect(input.value).toBe("비교해 줘");
  key("`",ctrl);
  key("Escape");
  await start();
  open();
  expect(input.value).toBe("");
  expect(items()).toHaveLength(0);
  key("Escape");
});
