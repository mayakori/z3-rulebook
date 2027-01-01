import { expect, test, vi } from "vitest";
import CM from "../../src/markdown/vendor/codemirror.min.js";
import { find, mount } from "./fixture.js";

const ipc = mount("article.html", "reader-tabkeys");
const visits = [];
vi.stubGlobal("BroadcastChannel", class {
  postMessage(data) { if (data.type === "visit") visits.push(data.id); }
  close() {}
});
vi.stubGlobal("__RULEGRAPH_CAPTION__", "상세");
Range.prototype.getClientRects ||= () => [];
Range.prototype.getBoundingClientRect ||= () => new DOMRect();
HTMLElement.prototype.scrollIntoView ||= () => {};
HTMLDialogElement.prototype.showModal ||= function () { this.open = true; };
HTMLDialogElement.prototype.close ||= function () { this.open = false; };

const active = () => find("#document-tabs [aria-selected=true]")?.dataset.id;
const tab = number => find("#reader-tab-" + (number - 1));
const press = (key, options = {}) => document.activeElement.dispatchEvent(new KeyboardEvent("keydown", {
  key, code: /^\d$/.test(key) ? "Digit" + key : "", ctrlKey: true, bubbles: true, cancelable: true, ...options,
}));
async function openReader(project, ids, keybindings = []) {
  const data = {
    project, revision: 1, appZoom: 100, keybindings,
    doc: { id: "cap", name: project, file: "cap.md", kind: "relation", text: "출력 상한", nodes: [] },
    body: "기본 설명", bodyStart: 1, contentVersion: "v1",
    nodes: [], related: [], report: { state: "none", issues: [], checks: {} },
    extras: ids.map(id => ({id, title: id, file: id + ".md", body: "설계 근거", bodyStart: 1,
      contentVersion: id, ...(id === "missing" && {error: "원본 확인 불가"})})),
  };
  let first = true;
  ipc.mockImplementation(async (command,args) => {
    if (command === "save_article_body") {
      const part = args.id===data.doc.id ? data : data.extras.find(x=>x.id===args.id);
      part.body = args.body;
      part.contentVersion = "v" + ++data.revision;
      return {id:args.id,ticket:"edit-" + data.revision,detail:data,contentVersion:part.contentVersion};
    }
    if (command !== "read_article" || !first) return null;
    first = false;
    return data;
  });
  await import("../../src/article.js");
  if (first) window.dispatchEvent(new Event("focus"));
  await vi.waitFor(() => expect(find("#document-title").textContent).toBe(project));
  find(".reading").focus();
  visits.length = 0;
}

test("F16 Ctrl+1 through Ctrl+9 select reader tabs in visual order and preserve navigation", async () => {
  const ids = ["sim", "oil", "x", "z", "y", "a", "b", "c", "last"];
  await openReader("출력 상한", ids);
  find(".reading").scrollTop = 72;
  for (const number of [4, 2, 6, 8, 3, 7, 5, 9, 1]) {
    expect(press(String(number))).toBe(false);
    expect(active()).toBe(["cap", ...ids][number - 1]);
    expect(tab(number).title).toContain("Ctrl+" + number);
    expect(tab(number).getAttribute("aria-keyshortcuts")).toBe("Control+" + number);
  }
  expect(tab(10).hasAttribute("aria-keyshortcuts")).toBe(false);
  expect(find(".reading").scrollTop).toBe(72);
  expect(press("1")).toBe(true);
  expect(visits).toEqual(["x", "sim", "y", "b", "oil", "a", "z", "c", "cap"]);
  find("#article-back").click();
  expect(active()).toBe("c");
  find("#article-forward").click();
  expect(active()).toBe("cap");
  expect(press("Tab", {shiftKey: true})).toBe(false);
  expect(active()).toBe("last");
  expect(press("f")).toBe(false);
  expect(document.activeElement).toBe(find("#palette-query"));
  expect(press("Tab")).toBe(false);
  expect(active()).toBe("cap");
  expect(press("f")).toBe(false);
  expect(document.activeElement).toBe(find("#palette-query"));
  expect(press("3")).toBe(false);
  expect(active()).toBe("oil");
  expect(document.activeElement).toBe(find(".reading"));
  expect(find("#document-title").textContent).toBe("출력 상한");
  expect(ipc.mock.calls.some(([name]) => ["navigate_article", "open_article"].includes(name))).toBe(false);
});

