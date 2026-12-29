import { afterEach, expect, test, vi } from "vitest";
import { createCommandRegistry, createShortcuts } from "../../src/shortcuts.js";

const disposers = [];
afterEach(() => {
  while (disposers.length) disposers.pop()();
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

function press(key, opts = {}, target = window) {
  const ev = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...opts });
  target.dispatchEvent(ev);
  return ev.defaultPrevented;
}

function start(store, target) {
  const dispose = store.start(target);
  disposers.push(dispose);
  return dispose;
}

test("F05 registers ordered commands with validated arguments and awaited results", async () => {
  const commands = createCommandRegistry();
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  let enabled = false;
  const old = vi.fn();
  const first = commands.register({ id: "doc", title: "문서", run: old });
  commands.register({ id: "help", title: "도움말", run: old });
  let opened;
  const latest = commands.register({
    id: "doc", title: "상세 창",
    accepts: (id) => typeof id === "string",
    enabled: () => enabled,
    async run(id) { await Promise.resolve(); opened = id; },
  });
  expect(warn).toHaveBeenCalledTimes(1);
  first();
  expect(commands.list().map((c) => c.title)).toEqual(["상세 창", "도움말"]);
  expect(commands.get("unknown")).toBeUndefined();
  expect(await commands.run("unknown")).toBe(false);
  expect(await commands.run("doc", "c")).toBe(false);
  enabled = true;
  expect(await commands.run("doc", 5)).toBe(false);
  expect(await commands.run("help", "c")).toBe(false);
  expect(await commands.run("doc", "c")).toBe(true);
  expect(opened).toBe("c");
  expect(old).not.toHaveBeenCalled();
  latest();
  expect(await commands.run("doc", "c")).toBe(false);
});

test("F05 chooses the last registered candidate in list order without fallback", () => {
  let ready = false;
  const store = createShortcuts({
    defaults: [{ command: "first", key: "F2" }, { command: "last", key: "Ctrl+X", when: "ready" }],
    getContext: () => ({ ready }),
  });
  const first = vi.fn(), last = vi.fn(), late = vi.fn();
  store.commands.register({ id: "last", title: "마지막", run: last });
  store.commands.register({ id: "first", title: "처음", run: first });
  start(store);
  store.applyKeybindings([{ command: "future", key: "Ctrl+X" }, { command: "first", key: "ctrl+x" }]);
  expect(press("x", { ctrlKey: true })).toBe(false);
  ready = true;
  expect(press("X", { ctrlKey: true })).toBe(true);
  expect(press("x")).toBe(false);
  expect(press("x", { ctrlKey: true, altKey: true })).toBe(false);
  expect(press("x", { ctrlKey: true, shiftKey: true })).toBe(false);
  expect(first).not.toHaveBeenCalled();
  expect(last).toHaveBeenCalledOnce();
  const remove = store.commands.register({ id: "future", title: "추가", run: late });
  press("x", { ctrlKey: true });
  expect(late).toHaveBeenCalledOnce();
  remove();
  press("x", { ctrlKey: true });
  expect(last).toHaveBeenCalledTimes(2);
  store.applyKeybindings([{ command: "-last" }]);
  expect(press("x", { ctrlKey: true })).toBe(false);
  expect(press("F2")).toBe(true);
  expect(first).toHaveBeenCalledOnce();
});

