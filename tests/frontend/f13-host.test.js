import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { find, mountPage } from "./page-fixture.js";

const ipc = mountPage("workspace.html", "main");
vi.stubGlobal("__RULEGRAPH_CAPTION__", "설정");
vi.stubGlobal("__RULEGRAPH_SESSION_ID__", "f13-host");
vi.stubGlobal("__RULEGRAPH_DEV_SUFFIX__", " [F13]");
let channel;
vi.stubGlobal("BroadcastChannel", class {
  constructor(name) { if (name === "rulegraph.settings.f13-host") channel = this; }
  postMessage = vi.fn();
  close = vi.fn();
});
let control, shortcutSettings, flushPersonal, currentZoom, waitForZoom;
beforeEach(async () => {
  channel = undefined;
  ipc.mockImplementation(cmd => cmd === "dev_zoom" ? 200 : null);
  ({ control, shortcutSettings, flushPersonal } = await import("../../src/workspace.js"));
  ({ currentZoom, waitForZoom } = await import("../../src/app-zoom.js"));
  await waitForZoom();
  ipc.mockReset();
});
const send = (type, project, data = {}) => channel.onmessage({data:{type, project, ...data}});
const messages = type => channel.postMessage.mock.calls.map(([m]) => m).filter(m => m.type === type);
const catalog = (project, appearance) => ({
  project, folder:project, revision:1, watching:true, warnings:[], docs:[], keybindings:[],
  report:{state:"none", issues:[], checks:{}, message:""},
  personal:{workspace:null, keybindings:[], appearance},
});
afterEach(() => window.dispatchEvent(new Event("settings-closed")));
const choose = async () => {
  find("#choose").click();
  await vi.waitFor(() => expect(find("#choose").disabled).toBe(false));
};

test("F18 pending window close blocks new canvas edits and restores shortcuts after a failed close",async()=>{
  let rejectClose;
  ipc.mockImplementation((cmd,args)=>{
    if (cmd==="choose_folder") return catalog("closing-canvas");
    if (cmd==="workspace_close" && args.proceed)
      return new Promise((_,reject)=>{ rejectClose=reject; });
    return true;
  });
  await choose();
  const root=find("#rg-workbench");
  const press=(key,shiftKey=false)=>document.body.dispatchEvent(new KeyboardEvent("keydown",{
    key,ctrlKey:true,shiftKey,bubbles:true,cancelable:true,
  }));
  const edits=()=>ipc.mock.calls.filter(([cmd])=>cmd==="save_personal").length;
  const tabs=()=>document.querySelectorAll("[data-work-tab]").length;
  window.dispatchEvent(new Event("workspace-close"));
  await vi.waitFor(()=>expect(rejectClose).toBeTypeOf("function"));
  const before=edits();
  try {
    expect(root.inert).toBe(true);
    for (const [key,shift] of [["t",false],["e",true],["s",false],["s",true]]) {
      expect(press(key,shift)).toBe(true);
    }
    expect(tabs()).toBe(1);
    expect(find("#explorer").hidden).toBe(true);
    expect(edits()).toBe(before);
  } finally {
    rejectClose(Error("close rejected"));
    await vi.waitFor(()=>expect(root.inert).toBe(false));
  }
  expect(press("t")).toBe(false);
  expect(tabs()).toBe(2);
  expect(press("e",true)).toBe(false);
  expect(find("#explorer").hidden).toBe(false);
  await flushPersonal();
});

test("F13 settings open uses live zoom and accepts only current reader requests", async () => {
  ipc.mockImplementation((cmd, args) => {
    if (cmd === "choose_folder") return catalog("here");
    if (cmd === "settings_window") return args.action === "open";
  });
  await choose();
  await send("reader-open-settings", "expired");
  expect(ipc).not.toHaveBeenCalledWith("settings_window", expect.objectContaining({action:"open"}));
  await send("reader-open-settings", "here");
  expect(ipc).toHaveBeenCalledWith("settings_window", {action:"open",appZoom:200});
  expect(shortcutSettings.isOpen()).toBe(true);
});

