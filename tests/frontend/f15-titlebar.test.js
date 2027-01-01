import { expect, test, vi } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { mount, find } from "./fixture.js";

import { trackActivation } from "../../src/titlebar.js";
const ipc = mount("workspace.html", "main");
const title = "F15-P01 <제목 표시줄> · 개발";
vi.stubGlobal("__RULEGRAPH_CAPTION__", title);
vi.stubGlobal("__RULEGRAPH_SESSION_ID__", "test-session");
const channels = [];
vi.stubGlobal("BroadcastChannel", class {
  constructor(name) { this.name = name; channels.push(this); }
  postMessage = vi.fn();
  close = vi.fn();
});
const { control, shortcutSettings } = await import("../../src/workspace.js");
const { changeZoom } = await import("../../src/app-zoom.js");
const { shortcuts } = await import("../../src/common.js");

test("F15 activates only the pressed WebView on trusted input", () => {
  const target={addEventListener:vi.fn(),removeEventListener:vi.fn()};
  const invoke=vi.fn();
  const stop=trackActivation(target,invoke);
  const handler=target.addEventListener.mock.calls[0][1];
  handler({isTrusted:false});
  expect(invoke).not.toHaveBeenCalled();
  handler({isTrusted:true});
  expect(invoke.mock.calls).toEqual([["activate"]]);
  stop();
  expect(target.removeEventListener).toHaveBeenCalledWith("pointerdown",handler,true);
});

test("F15 product titles preserve the profile identifier", () => {
  const read = file => readFileSync(resolve("../..", file), "utf8");
  expect(JSON.parse(read("src-tauri/tauri.conf.json"))).toMatchObject({
    productName:"Z3 Rulebook", identifier:"local.gamerules.rulegraph.preview",
  });
  for (const page of ["index","detail","workspace","article"])
    expect(read("src/"+page+".html")).toContain("<title>Z3 Rulebook</title>");
  expect(read("src/markdown/theme-controls.js")).toContain('new Option("Z3 Rulebook","rulegraph")');
});

test("F15 the outer frame uses the quiet divider in both activation states", () => {
  const style = document.createElement("style");
  style.textContent = readFileSync(resolve(import.meta.dirname, "../../src/titlebar.css"), "utf8");
  document.head.append(style);
  try {
    // jsdom does not render pseudo-elements. Check their cascade here and
    // verify the actual light and dark colors in the native window suite.
    const frame = [...style.sheet.cssRules].filter(rule =>
      rule.selectorText?.includes(".titlebar") && rule.selectorText.includes("::before"));
    expect(frame.map(rule => rule.style.getPropertyValue("box-shadow")).filter(Boolean)).toEqual([
      "inset 0 0 0 1px var(--stroke)",
    ]);
  } finally {
    style.remove();
  }
});

test("F15 keeps the task in the OS title and routes only local controls", async () => {
  const bar = find(".titlebar");
  expect(bar).toBeTruthy();
  expect(document.title).toBe(title);
  expect(bar.textContent).not.toContain(title);
  expect(bar.querySelector("img, .caption-name")).toBeNull();
  expect(bar.querySelector("제목")).toBeNull();
  const buttons = [...bar.querySelectorAll("button[data-action]")];
  expect(buttons.map(b => b.getAttribute("aria-label"))).toEqual(["최소화", "최대화", "닫기"]);
  for (const button of buttons) button.click();
  expect(ipc.mock.calls.filter(([k]) => k === "caption_action")).toEqual(
    ["minimize", "toggle", "close"].map(action => ["caption_action", { action }]),
  );
  ipc.mockClear();
  bar.querySelector(".rg-worktop").dispatchEvent(new MouseEvent("mousedown", { bubbles:true, detail:2 }));
  expect(ipc).toHaveBeenCalledWith("caption_action", {action:"toggle"});
});

test("F15 unsaved installed sessions answer late zoom subscribers without profile writes", async () => {
  const live = channels.find(c => c.name === "rulegraph.zoom.session.test-session");
  expect(live).toBeDefined();
  await changeZoom(200);
  live.postMessage.mockClear();
  await live.onmessage({data:"request"});
  expect(live.postMessage).toHaveBeenCalledWith(200);
  expect(ipc.mock.calls.map(([name])=>name)).not.toContain("save_personal");
  await changeZoom(100);
});

