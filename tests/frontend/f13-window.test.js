import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { find, mount } from "./fixture.js";

const ipc = mount("workspace.html", "settings");
// The native client keeps only the settings sheet before the shared toolbar loads.
find(".rg-window").replaceChildren(find("#settings-sheet"));
find("[data-close-settings]").remove();
find("#rg-workbench").classList.add("settings-window");
vi.stubGlobal("__RULEGRAPH_CAPTION__", "설정 — 테스트");
vi.stubGlobal("__RULEGRAPH_SESSION_ID__", "f13-test");
vi.stubGlobal("__RULEGRAPH_SETTINGS__", true);
const channels = [];
vi.stubGlobal("BroadcastChannel", class {
  constructor(name) { this.name = name; channels.push(this); }
  postMessage = vi.fn();
  close = vi.fn();
});
const { shortcuts } = await import("../../src/common.js");
const { installShortcutEditor } = await import("../../src/shortcut-settings.js");
const { settingsClient } = await import("../../src/settings-window.js");
const { resolveKeymap, DEFAULT_KEYBINDINGS } = await import("../../src/keymap.js");
const sheet = find("#settings-sheet");
sheet.show = () => { sheet.open = true; };
settingsClient(installShortcutEditor);
const channel = channels.find(c => c.name === "rulegraph.settings.f13-test");
const commands = [
  {id:"app.zoomIn", title:"앱 확대"}, {id:"graph.fit", title:"화면에 맞추기"},
  {id:"node.unplace", title:"노드 배치 삭제"},
];
const snapshot = (data = {}) => channel.onmessage({data: {
  type:"snapshot", project:"A", sequence:0, commands, keybindings:[], folder:"발전 설비",
  appearance: {theme:"system",font:"Noto Sans KR",size:14,snapDistance:12},
  tab:"appearance", locked:false, ...data,
}});
const click = sel => find(sel).click();
const row = id => find('[data-command="'+id+'"]');
const slots = id => [...row(id).querySelectorAll("[data-bind]")];
const send = (key, opts = {}) => document.activeElement.dispatchEvent(
  new KeyboardEvent("keydown", {key, bubbles:true, cancelable:true, ...opts}));
const messages = type => channel.postMessage.mock.calls.map(([m]) => m).filter(m => m.type === type);

beforeEach(async () => {
  await snapshot({project:"before"});
  await snapshot();
  channel.postMessage.mockClear();
});
afterEach(() => { vi.useRealTimers(); });

test("F13 locks both settings panels without disabling window controls", async () => {
  const lock = locked => channel.onmessage({data:{type:"lock",project:"A",locked}});
  expect(find(".titlebar #settings-title").textContent).toBe("설정 — 발전 설비");
  await snapshot({zoom:200});
  await lock(true);
  find(".titlebar [data-action=minimize]").focus();
  send("-", {ctrlKey:true,code:"Minus"});
  expect(find("#zoom").value).toBe("200");
  expect(find(".settings-layout").inert).toBe(true);
  expect(find(".titlebar [data-action=close]").closest("[inert]")).toBeNull();
  expect(messages("locked")).toHaveLength(1);
  await lock(false);
  expect(find(".settings-layout").inert).toBe(false);
  expect(messages("zoom")).toHaveLength(0);
});

test("F13 switches two tabs and cancels capture without erasing search", () => {
  expect([...sheet.querySelectorAll("[role=tab]")].map(b=>b.textContent.trim())).toEqual(["일반","외형","단축키"]);
  expect(find("#appearance-panel").hidden).toBe(false);
  expect(find("#shortcut-panel").hidden).toBe(true);
  const visible = selector => !find(selector).closest("[hidden]");
  click("#reader-theme-open");
  expect(visible("#reader-theme-open")).toBe(false);
  expect(visible("#document-theme")).toBe(true);
  click("#general-tab");
  expect(visible("#document-theme")).toBe(false);
  expect(visible("#snap-distance")).toBe(true);
  click("#appearance-tab");
  expect(visible("#document-theme")).toBe(true);
  click("#reader-theme-back");
  expect(visible("#reader-theme-open")).toBe(true);
  expect(visible("#snap-distance")).toBe(false);
  expect(document.activeElement).toBe(find("#reader-theme-open"));
  click("#shortcut-tab");
  const q = find("#shortcut-name");
  q.value = "zoom";
  q.dispatchEvent(new Event("input"));
  slots("app.zoomIn")[0].click();
  send("Control", {ctrlKey:true});
  expect(slots("app.zoomIn")[0].dataset.capturing).toBe("true");
  click("#appearance-tab");
  expect(slots("app.zoomIn")[0].dataset.capturing).toBe("false");
  click("#shortcut-tab");
  expect(q.value).toBe("zoom");
  expect(document.activeElement).toBe(find("#shortcut-tab"));
  expect(messages("edit")).toHaveLength(0);
  expect(messages("tab").at(-1).tab).toBe("shortcut");
});