test("F13 host forwards applied main and reader zoom to open settings", async()=>{
  ipc.mockImplementation(cmd=>cmd==="choose_folder" ? catalog("zoom-sync") : true);
  await choose();
  await send("ready");
  const board=find("#rg-board");
  board.dispatchEvent(new KeyboardEvent("keydown",{key:"-",code:"Minus",ctrlKey:true,bubbles:true,cancelable:true}));
  await waitForZoom();
  expect(messages("zoom-value").at(-1)).toMatchObject({project:"zoom-sync",percent:190});
  window.dispatchEvent(new StorageEvent("storage",{key:"rulegraph.preview.appZoom.v1",newValue:"200"}));
  await waitForZoom();
  expect(messages("zoom-value").at(-1)).toMatchObject({project:"zoom-sync",percent:200});
  await Promise.all([-10,-10,10].map(delta=>send("zoom-step","zoom-sync",{delta})));
  await waitForZoom();
  expect(currentZoom()).toBe(190);
  await send("zoom-step","old-project",{delta:0});
  expect(currentZoom()).toBe(190);
  await send("zoom-step","zoom-sync",{delta:10});
  expect(currentZoom()).toBe(200);
});

test("F13 settings sync preserves F07 search and undo until the sheet is replaced", async () => {
  const project = "sheet-sync";
  const data = { ...catalog(project), docs:[{id:"t",kind:"node",name:"증기",nodes:[]}] };
  ipc.mockImplementation(cmd => ["choose_folder","refresh_folder"].includes(cmd) ? data : null);
  await choose();
  find("[data-list=t]").click();
  expect(find("[data-el=t]")).toBeTruthy();
  const folded = () => find("#rg-lib [data-group]").ariaExpanded==="false";
  find("#rg-lib [data-group]").click();
  expect(folded()).toBe(true);
  const query = () => control({command:"state",project,args:{}}).then(state=>state.query);
  await control({command:"search.set",project,args:{query:"증"}});
  data.personal.appearance = {theme:"dark"};
  await control({command:"sync", project, args:{personal:true,replaceSheet:false}});
  expect(await query()).toBe("증");
  expect(folded()).toBe(true);
  expect(find("[data-el=t]")).toBeTruthy();
  data.personal.pins = {version:1, folders:[], items:[{kind:"node",id:"t",name:"증기",folder:""}]};
  await control({command:"sync", project, args:{personal:true,replacePins:true}});
  find("#favorites-tab").click();
  expect(find('[data-pin-id="t"]')).toBeTruthy();
  data.personal.visits = {version:1, paused:false, items:[{id:"t",at:100}]};
  await control({command:"sync", project, args:{personal:true,replaceVisits:true}});
  find("#recent-tab").click();
  expect(find('[data-visit-id="t"]')).toBeTruthy();
  find("#elements-tab").click();
  expect(folded()).toBe(true);
  const board = find("#rg-board");
  board.focus();
  const undo = () => !board.dispatchEvent(new KeyboardEvent("keydown", {
    key:"z",ctrlKey:true,bubbles:true,cancelable:true,
  }));
  expect(undo()).toBe(true);
  expect(find("[data-el=t]")).toBeNull();
  await control({command:"search.set",project,args:{query:"증"}});
  expect(await query()).toBe("증");
  await control({command:"sync", project, args:{personal:true,replaceSheet:true}});
  expect(await query()).toBe("");
  expect(folded()).toBe(false);
  expect(undo()).toBe(false);
});