test("F15 merges the toolbar and keeps tools out of caption actions", () => {
  const bar = find(".titlebar");
  expect(bar.parentElement).toBe(find(".rg-window"));
  expect(bar.contains(find("#choose"))).toBe(true);
  expect(bar.contains(find("#settings"))).toBe(false);
  expect(bar.contains(find("#help"))).toBe(false);
  expect(find("#rg-inspect").firstElementChild.contains(find("#issues"))).toBe(true);
  expect(find("#rg-inspect").contains(find("#review"))).toBe(true);
  const styles = document.createElement("style");
  styles.textContent = ["workspace.css", "canvases.css"].map(file =>
    readFileSync(resolve(import.meta.dirname, "../../src", file), "utf8")).join("\n");
  document.head.append(styles);
  const reader = document.createElement("div");
  reader.className = "reading";
  find("#rg-workbench").append(reader);
  try {
    for (const id of ["#rg-lib", "#rg-inspect-body", "#tree"]) {
      expect(getComputedStyle(find(id)).getPropertyValue("scrollbar-gutter"), id).toBe("auto");
    }
    expect(getComputedStyle(reader).getPropertyValue("scrollbar-gutter")).toBe("stable");
  } finally {
    reader.remove();
    styles.remove();
  }
  const choose = find("#choose");
  for (const detail of [1, 2])
    choose.dispatchEvent(new MouseEvent("mousedown", { bubbles:true, detail }));
  choose.dispatchEvent(new MouseEvent("contextmenu", { bubbles:true }));
  expect(ipc.mock.calls.some(([name])=>name==="caption_action")).toBe(false);
  bar.dispatchEvent(new MouseEvent("mousedown", {bubbles:true, detail:1}));
  expect(ipc).toHaveBeenCalledWith("caption_action",{action:"drag"});
});

test("F15 the shared bar follows committed WebView zoom including failed steps", async () => {
  const { currentZoom } = await import("../../src/app-zoom.js");
  for (const percent of [200, 50, 110, 100, 200]) {
    await changeZoom(percent);
    expect(currentZoom()).toBe(percent);
    expect(document.documentElement.style.getPropertyValue("--caption-scale")).toBe("");
  }
  ipc.mockRejectedValueOnce(Error("failed"));
  await expect(changeZoom(50)).rejects.toThrow("APPLY_UNCONFIRMED");
  expect(currentZoom()).toBe(200);
});

test("F15 settings are a separate reusable window and preserve CLI exclusion", async () => {
  let open = false;
  ipc.mockImplementation(async (cmd, args) => {
    if (cmd !== "settings_window") return;
    if (args.action === "open") open = true;
    if (args.action === "close") return false;
    return open;
  });
  const call = (command, args = {}) => control({command, args, project:null});
  expect((await call("settings.open")).dialogOpen).toBe(true);
  expect(find("#settings-sheet")?.open).toBeFalsy();
  expect((await call("settings.open")).dialogOpen).toBe(true);
  await expect(call("selection.set", {id:"o"})).rejects.toThrow("BUSY");
  let finished = false;
  const close = call("dialog.close", {dialog:"settings"}).then(result => { finished = true; return result; });
  await new Promise(resolve => setTimeout(resolve, 25));
  expect(finished).toBe(false);
  expect(shortcutSettings.isOpen()).toBe(true);
  open = false;
  window.dispatchEvent(new Event("settings-closed"));
  expect((await close).dialogOpen).toBe(false);
  expect(shortcutSettings.isOpen()).toBe(false);
});

test("F15 only the bound project edits the live shortcut writer", async () => {
  const channel = channels.find(c => c.name === "rulegraph.settings.test-session");
  expect(channel).toBeDefined();
  const writer = { edit: vi.fn(), flush: vi.fn().mockResolvedValue(true) };
  const keybindings = [{command:"graph.zoomIn",key:"F8",global:false},{command:"graph.fit",key:"F9",global:false}];
  shortcutSettings.bindProject({ project:"B", keybindings:[] }, writer);
  const send = project => channel.onmessage({ data:{type:"edit", project, keybindings} });
  send("A");
  await shortcutSettings.flush();
  expect(writer.edit).not.toHaveBeenCalled();
  const help = find("#help-sheet");
  help.open = true;
  try {
    send("B");
    expect(find('[data-help-command="settings.open"]').textContent).toBe("Ctrl+,");
    expect(find("#help-fit-key").textContent).toBe("F9");
  } finally {
    help.open = false;
  }
  expect(shortcuts.keymap().overrides).toEqual(keybindings);
  await shortcutSettings.flush();
  expect(writer.edit).toHaveBeenCalledExactlyOnceWith("keybindings", keybindings);
});