test("F13 snap defaults to 12 and edits valid physical distances only", () => {
  click("#general-tab");
  const input = find("#snap-distance");
  expect(input.value).toBe("12");
  click("#snap-plus");
  expect(input.value).toBe("13");
  expect(messages("appearance").at(-1).appearance.snapDistance).toBe(13);
  input.focus();
  input.value = "0";
  input.dispatchEvent(new Event("input"));
  input.blur();
  expect(input.value).toBe("13");
  input.focus();
  input.value = "40";
  input.blur();
  expect(find("#snap-help").textContent).toContain("40px를 넘");
  click("#snap-reset");
  expect(input.value).toBe("12");
  expect(messages("appearance").at(-1).appearance.snapDistance).toBe(12);
});

test("F13 theme and type preview update together only after release", () => {
  click("[data-theme=dark]");
  click('[data-font="Malgun Gothic"]');
  expect(document.documentElement.style.colorScheme).toBe("dark");
  const slider = find("#size");
  slider.dispatchEvent(new MouseEvent("pointerdown", {button:0}));
  slider.value = "21";
  slider.dispatchEvent(new Event("input"));
  expect(find(".sample span").style.fontSize).toBe("21px");
  expect(messages("appearance")).toHaveLength(2);
  slider.dispatchEvent(new MouseEvent("pointerup"));
  expect(messages("appearance").at(-1).appearance).toEqual({
    theme:"dark",font:"Malgun Gothic",size:20,snapDistance:12,
  });
  expect(find("#length").textContent).toBe("20px");
  expect(messages("zoom")).toHaveLength(0);
});

test("F13 zoom shortcuts outside the stepper apply immediately and follow live changes", async () => {
  await snapshot({zoom:110});
  find("#appearance-tab").focus();
  const field=find("#zoom");
  send("-", {ctrlKey:true,code:"Minus"});
  expect(field.value).toBe("100");
  expect(messages("zoom-step").map(m=>m.delta)).toEqual([-10]);
  send("+",{ctrlKey:true,shiftKey:true,code:"Equal"});
  send("+",{ctrlKey:true,code:"NumpadAdd"});
  expect(messages("zoom-step").map(m=>m.delta)).toEqual([-10,10,10]);
  expect(field.value).toBe("120");
  expect(field.getAttribute("aria-valuetext")).toBe("120%");
  window.dispatchEvent(new Event("blur"));
  expect(messages("zoom")).toHaveLength(0);
  await channel.onmessage({data:{type:"zoom-value",project:"A",percent:110}});
  send("+",{ctrlKey:true,code:"NumpadAdd"});
  expect(messages("zoom-step").at(-1).delta).toBe(10);
  await channel.onmessage({data:{type:"zoom-value",project:"A",percent:150}});
  expect(field.value).toBe("150");
  await channel.onmessage({data:{type:"zoom-value",project:"expired",percent:130}});
  expect(field.value).toBe("150");
  send("0",{ctrlKey:true,code:"Digit0"});
  expect(messages("zoom-step").at(-1).delta).toBe(0);
  field.focus();
  field.value="140";
  field.dispatchEvent(new Event("input"));
  await channel.onmessage({data:{type:"zoom-value",project:"A",percent:110}});
  expect(field.value).toBe("140");
  field.blur();
  expect(messages("zoom").at(-1).percent).toBe(140);
});

test("F13 Ctrl wheel routes through the owner once without changing font size", () => {
  const size=find("#size").value;
  for(const selector of ["#size","#zoom","#appearance-tab"]){
    const event=new WheelEvent("wheel",{ctrlKey:true,deltaY:-120,bubbles:true,cancelable:true});
    find(selector).dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
  }
  expect(messages("zoom-step").map(m=>m.delta)).toEqual([10,10,10]);
  expect(find("#size").value).toBe(size);
  expect(find("#zoom").value).toBe("130");
  expect(messages("zoom")).toHaveLength(0);
});

test("F13 zoom commits once on leaving the group and never by timeout", () => {
  vi.useFakeTimers();
  const input = find("#zoom");
  input.focus();
  input.value = "150";
  input.dispatchEvent(new Event("input"));
  input.dispatchEvent(new WheelEvent("wheel",{bubbles:true,cancelable:true,deltaY:-120}));
  expect(input.value).toBe("160");
  vi.advanceTimersByTime(1200);
  expect(messages("zoom")).toHaveLength(0);
  find("#plus").focus();
  expect(messages("zoom")).toHaveLength(0);
  find("#zoom-controls").dispatchEvent(new Event("pointerleave"));
  find("#appearance-tab").focus();
  expect(messages("zoom").map(x=>x.percent)).toEqual([160]);
  input.focus();
  input.value="130";
  input.dispatchEvent(new Event("input"));
  send("Escape");
  input.blur();
  expect(messages("zoom")).toHaveLength(1);
  expect(ipc.mock.calls.filter(([name])=>name==="caption_action")).toHaveLength(0);
});