test("F13 personal sync replaces both writers even with unchanged keybindings", async () => {
  const project = "sync";
  let fail = true;
  ipc.mockImplementation((cmd) => {
    if (cmd === "choose_folder") return catalog(project, {theme:"light"});
    if (cmd === "refresh_folder") return catalog(project, {theme:"dark",snapDistance:26});
    if (cmd === "save_personal" && fail) throw Error("read only");
  });
  await choose();
  await send("ready");
  const sync = personal => control({command:"sync", project, args:{personal}});
  await sync(true);
  await waitForZoom();
  expect(document.documentElement.style.colorScheme).toBe("dark");
  expect(ipc).toHaveBeenCalledWith("set_snap_distance", {distance:26});
  const before = messages("snapshot").length;
  await sync(false);
  expect(messages("snapshot")).toHaveLength(before);
  send("edit", project, {keybindings:[{command:"graph.fit",key:"F9",global:false}], sequence:1});
  send("appearance", project, {appearance:{theme:"dark",size:20}});
  expect(await flushPersonal()).toBe(false);
  fail = false;
  await shortcutSettings.retry();
  expect(await flushPersonal()).toBe(true);
  expect(ipc.mock.calls.filter(([cmd]) => cmd === "save_personal")
    .map(([,args]) => Object.keys(args.change)[0]).sort()).toEqual([
    "appearance","appearance","keybindings","keybindings",
  ]);
});

test("F13 snap application errors survive file saves and retry without rewriting", async () => {
  const project = "snap";
  let fail = true;
  ipc.mockImplementation((cmd, args) => {
    if (cmd === "choose_folder") return catalog(project);
    if (cmd === "set_snap_distance" && args.distance === 22 && fail) throw Error("snap failed");
  });
  await choose();
  expect(ipc).toHaveBeenCalledWith("set_snap_distance", {distance:12});
  await send("ready");
  send("appearance", "expired", {appearance:{snapDistance:99}});
  expect(ipc).not.toHaveBeenCalledWith("set_snap_distance", {distance:99});
  send("appearance", project, {appearance:{snapDistance:22}});
  expect(await flushPersonal()).toBe(true);
  const status = () => messages("appearance-status").at(-1).appearanceStatus;
  expect(status()).toMatchObject({text:expect.stringContaining("스냅"),failed:true});
  expect(find("#retry-save").hidden).toBe(false);
  fail = false;
  await send("retry", project);
  expect(status()).toEqual({text:"저장됨",failed:false});
  expect(ipc.mock.calls.filter(([cmd,args]) => cmd === "set_snap_distance" && args.distance === 22)).toHaveLength(2);
  expect(ipc.mock.calls.filter(([cmd]) => cmd === "save_personal")).toHaveLength(1);
});

test("F13 development zoom keeps applied values and blocks exit and folder changes until saved", async () => {
  const project = "zoom";
  ipc.mockImplementation((cmd, args) => {
    if (cmd === "choose_folder") return {...catalog(project),personal:{available:false}};
    if (cmd === "set_app_zoom" && args.persist) return false;
  });
  await choose();
  await send("ready");
  await send("zoom", project, {percent:190});
  expect(currentZoom()).toBe(190);
  expect(await flushPersonal()).toBe(false);
  expect(find("#status").textContent).toContain("배율");
  expect(find("#retry-save").hidden).toBe(false);
  expect(messages("appearance-status").at(-1).appearanceStatus.failed).toBe(true);
  expect(messages("zoom-error")).toHaveLength(0);
  window.dispatchEvent(new Event("settings-closed"));
  await choose();
  expect(ipc.mock.calls.filter(([cmd]) => cmd === "choose_folder")).toHaveLength(1);
  window.dispatchEvent(new Event("workspace-close"));
  await vi.waitFor(() => expect(find("#discard-exit").hidden).toBe(false));
  expect(ipc).not.toHaveBeenCalledWith("workspace_close", {proceed:true});
  find("#retry-save").click();
  await vi.waitFor(() => expect(find("#retry-save").hidden).toBe(true));
  expect(ipc).toHaveBeenCalledWith("save_dev_zoom", {percent:190});
  expect(ipc.mock.calls.filter(([cmd]) => cmd === "set_app_zoom")).toHaveLength(1);
  expect(find("#discard-exit").hidden).toBe(true);
  expect(await flushPersonal()).toBe(true);
  window.dispatchEvent(new StorageEvent("storage", {key:"rulegraph.preview.appZoom.v1",newValue:"200"}));
  expect(await flushPersonal()).toBe(true);
  expect(currentZoom()).toBe(200);
  expect(ipc).toHaveBeenCalledWith("save_dev_zoom", {percent:200});
});