test("F16 holding Ctrl Tab cycles reader tabs in both directions until release", async () => {
  await openReader("연속 순환", ["sim", "missing", "oil"]);
  const cycle = (shiftKey, order) => {
    for (const [i, id] of order.entries()) {
      expect(press("Tab", {code:"Tab", shiftKey, repeat:i>0})).toBe(false);
      expect(active()).toBe(id);
    }
    document.activeElement.dispatchEvent(new KeyboardEvent("keyup", {key:"Tab", code:"Tab", bubbles:true}));
  };
  cycle(false, ["sim", "oil", "cap", "sim"]);
  expect(press("Tab", {code:"Tab", repeat:true, isComposing:true})).toBe(true);
  expect(active()).toBe("sim");
  press("e");
  await vi.waitFor(() => expect(find(".cm-content")).toBe(document.activeElement));
  cycle(true, ["cap", "oil", "sim"]);
  expect(document.activeElement).toBe(find(".cm-content"));
  expect(visits).toEqual(["sim", "oil", "cap", "sim", "cap", "oil", "sim"]);
  press("e");
});

test("F16 numbered tab shortcuts respect composition dialogs overrides and zoom", async () => {
  await openReader("단축키", ["missing", "sim", "oil", "other"], [
    {command: "app.zoomIn", key: "Ctrl+4"},
    {command: "-reader.tab5"},
  ]);
  for (const options of [{isComposing: true}, {keyCode: 229}, {altKey: true}, {shiftKey: true}, {metaKey: true}, {ctrlKey: false}])
    expect(press("3", options)).toBe(true);
  window.dispatchEvent(new Event("compositionstart"));
  expect(press("3")).toBe(true);
  window.dispatchEvent(new Event("compositionend"));
  find("#reader-conflict").open = true;
  expect(press("3")).toBe(true);
  find("#reader-conflict").open = false;
  for (const key of ["1", "2", "5", "6", "9"]) expect(press(key)).toBe(true);
  expect(press("PageDown", {code: "Numpad3"})).toBe(true);
  expect(press("4")).toBe(false);
  await vi.waitFor(() => expect(ipc).toHaveBeenCalledWith("set_app_zoom", {percent: 110}));
  expect(press("0")).toBe(false);
  await vi.waitFor(() => expect(ipc).toHaveBeenCalledWith("set_app_zoom", {percent: 100}));
  expect(active()).toBe("cap");
  expect(visits).toEqual([]);
  expect(find("#article-back").disabled).toBe(true);
  expect(press("3", {code: "Numpad3"})).toBe(false);
  expect(active()).toBe("sim");
  for (const number of [2, 4, 5]) {
    expect(tab(number).hasAttribute("aria-keyshortcuts")).toBe(false);
    expect(tab(number).title).not.toContain("Ctrl+" + number);
  }
  const {shortcuts} = await import("../../src/common.js");
  window.dispatchEvent(new CustomEvent("reader-appearance"));
  shortcuts.applyKeybindings([{command: "reader.tab1", key: "Ctrl+J"}]);
  await vi.waitFor(() => expect(tab(1).title).toContain("Ctrl+J"));
  expect(press("1")).toBe(true);
  expect(press("j")).toBe(false);
  expect(active()).toBe("cap");
});

test("F16 numbered tab shortcuts retain drafts and selections while editing", async () => {
  await openReader("초안", ["sim"]);
  const editor = () => CM.EditorView.findFromDOM(find(".cm-content"));
  press("e");
  await vi.waitFor(() => expect(find(".cm-content")).toBe(document.activeElement));
  editor().dispatch({changes: {from: 0, insert: "작성중 "}, selection: {anchor: 3, head: 0}});
  expect(press("2")).toBe(false);
  expect(active()).toBe("sim");
  expect(document.activeElement).toBe(find(".cm-content"));
  editor().dispatch({changes: {from: 0, insert: "추가 "}, selection: {anchor: 2}});
  expect(press("1")).toBe(false);
  expect(editor().state.doc.toString()).toBe("작성중 기본 설명");
  expect(editor().state.selection.main).toMatchObject({anchor: 3, head: 0});
  expect(press("2")).toBe(false);
  expect(editor().state.doc.toString()).toBe("추가 설계 근거");
  expect(editor().state.selection.main).toMatchObject({anchor: 2, head: 2});
  expect(document.querySelectorAll("#document-tabs .draft-dot")).toHaveLength(2);
  expect(ipc.mock.calls.some(([name]) => name === "save_article_body")).toBe(false);
  window.dispatchEvent(new CustomEvent("finish-body-edit", {detail: "reader"}));
  await vi.waitFor(() => expect(ipc).toHaveBeenCalledWith("finish_article_edit",{action:"reader",proceed:true}));
  expect(ipc.mock.calls.filter(([name]) => name === "save_article_body").map(([,args])=>args)).toEqual([
    {id:"cap",version:"v1",body:"작성중 기본 설명",project:"초안"},
    {id:"sim",version:"sim",body:"추가 설계 근거",project:"초안"},
  ]);
  expect(find(".draft-dot, dialog[open]")).toBeNull();
});