test("F05 checks live focus guards IME and consumed events before dispatch", () => {
  let busy = true;
  const store = createShortcuts({
    defaults: [{ command: "toggle", key: "H", when: "rulesView && !inputFocused" }],
    getContext: () => ({ rulesView: true, busy }),
  });
  const run = vi.fn();
  store.commands.register({ id: "toggle", title: "전환", enabled: (ctx) => !ctx.busy, run });
  start(store);
  expect(press("h")).toBe(false);
  busy = false;
  document.body.innerHTML = '<input><textarea></textarea><select></select><div contenteditable="true" tabindex="0"><span></span></div><dialog open></dialog>';
  expect(press("h")).toBe(false);
  document.querySelector("dialog").remove();
  for (const el of document.body.children) {
    el.focus();
    expect(press("h")).toBe(false);
    expect(press("h", {}, el.firstElementChild || el)).toBe(false);
    el.blur();
  }
  const target = document.body;
  target.addEventListener("keydown", (ev) => ev.preventDefault(), { once: true });
  expect(press("h", {}, target)).toBe(true);
  expect(press("h", { isComposing: true })).toBe(false);
  expect(press("h", { keyCode: 229 })).toBe(false);
  target.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
  expect(press("h")).toBe(false);
  target.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true }));
  expect(run).not.toHaveBeenCalled();
  expect(press("h")).toBe(true);
  press("h", { repeat: true });
  expect(run).toHaveBeenCalledOnce();
});

test("F05 keeps a single listener through restarts replacements and pagehide", () => {
  const target = new EventTarget();
  const add = vi.spyOn(target, "addEventListener");
  const make = (run) => {
    const store = createShortcuts({ defaults: [{ command: "x", key: "F2" }] });
    store.commands.register({ id: "x", title: "처리", run });
    return store;
  };
  const old = vi.fn(), current = vi.fn();
  const store = make(old);
  const dispose = start(store, target);
  for (let i = 0; i < 4; i++) store.applyKeybindings([{ command: "x", key: "F3" }]);
  expect(add.mock.calls.filter(([type]) => type === "keydown")).toHaveLength(1);
  expect(press("F2", {}, target)).toBe(false);
  expect(press("F3", {}, target)).toBe(true);
  const stop = start(store, target);
  dispose();
  press("F3", {}, target);
  expect(old).toHaveBeenCalledTimes(2);
  start(make(current), target);
  stop();
  expect(press("F3", {}, target)).toBe(false);
  expect(press("F2", {}, target)).toBe(true);
  target.dispatchEvent(new Event("pagehide"));
  expect(press("F2", {}, target)).toBe(false);
  expect(current).toHaveBeenCalledOnce();
});

test("F05 reads a single live snapshot and ignores hidden modal ancestors", () => {
  document.body.innerHTML = '<section hidden><div role="dialog" aria-modal="true"></div></section>';
  const getContext = vi.fn(() => ({ busy: false }));
  const store = createShortcuts({ defaults: [{ command: "x", key: "F3", when: "!busy" }], getContext });
  const run = vi.fn();
  store.commands.register({ id: "x", title: "예시", enabled: (ctx) => !ctx.busy, run });
  start(store);
  expect(press("F3")).toBe(true);
  expect(getContext).toHaveBeenCalledOnce();
  document.querySelector("section").hidden = false;
  expect(press("F3")).toBe(false);
  expect(run).toHaveBeenCalledOnce();
});

test("F05 controlFocused includes the board and keyboard accessible separators", () => {
  const store = createShortcuts({ defaults: [{ command: "x", key: "Ctrl+J", when: "!controlFocused" }] });
  const run = vi.fn();
  store.commands.register({ id: "x", title: "이동", run });
  start(store);
  document.body.innerHTML = '<div role="separator" tabindex="0"></div><div id="rg-board" tabindex="0"></div>';
  for (const el of document.body.children) {
    el.focus();
    expect(press("j", { ctrlKey: true }, el)).toBe(false);
    el.blur();
  }
  expect(press("j", { ctrlKey: true })).toBe(true);
  expect(run).toHaveBeenCalledOnce();
});

