import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { find, mountPage } from "./page-fixture.js";

const ipc = mountPage("workspace.html", "main");
let workspace, shortcuts;
const sheet = () => find("#settings-sheet");
const all = (s) => [...document.querySelectorAll(s)];
const ids = () => all("#settings-sheet [data-command]:not([hidden])").map((el) => el.dataset.command);
const row = (id) => find('[data-command="' + id + '"]');
const slot = (id) => row(id).querySelector("[data-bind], [data-add-key]");
const key = (name) => find('[data-key="' + name + '"]');
const mod = (name) => find('[data-mod="' + name + '"]');
const act = (id, action) => row(id).querySelector("[data-" + action + "]").click();
const mode = (value) => find('[data-mode="' + value + '"]').click();
const cancel = () => find("[data-close-settings]").click();
const updates = () => shortcuts.keymap().overrides;

function press(key, opts = {}, type = "keydown") {
  const event = new KeyboardEvent(type, { key, bubbles: true, cancelable: true, ...opts });
  document.activeElement.dispatchEvent(event);
  return event.defaultPrevented;
}
function search(name) {
  const input = find("#shortcut-name");
  input.value = name;
  input.dispatchEvent(new Event("input", { bubbles: true }));
}
function open() {
  const button = find("#settings");
  expect(button, "설정 버튼").toBeTruthy();
  button.focus();
  button.click();
  expect(sheet().open).toBe(true);
  find("#shortcut-tab").click();
}
beforeEach(async () => {
  workspace = await import("../../src/workspace.js");
  ({ shortcuts } = await import("../../src/common.js"));
  // jsdom supplies the dialog element, without a native focus trap.
  if (sheet()) {
    sheet().showModal = function () { this.open = true; };
    sheet().close = function () {
      this.open = false;
      this.dispatchEvent(new Event("close"));
    };
  }
  shortcuts.applyKeybindings([]);
});
afterEach(() => {
  if (sheet()?.open) sheet().close();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

test("F13 opens appearance and shortcut tabs before folder selection and filters live commands", () => {
  expect(find("#welcome").hidden).toBe(false);
  expect(all("#settings")).toHaveLength(1);
  expect(find(".rg-window > footer > #help.corner-help + #settings.corner-help")).toBe(find("#settings"));
  expect(find("#settings").getAttribute("aria-label")).toBe("설정");
  expect(find("#settings .rg-i")).toBeTruthy();
  find("#settings").click();
  expect(sheet().open).toBe(true);
  expect(all("#settings-sheet [role=tab]").map(b => b.textContent.trim())).toEqual(["일반", "외형", "단축키"]);
  expect(find("#general-tab").getAttribute("aria-selected")).toBe("true");
  expect(document.activeElement).toBe(find("#general-tab"));
  clickTabAndFilter();
  find("#appearance-tab").click();
  expect(find("#shortcut-tab").getAttribute("aria-selected")).toBe("false");
  clickTabAndFilter();

  function clickTabAndFilter() {
    find("#shortcut-tab").click();
    mode("name");
    search("설정 열기");
    expect(ids()).toEqual(["settings.open"]);
  }
});

test("F13 opens a single settings tab before folder selection and filters live commands", () => {
  open();
  expect(all('#settings-sheet [role=tab][aria-selected=true]')).toEqual([find("#shortcut-tab")]);
  expect(all("#settings-sheet #shortcut-tab")).toHaveLength(1);
  expect(find("#shortcut-tab").textContent.trim()).toBe("단축키");
  expect(find("#shortcut-tab").getAttribute("aria-selected")).toBe("true");
  expect(new Set(ids())).toEqual(new Set(shortcuts.commands.list().map((c) => c.id)));
  expect(sheet().textContent).not.toContain("갤러리");
  expect(sheet().textContent).not.toContain("저장됨");
  expect(find("#shortcut-panel [role=switch]")).toBeNull();
  expect(document.activeElement).toBe(find("#shortcut-tab"));
  mode("name");
  expect(document.activeElement).toBe(find("#shortcut-name"));
  search("  ZOOMIN ");
  expect(ids()).toEqual(["app.zoomIn", "graph.zoomIn"]);
  search("상세 창");
  expect(ids()).toEqual(["document.open"]);
  search("없는 명령");
  expect(ids()).toEqual([]);
  expect(find("#shortcut-empty").hidden).toBe(false);
  cancel();
  expect(document.activeElement).toBe(find("#settings"));
  expect(ipc).not.toHaveBeenCalled();
});

test("F13 Ctrl comma opens settings and respects capture, replacement and removal", () => {
  const chord = () => press(",", { ctrlKey:true, code:"Comma" });
  const release = () => press(",", { ctrlKey:true, code:"Comma" }, "keyup");
  find("#settings").focus();
  expect(press(",", {ctrlKey:true, isComposing:true})).toBe(false);
  expect(press("<", {ctrlKey:true, shiftKey:true, code:"Comma"})).toBe(false);
  expect(chord()).toBe(true);
  release();
  expect(sheet().open).toBe(true);
  find("#shortcut-tab").click();
  expect(slot("settings.open").textContent).toBe("Ctrl + ,");
  mode("key");
  expect(chord()).toBe(true);
  expect(ids()).toEqual(["settings.open"]);
  expect(key(",").getAttribute("aria-pressed")).toBe("true");
  release();
  cancel();
  shortcuts.applyKeybindings([{command:"settings.open", key:"F4"}]);
  expect(chord()).toBe(false);
  expect(press("F4")).toBe(true);
  expect(sheet().open).toBe(true);
  cancel();
  shortcuts.applyKeybindings([{command:"-settings.open"}]);
  expect(chord()).toBe(false);
  expect(sheet().open).toBe(false);
});

test("F13 map retains the selected main key and filters exact modifier sets", () => {
  shortcuts.applyKeybindings([
    { command: "graph.fit", key: "Ctrl+Alt+J" },
    { command: "graph.zoomIn", key: "Ctrl+J" },
  ]);
  open();
  expect(mod("ctrl").getAttribute("aria-pressed")).toBe("true");
  expect(key("j").dataset.state).toBe("bound");
  expect(key("delete").dataset.state).toBe("other");
  key("j").click();
  expect(ids()).toEqual(["graph.zoomIn"]);
  expect(key("j").getAttribute("aria-pressed")).toBe("true");
  mod("alt").click();
  expect(ids()).toEqual(["graph.fit"]);
  mod("alt").click();
  expect(ids()).toEqual(["graph.zoomIn"]);
  key("j").click();
  expect(key("j").getAttribute("aria-pressed")).toBe("false");
  expect(ids()).toContain("app.zoomIn");
  expect(ids()).not.toContain("graph.fit");
  mod("ctrl").click();
  expect(ids()).toContain("graph.fit");
  key("backspace").click();
  expect(ids()).toEqual(["node.unplace"]);
  expect(key("delete").dataset.state).toBe("bound");
  key("delete").click();
  expect(ids()).toEqual(["node.unplace"]);
});

test("F13 key search synchronizes physical presses releases and focus without invoking commands", () => {
  open();
  mode("key");
  expect(document.activeElement).toBe(find("#shortcut-key"));
  expect(press("Control", { ctrlKey: true })).toBe(true);
  const ctrlCommands = [
    "app.zoomIn", "app.zoomOut", "app.zoomReset", "settings.open", "graph.undo", "graph.redo",
    "favorites.toggle", "commandPalette.open", "codex.attach", "rule.find", "library.toggle", "canvas.new", "canvas.close",
    ...Array.from({length:8}, (_,i) => "canvas.tab"+(i+1)), "canvas.lastTab", "canvas.save",
  ];
  expect(ids()).toEqual(ctrlCommands);
  expect(key("s").dataset.state).toBe("bound");
  press("Shift", {ctrlKey:true,shiftKey:true});
  expect(ids()).toEqual(expect.arrayContaining(["codex.open","canvas.saveAs","canvas.toggleExplorer"]));
  press("Shift", {ctrlKey:true}, "keyup");
  expect(key("t").dataset.state).toBe("bound");
  expect(key("w").dataset.state).toBe("bound");
  expect(row("canvas.close").textContent).toContain("현재 캔버스 탭 닫기");
  for (let i=1;i<=9;i++) expect(key(String(i)).dataset.state).toBe("bound");
  expect(row("canvas.lastTab").textContent).toContain("마지막 캔버스 탭으로 이동");
  expect(key("b").dataset.state).toBe("bound");
  press("Alt", { ctrlKey: true, altKey: true });
  expect(ids()).toEqual([]);
  press("Alt", { ctrlKey: true, altKey: true }, "keyup");
  expect(ids()).toEqual(ctrlCommands);
  expect(key(",").dataset.state).toBe("bound");
  expect(key("z").dataset.state).toBe("bound");
  expect(key("y").dataset.state).toBe("bound");
  press("Control", { ctrlKey: true }, "keyup");
  expect(ids()).toContain("node.unplace");
  expect(mod("ctrl").getAttribute("aria-pressed")).toBe("false");
  press("+", { code: "Equal", shiftKey: true, ctrlKey: true });
  press("Control", {}, "keyup");
  expect(ids()).toEqual(["app.zoomIn"]);
  expect(key("plus").getAttribute("aria-pressed")).toBe("true");
  press("0", { ctrlKey: true });
  expect(ids()).toEqual(["app.zoomReset"]);
  find("[data-reset-keys]").focus();
  press("F4");
  expect(ids()).toEqual(["app.zoomReset"]);
  find("#shortcut-key").focus();
  press("Escape");
  expect(ids()).toContain("node.unplace");
  expect(ipc).not.toHaveBeenCalled();
});

test("F13 captures one full chord cancels with Escape and runs only after closing", async () => {
  open();
  slot("app.zoomIn").click();
  expect(press("Control", { ctrlKey: true })).toBe(true);
  expect(slot("app.zoomIn").textContent).toContain("Ctrl");
  press("j", { ctrlKey: true, isComposing: true });
  expect(slot("app.zoomIn").dataset.capturing).toBe("true");
  expect(press("Escape")).toBe(true);
  expect(sheet().open).toBe(true);
  expect(updates()).toEqual([]);
  slot("app.zoomIn").click();
  press("F8");
  expect(row("app.zoomIn").dataset.customized).toBe("true");
  expect(slot("app.zoomIn").textContent).toContain("F8");
  expect(updates()).toEqual([{ command: "app.zoomIn", key: "F8", global: false }]);
  expect(press("F8")).toBe(false);
  expect(ipc).not.toHaveBeenCalled();
  cancel();
  expect(press("=", { ctrlKey: true })).toBe(false);
  expect(press("F8")).toBe(true);
  await vi.waitFor(() => expect(ipc).toHaveBeenCalledExactlyOnceWith("set_app_zoom", { percent: 110 }));
  open();
  expect(slot("app.zoomIn").textContent).toContain("F8");
  act("app.zoomIn", "restore-key");
  expect(updates()).toEqual([]);
  expect(row("app.zoomIn").querySelector("[data-restore-key]")).toBeNull();
});

test("F13 shows both conflicting commands and supports clearing and restoring a binding", () => {
  open();
  expect(slot("graph.fit").textContent.trim()).toBe("F");
  slot("graph.fit").click();
  press("0", { ctrlKey: true });
  const banner = find("#shortcut-conflicts");
  expect(banner.hidden).toBe(false);
  expect(banner.textContent).toContain("키 충돌 1건");
  expect(banner.textContent).toContain("화면에 맞추기");
  expect(banner.textContent).toContain("앱 배율 100%로 복원");
  expect(key("0").dataset.state).toBe("conflict");
  expect(key("0").querySelector("small").textContent).toBe("2");
  expect(all("[data-conflict=true]")).toHaveLength(2);
  act("app.zoomReset", "clear-key");
  expect(banner.hidden).toBe(true);
  expect(updates()).toContainEqual({ command: "-app.zoomReset" });
  expect(slot("app.zoomReset").getAttribute("aria-label")).toContain("단축키 추가");
  act("graph.fit", "clear-key");
  act("app.zoomReset", "restore-key");
  expect(updates()).toEqual([{ command: "-graph.fit" }]);
  expect(slot("graph.fit").getAttribute("aria-label")).toContain("단축키 추가");
  act("graph.fit", "restore-key");
  expect(slot("graph.fit").textContent.trim()).toBe("F");
  expect(updates()).toEqual([]);
  expect(banner.hidden).toBe(true);
});

test("F13 resets only registered rows after a continuous 900 ms hold", () => {
  vi.useFakeTimers();
  const unknown = [{ command: "future", key: "Alt+Y" }, { command: "-future.off" }];
  vi.spyOn(console, "warn").mockImplementation(() => {});
  shortcuts.applyKeybindings([{ command: "graph.fit", key: "F7", when: "!busy" }, ...unknown]);
  open();
  slot("graph.fit").click();
  press("F8");
  expect(updates()).toContainEqual({ command: "graph.fit", key: "F8", global: false, when: "!busy" });
  const button = find("[data-reset-keys]");
  const pointer = (type) => button.dispatchEvent(new MouseEvent(type, { bubbles: true, button: 0 }));
  pointer("pointerdown");
  vi.advanceTimersByTime(899);
  pointer("pointerleave");
  vi.advanceTimersByTime(100);
  expect(updates()).toHaveLength(3);
  button.focus();
  press(" ");
  vi.advanceTimersByTime(899);
  expect(updates()).toHaveLength(3);
  vi.advanceTimersByTime(1);
  expect(updates()).toEqual(unknown);
  expect(row("graph.fit").dataset.customized).toBe("false");
});

test("F13 releases capture and cancels unfinished reset on close or blur", () => {
  vi.useFakeTimers();
  const release = vi.spyOn(shortcuts, "capture");
  shortcuts.applyKeybindings([{ command: "graph.fit", key: "F8" }]);
  open();
  slot("node.unplace").click();
  window.dispatchEvent(new Event("blur"));
  expect(slot("node.unplace").dataset.capturing).toBe("false");
  slot("node.unplace").click();
  cancel();
  expect(press("F4")).toBe(false);
  open();
  const reset = find("[data-reset-keys]");
  reset.focus();
  press("Enter");
  cancel();
  vi.advanceTimersByTime(1000);
  expect(updates()[0].key).toBe("F8");
  expect(release).toHaveBeenCalledTimes(2);
  expect(press("F4")).toBe(false);
});

test("F13 exposes global scope only for eligible commands and preserves the Q20 key", () => {
  const remove = shortcuts.commands.register({
    id: "window.toggleMinimize", title: "창 최소화·복원", global: true, run: vi.fn(),
  });
  try {
    open();
    const switches = all("#shortcut-panel [role=switch]");
    expect(switches).toHaveLength(1);
    expect(switches[0].getAttribute("aria-checked")).toBe("true");
    switches[0].click();
    expect(updates()).toEqual([{ command: "window.toggleMinimize", global: false, key: "Ctrl+Alt+`" }]);
    act("window.toggleMinimize", "restore-key");
    expect(shortcuts.globalBindings()).toHaveLength(1);
    mode("key");
    expect(shortcuts.globalBindings()).toEqual([]);
    cancel();
    expect(shortcuts.globalBindings()).toHaveLength(1);
  } finally { remove(); }
});

test("F13 acknowledges only the latest F03 write and retries a failed change", async () => {
  vi.useFakeTimers();
  const first = Promise.withResolvers();
  const writer = {
    edit: vi.fn(), retry: vi.fn(),
    flush: vi.fn().mockReturnValueOnce(first.promise).mockResolvedValueOnce(false).mockResolvedValue(true),
  };
  const settings = workspace.shortcutSettings;
  settings.bindProject({ project: "A", keybindings: [] }, writer);
  open();
  slot("graph.fit").click();
  press("F2");
  slot("graph.fit").click();
  press("F3");
  await vi.advanceTimersByTimeAsync(299);
  expect(writer.edit).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  expect(writer.edit).toHaveBeenCalledExactlyOnceWith("keybindings", [
    { command: "graph.fit", key: "F3", global: false },
  ]);
  slot("graph.fit").click();
  press("F8");
  first.resolve(true);
  await vi.advanceTimersByTimeAsync(1);
  expect(find("#shortcut-status").textContent).not.toContain("저장됨");
  await vi.advanceTimersByTimeAsync(300);
  expect(find("#shortcut-retry").hidden).toBe(false);
  settings.bindProject({ project: "A", keybindings: [] }, writer);
  expect(updates()[0].key).toBe("F8");
  find("#shortcut-retry").click();
  await vi.advanceTimersByTimeAsync(1);
  expect(writer.retry).toHaveBeenCalledOnce();
  expect(find("#shortcut-status").textContent).toContain("저장됨");
  slot("graph.fit").click();
  press("F9");
  cancel();
  expect(writer.edit).toHaveBeenLastCalledWith("keybindings", [
    { command: "graph.fit", key: "F9", global: false },
  ]);
  settings.bindProject({ project: "B", keybindings: [] });
  await vi.advanceTimersByTimeAsync(500);
  expect(updates()).toEqual([]);
  expect(find("#shortcut-status").textContent).not.toContain("저장됨");
});

test("F13 shifted symbols share one physical map key and conflict count", () => {
  shortcuts.applyKeybindings([
    { command: "graph.fit", key: "Shift+!" },
    { command: "app.zoomIn", key: "shift+!" },
    { command: "app.zoomOut", key: "Shift+?" },
  ]);
  open();
  mode("key");
  press("!", { code: "Digit1", shiftKey: true });
  expect(key("1").dataset.state).toBe("conflict");
  expect(key("1").getAttribute("aria-pressed")).toBe("true");
  expect(key("1").querySelector("small").textContent).toBe("2");
  expect(ids()).toEqual(["app.zoomIn", "graph.fit"]);
  key("/").click();
  expect(ids()).toEqual(["app.zoomOut"]);
  expect(key("/").getAttribute("aria-pressed")).toBe("true");
  key("1").click();
  expect(ids()).toEqual(["app.zoomIn", "graph.fit"]);
  mod("shift").click();
  expect(ids()).toEqual([]);
  expect(key("1").dataset.state).toBe("other");
});

test("F13 restores focus to the visible toolbar when invoked from the verification menu", async () => {
  ipc.mockImplementation(async (cmd) => cmd === "choose_folder" ? {
    project: "menu", folder: "발전 설비", revision: 1, watching: true, warnings: [], docs: [],
    keybindings: [{ command: "settings.open", key: "F4" }],
    report: {
      state: "complete", message: "문제 1건", checks: {},
      issues: [{ kind: "violation", targets: ["c"], related: [], message: "출력 상한" }],
    },
  } : null);
  find("#choose").click();
  await vi.waitFor(() => expect(find("#issues").disabled).toBe(false));
  find("#issues").focus();
  press("ArrowDown");
  expect(document.activeElement.dataset.open).toBe("c");
  expect(press("F4")).toBe(true);
  expect(sheet().open).toBe(true);
  cancel();
  expect(find("#review").hidden).toBe(true);
  expect(document.activeElement).toBe(find("#issues"));
});

test("F13 identical folder refresh preserves key input and pending hold", () => {
  vi.useFakeTimers();
  const settings = workspace.shortcutSettings;
  const data = { project: "refresh", keybindings: [{ command: "graph.fit", key: "F7" }] };
  settings.bindProject(data);
  open();
  slot("graph.fit").click();
  settings.bindProject(structuredClone(data));
  expect(slot("graph.fit").dataset.capturing).toBe("true");
  press("Escape");
  const reset = find("[data-reset-keys]");
  reset.focus();
  press("Enter");
  vi.advanceTimersByTime(500);
  settings.bindProject(structuredClone(data));
  vi.advanceTimersByTime(400);
  expect(updates()).toEqual([]);
  mode("key");
  settings.bindProject(structuredClone(data));
  press("0", { ctrlKey: true });
  expect(ids()).toEqual(["app.zoomReset"]);
});
