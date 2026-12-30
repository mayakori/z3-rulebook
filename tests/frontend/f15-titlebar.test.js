import { expect, test, vi } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { mount, find } from "./fixture.js";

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

test("F15 caption follows the native task and routes only local controls", async () => {
  const bar = find(".titlebar");
  expect(bar).toBeTruthy();
  expect(bar.querySelector("span").textContent).toBe(title);
  expect(bar.querySelector("제목")).toBeNull();
  const buttons = [...bar.querySelectorAll("button")];
  expect(buttons.map(b => b.getAttribute("aria-label"))).toEqual(["최소화", "최대화", "닫기"]);
  for (const button of buttons) button.click();
  expect(ipc.mock.calls.filter(([k]) => k === "caption_action")).toEqual(
    ["minimize", "toggle", "close"].map(action => ["caption_action", { action }]),
  );
  ipc.mockClear();
  bar.querySelector("span").dispatchEvent(new MouseEvent("mousedown", { bubbles:true, detail:2 }));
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

test("F15 compensates only committed WebView zoom including failed steps", async () => {
  const zoom = () => +document.documentElement.style.getPropertyValue("--caption-scale");
  for (const percent of [200, 50, 110, 100, 200]) {
    await changeZoom(percent);
    expect(zoom()).toBeCloseTo(100 / percent, 6);
  }
  ipc.mockRejectedValueOnce(Error("failed"));
  await expect(changeZoom(50)).rejects.toThrow("APPLY_UNCONFIRMED");
  expect(zoom()).toBe(0.5);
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
  const header = issues.closest(".rg-header");
  const disabled = issues.disabled;
  issues.disabled = false;
  dialog.show = () => { dialog.open = true; };
  // Native close events arrive on a later task, after the open attribute
  // is removed and the next keyboard action can already be dispatched.
  dialog.close = () => { dialog.open = false; };
  try {
    help.focus();
    help.click();
    expect(header.inert).toBe(true);
    expect(find(".titlebar").closest("[inert]")).toBeNull();
    window.dispatchEvent(new KeyboardEvent("keydown", {key:"Escape", cancelable:true}));
    await Promise.resolve();
    expect(dialog.open).toBe(false);
    expect(header.inert).toBe(false);
    expect(document.activeElement).toBe(help);
    issues.focus();
    dialog.dispatchEvent(new Event("close"));
    expect(document.activeElement).toBe(issues);
  } finally {
    dialog.dispatchEvent(new Event("close"));
    issues.disabled = disabled;
    delete dialog.show;
    delete dialog.close;
  }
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