test("F15 locking drains an in-flight edit before the folder changes", async () => {
  const channel = channels.find(c => c.name === "rulegraph.settings.test-session");
  const writer = {edit:vi.fn(), flush:vi.fn().mockResolvedValue(true)};
  shortcutSettings.bindProject({project:"old",keybindings:[]},writer);
  await channel.onmessage({data:{type:"ready"}});
  const lock = shortcutSettings.lock(true);
  const keybindings = [{command:"graph.fit",key:"F9",global:false}];
  channel.onmessage({data:{type:"edit", project:"old", keybindings, sequence:1}});
  channel.onmessage({data:{type:"locked", project:"old"}});
  await lock;
  await shortcutSettings.flush();
  expect(writer.edit).toHaveBeenCalledExactlyOnceWith("keybindings",keybindings);
  shortcutSettings.lock(false);
  window.dispatchEvent(new Event("settings-closed"));
});

test("F15 recent confirmation keeps caption active while blocking workspace input", async () => {
  const confirm = find("#recent-confirm");
  expect(confirm.parentElement.matches(".rg-window")).toBe(true);
  confirm.show = () => { confirm.open = true; };
  confirm.close = () => { confirm.open = false; };
  try {
    find("#recent-erase").click();
    expect(confirm.open).toBe(true);
    expect(find("#work").inert).toBe(true);
    expect(find("footer").inert).toBe(true);
    expect(find(".titlebar").closest("[inert]")).toBeNull();
    window.dispatchEvent(new KeyboardEvent("keydown", {key:"Escape", cancelable:true}));
    await Promise.resolve();
    expect(confirm.open).toBe(false);
    expect(find("#work").inert).toBe(false);
  } finally {
    delete confirm.show;
    delete confirm.close;
  }
});

test("F15 releasing help never steals the next verification focus", async () => {
  const help = find("#help"), dialog = find("#help-sheet"), issues = find("#issues");
  const header = find("#choose").closest(".rg-header");
  const disabled = issues.disabled;
  const work = find("#work"), hidden = work.hidden;
  work.hidden = false;
  issues.disabled = false;
  dialog.show = () => { dialog.open = true; };
  // Native close events arrive on a later task, after the open attribute
  // is removed and the next keyboard action can already be dispatched.
  dialog.close = () => { dialog.open = false; };
  try {
    help.focus();
    help.click();
    expect(header.inert).toBe(true);
    expect(work.inert).toBe(true);
    expect(find(".titlebar").closest("[inert]")).toBeNull();
    window.dispatchEvent(new KeyboardEvent("keydown", {key:"Escape", cancelable:true}));
    await Promise.resolve();
    expect(dialog.open).toBe(false);
    expect(header.inert).toBe(false);
    expect(work.inert).toBe(false);
    expect(document.activeElement).toBe(help);
    issues.focus();
    dialog.dispatchEvent(new Event("close"));
    expect(document.activeElement).toBe(issues);
  } finally {
    dialog.dispatchEvent(new Event("close"));
    issues.disabled = disabled;
    work.hidden = hidden;
    delete dialog.show;
    delete dialog.close;
  }
});

test("F15 recent history confirmation blocks the workspace but keeps window controls available", async () => {
  const dialog = find("#recent-confirm"), work = find("#work"), tab = find("#recent-tab");
  const hidden = work.hidden;
  work.hidden = false;
  dialog.showModal = vi.fn();
  dialog.show = () => { dialog.open = true; };
  dialog.close = () => { dialog.open = false; };
  try {
    find("#recent-erase").click();
    expect(dialog.showModal).not.toHaveBeenCalled();
    expect(dialog.open).toBe(true);
    expect(dialog.parentElement).toBe(find(".rg-window"));
    expect(work.inert).toBe(true);
    expect(find("footer").inert).toBe(true);
    expect(find(".titlebar header").inert).toBe(true);
    const toggle = find(".titlebar [data-action=toggle]");
    toggle.click();
    expect(ipc).toHaveBeenCalledWith("caption_action", {action:"toggle"});
    expect(dialog.open).toBe(true);
    window.dispatchEvent(new KeyboardEvent("keydown", {key:"Escape", cancelable:true}));
    await Promise.resolve();
    expect(dialog.open).toBe(false);
    expect(work.inert).toBe(false);
    expect(find("footer").inert).toBe(false);
    expect(document.activeElement).toBe(tab);
  } finally {
    dialog.open = false;
    work.hidden = hidden;
    delete dialog.showModal;
    delete dialog.show;
    delete dialog.close;
  }
});