test("F05 suppresses only a consumed held key until release or blur", () => {
  let menuOpen = false;
  const store = createShortcuts({
    defaults: [{ command: "toggle", key: "Enter", when: "!menuOpen" }],
    getContext: () => ({ menuOpen }),
  });
  const button = document.createElement("button");
  document.body.append(button);
  const run = vi.fn(() => { menuOpen = true; button.focus(); });
  store.commands.register({ id: "toggle", title: "열기", run });
  start(store);
  const repeat = () => press("Enter", { code: "Enter", repeat: true }, button);
  expect(repeat()).toBe(false);
  expect(press("Enter", { code: "Enter" })).toBe(true);
  expect(repeat()).toBe(true);
  expect(press("Tab", { repeat: true }, button)).toBe(false);
  button.dispatchEvent(new KeyboardEvent("keyup", { key: "Enter", code: "Enter", bubbles: true }));
  expect(repeat()).toBe(false);
  menuOpen = false;
  expect(press("Enter", { code: "Enter" })).toBe(true);
  window.dispatchEvent(new Event("blur"));
  expect(repeat()).toBe(false);
  expect(run).toHaveBeenCalledTimes(2);
});

test("F05 separates session capture and global presses from local keydown", async () => {
  let allowed = true;
  const combo = "Ctrl+Alt+`";
  function session() {
    const store = createShortcuts();
    const target = new EventTarget(), global = vi.fn(), local = vi.fn();
    store.commands.register({
      id: "window.toggleMinimize", title: "창 최소화·복원", global: true,
      enabled: () => allowed, run: global,
    });
    store.commands.register({ id: "local", title: "로컬", run: local });
    store.applyKeybindings([{ command: "local", key: combo }]);
    start(store, target);
    return { store, target, global, local };
  }
  const a = session(), b = session();
  const key = (target) => press("`", { ctrlKey: true, altKey: true }, target);
  expect(key(a.target)).toBe(false);
  expect(a.local).not.toHaveBeenCalled();
  expect(await a.store.runGlobal(combo)).toBe(true);
  expect(await a.store.runGlobal(combo, { repeat: true })).toBe(false);
  expect(a.global).toHaveBeenCalledOnce();
  const capture = vi.fn();
  const release1 = a.store.capture(capture);
  const release2 = a.store.capture(capture);
  release1();
  release1();
  expect(a.store.globalBindings()).toEqual([]);
  expect(press("Control", { ctrlKey: true }, a.target)).toBe(true);
  expect(capture.mock.calls[0][0]).toBeNull();
  expect(key(a.target)).toBe(true);
  expect(capture.mock.calls[1][0]).toBe(combo);
  expect(await a.store.runGlobal(combo)).toBe(false);
  expect(await b.store.runGlobal(combo)).toBe(true);
  a.store.applyKeybindings([
    { command: "window.toggleMinimize", key: "Alt+Ctrl+G", when: "never" },
    { command: "local", key: combo },
  ]);
  expect(a.store.globalBindings()).toEqual([]);
  release2();
  release2();
  expect(a.store.globalBindings().map((b) => b.key)).toEqual(["Alt+Ctrl+G"]);
  expect(await a.store.runGlobal(combo)).toBe(false);
  expect(key(a.target)).toBe(true);
  expect(a.local).toHaveBeenCalledOnce();
  expect(await a.store.runGlobal("Ctrl+Alt+g")).toBe(true);
  allowed = false;
  expect(await a.store.runGlobal("Ctrl+Alt+G")).toBe(false);
  expect(a.global).toHaveBeenCalledTimes(2);
  expect(b.global).toHaveBeenCalledOnce();
});

test("F05 filters unsupported globals and keeps only the last eligible binding", async () => {
  const store = createShortcuts({ defaults: [] });
  const ran = vi.fn();
  for (const id of ["one", "two", "local"])
    store.commands.register({ id, title: id, global: id !== "local", run: () => ran(id) });
  store.applyKeybindings(["one", "two", "local", "unknown"].map((command) => ({
    command, key: "F8", global: true,
  })));
  const stop = start(store);
  expect(store.globalBindings().map((b) => b.command)).toEqual(["two"]);
  expect(press("F8")).toBe(false);
  expect(await store.runGlobal("F8")).toBe(true);
  expect(ran).toHaveBeenCalledExactlyOnceWith("two");
  stop();
  expect(await store.runGlobal("F8")).toBe(false);
});