test("F13 ordered shortcut alternatives survive reload and individual removal", async () => {
  click("#shortcut-tab");
  const hide=row("node.unplace");
  expect(slots("node.unplace").map(b=>b.textContent)).toEqual(["Delete","Backspace"]);
  const remove = hide.querySelector("[data-clear-key='1']");
  remove.dispatchEvent(new MouseEvent("pointerover", {bubbles:true}));
  expect(remove.getAttribute("aria-label")).toContain("Backspace 단축키 제거");
  expect(remove.closest("[title]")).toBeNull();
  expect(find("#settings-sheet [role=tooltip]")).toBeNull();
  remove.click();
  const overrides=messages("edit").at(-1).keybindings;
  expect(resolveKeymap(DEFAULT_KEYBINDINGS, overrides).find(b=>b.command==="node.unplace").aliases).toEqual([]);
  await snapshot({keybindings:overrides,tab:"shortcut"});
  expect(slots("node.unplace")).toHaveLength(1);
  expect(slots("graph.fit").map(b=>b.textContent)).toEqual(["F"]);
  row("graph.fit").querySelector("[data-clear-key='0']").click();
  expect(slots("graph.fit")).toHaveLength(0);
  for(const key of ["Tab","PageDown","F8","F8"]) {
    row("graph.fit").querySelector("[data-add-key]").click();
    send(key,{ctrlKey:true});
  }
  expect(slots("graph.fit").map(b=>b.textContent)).toEqual(["Ctrl + Tab","Ctrl + Page Down","Ctrl + F8"]);
  slots("graph.fit")[1].click();
  send("F9");
  row("graph.fit").querySelector("[data-clear-key='0']").click();
  const keys=messages("edit").at(-1).keybindings;
  expect(keys.find(b=>b.command==="graph.fit")).toMatchObject({key:"F9",aliases:["Ctrl+F8"]});
  shortcuts.applyKeybindings(keys);
  expect(shortcuts.keymap().effective.find(b=>b.command==="graph.fit").aliases).toEqual(["Ctrl+F8"]);
  expect(row("graph.fit").querySelectorAll("kbd")).toHaveLength(0);
});

test("F13 keeps existing shortcuts when the second chord collides or is cancelled", () => {
  click("#shortcut-tab");
  row("app.zoomIn").querySelector("[data-add-key]").click();
  send("F8");
  row("graph.fit").querySelector("[data-add-key]").click();
  send("F8");
  expect(sheet.querySelectorAll(".ks-chip.collision")).toHaveLength(2);
  expect(find("#shortcut-conflicts").textContent).toContain("키 충돌 1건");
  slots("app.zoomIn")[1].click();
  send("Escape");
  expect(slots("app.zoomIn")[1].textContent).toBe("F8");
  expect(slots("graph.fit").map(b=>b.textContent)).toEqual(["F","F8"]);
  row("graph.fit").querySelector("[data-clear-key='1']").click();
  expect(slots("graph.fit").map(b=>b.textContent)).toEqual(["F"]);
  expect(find("#shortcut-conflicts").hidden).toBe(true);
  expect(slots("app.zoomIn")).toHaveLength(2);
});

test("F13 restores the applied preview when a drag snaps to the same size", () => {
  const slider = find("#size");
  slider.dispatchEvent(new MouseEvent("pointerdown", {button:0}));
  slider.value = "15";
  slider.dispatchEvent(new Event("input"));
  expect(find(".sample span").style.fontSize).toBe("15px");
  slider.dispatchEvent(new MouseEvent("pointerup"));
  expect(slider.value).toBe("14");
  expect(find("#length").textContent).toBe("14px");
  expect(find(".sample span").style.fontSize).toBe("14px");
  expect(find("#drag").textContent).toBe("");
  expect(messages("appearance")).toHaveLength(0);
});

test("F13 returning to the window does not restart key search capture", () => {
  click("#shortcut-tab");
  click('[data-mode="key"]');
  const field = find("#shortcut-key");
  send("F8");
  const query = field.textContent;
  expect(field.dataset.capturing).toBe("true");
  // Chromium blurs and restores the focused element around window deactivation.
  field.dispatchEvent(new FocusEvent("blur"));
  window.dispatchEvent(new Event("blur"));
  window.dispatchEvent(new Event("focus"));
  document.activeElement.dispatchEvent(new FocusEvent("focus"));
  expect(field.dataset.capturing).toBe("false");
  send("F9");
  expect(field.textContent).toBe(query);
  field.click();
  expect(field.dataset.capturing).toBe("true");
});

test("F13 general changes behavior and requests one whole import", async () => {
  click("#general-tab");
  expect(find("#general-panel").hidden).toBe(false);
  expect(find("#copy-all").disabled).toBe(true);
  expect(find("#tray").checked).toBe(false);
  expect(find("#snapping").checked).toBe(true);
  await snapshot({writable:true, previousFolder:"재료"});
  click("#snapping");
  expect(find("#snap").inert).toBe(true);
  click("#tray");
  expect(messages("appearance").at(-1).appearance).toMatchObject({tray:true,snapping:false});
  expect(find("#copy-info").textContent).toBe("재료 → 발전 설비");
  expect(find("#copy-all").textContent.trim()).toBe("직전 폴더에서 설정 가져오기");
  click("#copy-all");
  click("#copy-all");
  expect(messages("import-settings")).toEqual([{project:"A",type:"import-settings"}]);
});