test("F15 titlebar input dismisses the graph menu without swallowing the window action", async () => {
  const { graphMenu } = await import("../../src/graph-menu.js");
  const menu = graphMenu(vi.fn());
  const bar = vi.spyOn(find(".titlebar"), "getBoundingClientRect")
    .mockReturnValue(new DOMRect(0, 0, 800, 41));
  const press = (el, type) => el.dispatchEvent(new MouseEvent(type, {
    bubbles:true, cancelable:true, button:0, detail:1,
  }));
  for (const [selector, direct] of [
    ["#rg-board", false], ["#choose", false], [".project-slot", true], ["[data-action=toggle]", true],
  ]) {
    const target = find(selector);
    menu.open({x:10, y:10}, "노드", [["hide","숨기기",vi.fn()]]);
    expect(parseFloat(find(".rg-graph-menu").style.top)).toBeGreaterThanOrEqual(41);
    expect(press(target, "pointerdown")).toBe(direct);
    expect(menu.visible()).toBe(false);
    if (direct) press(target, "mousedown");
    expect(press(target, "click")).toBe(direct);
  }
  expect(ipc.mock.calls.filter(([cmd])=>cmd==="caption_action")).toEqual([
    ["caption_action",{action:"drag"}], ["caption_action",{action:"toggle"}],
  ]);
  bar.mockRestore();
});

test("F15 closing settings preserves a new workspace focus", async () => {
  const settings = find("#settings"), board = find("#rg-board");
  const work = find("#work"), hidden = work.hidden;
  ipc.mockResolvedValue(true);
  work.hidden = false;
  try {
    settings.focus();
    expect(await shortcuts.commands.run("settings.open")).toBe(true);
    board.focus();
    expect(document.activeElement).toBe(board);
    window.dispatchEvent(new Event("settings-closed"));
    expect(document.activeElement).toBe(board);
  } finally {
    work.hidden = hidden;
  }
});

test("F15 caption presses release palette focus and retain the Codex draft",async()=>{
  const board=find("#rg-board"),field=find("#palette-query"),host=find("#command-palette");
  ipc.mockImplementation(async cmd=>cmd==="choose_folder"?{
    project:"focus",folder:"발전 설비",revision:1,watching:true,warnings:[],docs:[],
    report:{state:"none",issues:[],checks:{}},personal:{appZoom:100,keybindings:[]},
  }:null);
  find("#choose").click();
  await vi.waitFor(()=>expect(find("#choose").disabled).toBe(false));
  board.focus();
  await shortcuts.commands.run("commandPalette.open");
  expect(document.activeElement).toBe(field);
  const title=find(".rg-worktop");
  title.dispatchEvent(new PointerEvent("pointerdown",{button:0,bubbles:true,cancelable:true}));
  title.dispatchEvent(new MouseEvent("mousedown",{button:0,bubbles:true,cancelable:true,detail:1}));
  expect(ipc).toHaveBeenCalledWith("caption_action",{action:"drag"});
  expect(host.hasAttribute("data-open")).toBe(false);
  expect(document.activeElement.id).toBe("rg-board");
  await shortcuts.commands.run("codex.open");
  field.value="보존할 초안";
  field.dispatchEvent(new Event("input"));
  field.dispatchEvent(new PointerEvent("pointerdown",{button:0,bubbles:true}));
  expect(document.activeElement).toBe(field);
  window.dispatchEvent(new Event("rulegraph-caption-press"));
  expect(host.hasAttribute("data-open")).toBe(false);
  expect(document.activeElement.id).toBe("rg-board");
  await shortcuts.commands.run("codex.open");
  expect(field.value).toBe("보존할 초안");
  field.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",bubbles:true,cancelable:true}));
});

test("F15 a failed close keeps edits and offers explicit discard", async () => {
  const project = "close-failure";
  ipc.mockImplementation(async command => {
    if (command === "save_personal") throw Error("저장 실패");
    if (command === "choose_folder") return {
      project,folder:"발전 설비",revision:1,watching:true,warnings:[],docs:[],keybindings:[],
      report:{ state:"none",issues:[],checks:{},message:"" },
      personal:{ workspace:null,appZoom:100,notice:"",keybindings:[] },
    };
  });
  find("#choose").click();
  await vi.waitFor(()=>expect(find("#choose").disabled).toBe(false));
  const channel = channels.find(c => c.name === "rulegraph.settings.test-session");
  const keybindings = [{command:"graph.fit",key:"F7",global:false}];
  channel.onmessage({data:{type:"edit",project,keybindings,sequence:2}});
  window.dispatchEvent(new Event("workspace-close"));
  await vi.waitFor(()=>expect(find("#retry-save").hidden).toBe(false));
  expect(ipc.mock.calls.some(([c])=>c==="workspace_close")).toBe(false);
  expect(shortcuts.keymap().overrides).toEqual(keybindings);
  expect(find("#discard-exit")?.hidden).toBe(false);
  find("#discard-exit").click();
  await vi.waitFor(()=>expect(ipc).toHaveBeenCalledWith("workspace_close",{proceed:true}));
});