test("F13 imports only after flushing and rebinds the current folder", async () => {
  const project = "target";
  const calls = [];
  const source = catalog(project);
  source.personal.previousFolder = "source";
  ipc.mockImplementation((cmd,args) => {
    if (cmd === "choose_folder") return source;
    if (cmd === "save_personal") calls.push(cmd);
    if (cmd === "import_settings") {
      calls.push(cmd);
      expect(args).toEqual({project});
      return {...source, personal:{...source.personal,appearance:{theme:"dark",snapping:false,tray:true}}};
    }
  });
  await choose();
  await send("ready");
  await send("appearance",project,{appearance:{size:16}});
  await send("import-settings","expired");
  await send("import-settings",project);
  expect(calls).toEqual(["save_personal","import_settings"]);
  expect(messages("snapshot").at(-1).appearance).toMatchObject({theme:"dark",snapping:false,tray:true});
  expect(ipc).toHaveBeenCalledWith("set_window_behavior",expect.objectContaining({snapping:false,tray:true}));
});

test("F13 reader return restores the current inspector button after settings import only for the original selection", async () => {
  const project = "reader-return";
  const source = catalog(project);
  source.personal.previousFolder = "source";
  source.docs = [
    {id:"t", kind:"node", name:"증기터빈", nodes:[]},
    {id:"o", kind:"node", name:"석유 발전기", nodes:[]},
    {id:"c", kind:"relation", name:"출력 상한", nodes:["t","o"], text:"상한"},
  ];
  let docs = source.docs;
  ipc.mockImplementation((cmd,args) => {
    if (cmd === "choose_folder") return source;
    if (cmd === "open_article") return "reader-" + args.id;
    if (cmd === "settings_window") return args.action === "open";
    if (cmd === "import_settings") return {...source, docs,
      personal:{...source.personal,appearance:{theme:"dark"},documentTheme:{palette:"teal"}}};
  });
  const inspector = selector => find("#rg-inspect-body " + selector);
  const settings = find("#settings");
  const returned = id => window.dispatchEvent(new CustomEvent("rulegraph-return", {detail:"reader-" + id}));
  await choose();
  find("[data-list=t]").click();
  for (const selector of ["[data-node-open=t]", "[data-open=c]"]) {
    const button = inspector(selector);
    button.focus();
    button.click();
  }
  settings.focus();
  settings.click();
  await send("ready");
  await send("import-settings", project);
  expect(ipc).toHaveBeenCalledWith("open_article", {project,id:"c"});
  expect(messages("snapshot").at(-1).documentTheme.palette).toBe("teal");
  window.dispatchEvent(new Event("settings-closed"));
  expect(document.activeElement).toBe(settings);
  returned("c");
  expect(document.activeElement).toBe(inspector("[data-open=c]"));
  returned("t");
  expect(document.activeElement).toBe(inspector("[data-node-open=t]"));

  find("#explore").click();
  expect(find("#rg-inspect-body").hidden).toBe(true);
  settings.focus();
  returned("c");
  expect(document.activeElement).toBe(settings);
  find("#explore").click();
  find("[data-list=o]").click();
  expect(inspector("[data-node-open=o]")).toBeTruthy();
  expect(inspector("[data-open=c]")).toBeTruthy();
  settings.focus();
  returned("c");
  expect(document.activeElement).toBe(settings);

  find("[data-el=t]").click();
  expect(inspector("[data-node-open=t]")).toBeTruthy();
  docs = source.docs.filter(doc => doc.id !== "c");
  await send("ready");
  await send("import-settings", project);
  expect(inspector("[data-open=c]")).toBeNull();
  settings.focus();
  returned("c");
  expect(document.activeElement).toBe(settings);
  await flushPersonal();
});
