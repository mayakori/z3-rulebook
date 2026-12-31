import { afterEach, expect, test, vi } from "vitest";
import {
  DEFAULT_KEYBINDINGS, parseKey, keyEventToSpec, normKey, parseWhen,
  readKeybindings, resolveKeymap, buildRows, computeOverrides,
} from "../../src/keymap.js";

afterEach(() => vi.restoreAllMocks());
const silence = () => vi.spyOn(console, "warn").mockImplementation(() => {});
const event = (key, options) => new KeyboardEvent("keydown", { key, ...options });

test("F05 normalizes one key and round trips exact modifiers", () => {
  expect(parseKey(" Meta + alt + CTRL + ShiFt + F12 ")).toEqual({
    ctrl: true, shift: true, alt: true, meta: true, key: "f12",
  });
  expect(parseKey("x")).toEqual({
    ctrl: false, shift: false, alt: false, meta: false, key: "x",
  });
  for (const bad of ["", "Ctrl", "Ctrl+Shift", "Hyper+X", "X+Y", "Ctrl++", "Ctrl+K Ctrl+C", "K C", null])
    expect(parseKey(bad)).toBeNull();
  for (const key of ["Control", "Alt", "Shift", "Meta", "Process", "Dead", "Unidentified"])
    expect(keyEventToSpec(event(key))).toBeNull();
  for (const key of ["x", "F5", "Enter", "Escape", "ArrowDown", " "]) {
    const spec = keyEventToSpec(event(key, { metaKey: true, ctrlKey: true, altKey: true, shiftKey: true }));
    expect(spec).toBe("Ctrl+Shift+Alt+Meta+" + (key === " " ? "Space" : key.toUpperCase() === "X" ? "X" : key));
    expect(parseKey(spec).key).toBe(key === " " ? "space" : key.toLowerCase());
  }
  expect(normKey("shift+CTRL+x")).toBe(normKey("Ctrl+Shift+X"));
  expect(normKey("Ctrl+X")).not.toBe(normKey("Ctrl+Shift+X"));
});

test("F05 serializes zoom keys without taking Ctrl Insert or extra modifiers", () => {
  const ctrl = (key, code, shiftKey = false) =>
    keyEventToSpec(event(key, { code, ctrlKey: true, shiftKey }));
  for (const [key, code, shift] of [["=", "Equal"], ["+", "Equal", true], ["=", "Equal", true], ["+", "NumpadAdd"]])
    expect(ctrl(key, code, shift)).toBe("Ctrl+Plus");
  for (const code of ["Minus", "NumpadSubtract"])
    expect(ctrl("-", code)).toBe("Ctrl+Minus");
  expect(ctrl("0", "Digit0")).toBe("Ctrl+0");
  expect(ctrl("Insert", "Numpad0")).toBe("Ctrl+Insert");
  expect(ctrl("_", "Minus", true)).not.toBe("Ctrl+Minus");
  expect(ctrl("+", "NumpadAdd", true)).toBe("Ctrl+Shift+Plus");
  expect(normKey("Ctrl+=")).toBe(normKey("Ctrl+Plus"));
  expect(normKey("Ctrl+Shift+=")).toBe(normKey("Ctrl+Plus"));
  expect(normKey("Ctrl+-")).toBe(normKey("ctrl+minus"));
});

test("F05 editing a key keeps the priority of appended commands", () => {
  const previous = [
    { command: "newer", key: "F4", when: "!busy" },
    { command: "existing", key: "F4" },
  ];
  const desired = new Map([
    ["existing", { key: "F4", global: false }], ["newer", { key: "F4", global: false }],
  ]);
  const updated = computeOverrides(desired, [], previous, new Set(desired.keys()));
  expect(resolveKeymap([], updated).map((b) => b.command)).toEqual(["newer", "existing"]);
});

test("F05 round trips defaults removed and reappended after a conflicting command", () => {
  const previous = [
    { command: "document.open", key: "F4" },
    { command: "-app.zoomIn" },
    { command: "app.zoomIn", key: "F4", when: "!busy" },
  ];
  const desired = new Map([
    ["app.zoomIn", { key: "F4", global: false }],
    ["document.open", { key: "F4", global: false }],
    ["app.zoomReset", { key: "F9", global: false }],
  ]);
  const saved = computeOverrides(desired, DEFAULT_KEYBINDINGS, previous, new Set(desired.keys()));
  const candidates = (items) => resolveKeymap(DEFAULT_KEYBINDINGS, items)
    .filter((item) => item.key === "F4").map(({ command, when }) => [command, when]);
  expect(candidates(previous)).toEqual([["document.open", undefined], ["app.zoomIn", "!busy"]]);
  expect(candidates(saved)).toEqual(candidates(previous));
  desired.delete("app.zoomIn");
  const reset = computeOverrides(desired, DEFAULT_KEYBINDINGS, saved, new Set([...desired.keys(), "app.zoomIn"]));
  expect(candidates(reset)).toEqual([["document.open", undefined]]);
  expect(resolveKeymap(DEFAULT_KEYBINDINGS, reset).slice(0, 28)).toEqual([
    { command: "reader.edit", key:"Ctrl+E", when:"detailView" },
    { command: "reader.save", key:"Ctrl+S", when:"detailView" },
    { command: "reader.newNote", key:"Ctrl+T", when:"detailView" },
    { command: "reader.renameNote", key:"F2", when:"detailView" },
    { command: "reader.close", key:"Escape", when:"detailView" },
    { command: "reader.next", key:"Ctrl+Tab", when:"detailView" },
    { command: "reader.previous", key:"Ctrl+Shift+Tab", when:"detailView" },
    ...[1,2,3,4,5,6,7,8,9].map(n => ({ command: "reader.tab" + n, key: "Ctrl+" + n, when: "detailView" })),
    { command: "commandPalette.open", key: "Ctrl+P" },
    { command: "rule.find", key: "Ctrl+F" },
    { command: "node.unplace", key: "Delete", aliases: ["Backspace"], when: "rulesView && boardFocused && hasSelection && !inputFocused" },
    { command: "library.toggle", key: "Ctrl+B", when: "rulesView && !inputFocused" },
    { command: "settings.open", key: "Ctrl+," },
    { command: "graph.fit", key: "F" },
    { command: "favorites.toggle", key: "Ctrl+D", when: "dataFolderOpen" },
    { command: "navigation.back", key: "Alt+ArrowLeft", aliases: ["BrowserBack"], when: "dataFolderOpen && !inputFocused" },
    { command: "navigation.forward", key: "Alt+ArrowRight", aliases: ["BrowserForward"], when: "dataFolderOpen && !inputFocused" },
    { command: "graph.undo", key: "Ctrl+Z", when: "dataFolderOpen && !inputFocused" },
    { command: "graph.redo", key: "Ctrl+Shift+Z", aliases: ["Ctrl+Y"], when: "dataFolderOpen && !inputFocused" },
    { command: "app.zoomIn", key: "Ctrl+Plus" },
  ]);
});

test("F05 compiles only the when grammar and warns once per unknown name", () => {
  for (const expr of [undefined, "", " \t "]) expect(parseWhen(expr)({})).toBe(true);
  const ready = parseWhen(" rulesView && selected2 && ! busy ");
  expect(ready({ rulesView: true, selected2: true, busy: false })).toBe(true);
  expect(ready({ rulesView: true, selected2: true, busy: true })).toBe(false);
  expect(ready({ rulesView: false, selected2: true, busy: false })).toBe(false);
  for (const bad of ["x &&", "a || b", "&& a", "a && && b", "(a)", "!", "!!a", "a_b", "1a", "x.y", "x==y", 7])
    expect(parseWhen(bad)).toBeNull();
  const warn = silence();
  const unknown = parseWhen("missingFlag");
  expect(unknown({})).toBe(false);
  expect(unknown({})).toBe(false);
  expect(warn).toHaveBeenCalledTimes(1);
  expect(unknown({ missingFlag: true })).toBe(true);
  expect(parseWhen("!unknownFlag")({})).toBe(true);
  expect(parseWhen("constructor")({})).toBe(false);
});

test("F05 reads missing corrupt and mixed settings without rewriting them", () => {
  const warn = silence();
  expect(readKeybindings(null)).toEqual([]);
  expect(readKeybindings(undefined)).toEqual([]);
  expect(warn).not.toHaveBeenCalled();
  expect(readKeybindings("{")).toEqual([]);
  expect(readKeybindings("{}")).toEqual([]);
  expect(warn).toHaveBeenCalledTimes(2);
  const valid = { command: "doc", key: "Alt+J", when: "rulesView", global: false };
  const entries = [null, {}, { ...valid, extra: 1 }, { command: "-other" }, { command: "-" },
    { ...valid, command: " " }, { ...valid, key: 3 }, { ...valid, when: false },
    { ...valid, global: 1 }, { ...valid, key: "Meta++" }, { ...valid, when: "a || b" }];
  const raw = JSON.stringify(entries);
  expect(readKeybindings(raw)).toEqual([valid, { command: "-other" }]);
  expect(readKeybindings(entries)).toEqual(readKeybindings(raw));
  expect(JSON.stringify(entries)).toBe(raw);
});

const defaults = [
  { command: "first", key: "Ctrl+1", when: "rulesView" },
  { command: "second", key: "Ctrl+2", global: true, when: "!busy" },
];

test("F13 preserves personal and alternate keys when adding settings and fit defaults", () => {
  for (const [command, key] of [["settings.open", "Ctrl+,"], ["graph.fit", "F"],
    ["commandPalette.open","Ctrl+P"], ["rule.find","Ctrl+F"]]) {
    const alias = { command:"app.zoomIn", key:"Ctrl+Plus", aliases:[key] };
    for (const explicit of [false, true]) {
      const prior = explicit ? [alias, {command, key}] : [alias];
      const bindings = resolveKeymap(DEFAULT_KEYBINDINGS, prior);
      const winner = items => items.filter(b => [b.key, ...(b.aliases || [])].includes(key)).at(-1).command;
      const want = explicit ? command : "app.zoomIn";
      expect(winner(bindings)).toBe(want);
      const desired = new Map(bindings.map(b => [b.command, {key:b.key, aliases:b.aliases, global:!!b.global}]));
      desired.set("graph.zoomReset", {key:"F9", global:false});
      const changes = computeOverrides(desired, DEFAULT_KEYBINDINGS, prior, new Set(desired.keys()));
      expect(winner(resolveKeymap(DEFAULT_KEYBINDINGS, changes))).toBe(want);
    }
  }
});

test("F05 adding a default fit shortcut preserves existing custom shortcut priority after edits", () => {
  for (const [prior, want] of [
    [[{ command: "graph.fit", key: "Delete" }], "graph.fit"],
    [[{ command: "document.open", key: "J" }, { command: "graph.fit", key: "J" }], "graph.fit"],
    [[{ command: "graph.fit", key: "J" }, { command: "document.open", key: "J" }], "document.open"],
    [[{ command: "app.zoomIn", key: "F" }], "app.zoomIn"],
    [[{ command: "app.zoomIn", key: "F" }, { command: "graph.fit", key: "F" }], "graph.fit"],
  ]) {
    const effective = resolveKeymap(DEFAULT_KEYBINDINGS, prior);
    const winner = (bindings) => bindings.filter((b) => b.key === prior[0].key).at(-1).command;
    expect(winner(effective)).toBe(want);
    const desired = new Map(effective.map((b) => [b.command, { key: b.key, global: !!b.global }]));
    desired.set("graph.zoomReset", { key: "F9", global: false });
    const changes = computeOverrides(desired, DEFAULT_KEYBINDINGS, prior, new Set(desired.keys()));
    expect(winner(resolveKeymap(DEFAULT_KEYBINDINGS, changes))).toBe(want);
  }
});

test("Q15 existing history assignments win over new navigation and favorite defaults", () => {
  for (const [command, key] of [
    ["graph.undo", "Ctrl+D"],
    ["graph.redo", "Alt+ArrowRight"],
    ["graph.undo", "Alt+ArrowLeft"],
    ["app.zoomIn", "BrowserBack"],
    ["node.hide", "BrowserForward"],
  ]) {
    const prior = [{ command, key }];
    const winner = (items) => items.filter(b => [b.key, ...(b.aliases || [])].includes(key)).at(-1).command;
    const effective = resolveKeymap(DEFAULT_KEYBINDINGS, prior);
    expect(winner(effective)).toBe(command);
    const desired = new Map(effective.map(b => [b.command, { key: b.key, global: !!b.global }]));
    desired.set("graph.zoomReset", { key: "F9", global: false });
    const saved = computeOverrides(desired, DEFAULT_KEYBINDINGS, prior, new Set(desired.keys()));
    expect(winner(resolveKeymap(DEFAULT_KEYBINDINGS, saved))).toBe(command);
  }
});

test("F07 existing zoom shortcuts beat the new history keys after a settings edit", () => {
  for (const key of ["Ctrl+Z", "Ctrl+Y", "Ctrl+Shift+Z"]) {
    const prior = [{ command: "app.zoomIn", key }];
    const effective = resolveKeymap(DEFAULT_KEYBINDINGS, prior);
    const winner = (items) => items.filter((b) =>
      [b.key, ...(b.aliases || [])].includes(key)).at(-1).command;
    expect(winner(effective)).toBe("app.zoomIn");
    const desired = new Map(effective.map((b) => [b.command, { key: b.key, global: !!b.global }]));
    desired.set("graph.zoomReset", { key: "F9", global: false });
    const saved = computeOverrides(desired, DEFAULT_KEYBINDINGS, prior, new Set(desired.keys()));
    expect(winner(resolveKeymap(DEFAULT_KEYBINDINGS, saved))).toBe("app.zoomIn");
  }
});

test("F05 patches defaults in place and respects explicit fields and unbinds", () => {
  const warn = silence();
  const base = structuredClone(defaults);
  const updates = [
    { key: "F8", command: "second" }, { key: "F3", command: "third", when: "ok" },
    { key: "F8", command: "first" }, { key: "Hyper+X", command: "first" },
    { key: "F2", command: "third", when: "a || b" }, { command: "-absent" },
  ];
  const result = resolveKeymap(base, updates);
  expect(result).toEqual([
    { ...defaults[0], key: "F8" }, { ...defaults[1], key: "F8" }, updates[1],
  ]);
  expect(warn).toHaveBeenCalled();
  expect(base).toEqual(defaults);
  expect(resolveKeymap(base, [...updates, { command: "-first" },
    { key: "F6", command: "second", global: false, when: "" }])).toEqual([
    { key: "F6", command: "second", global: false, when: "" }, updates[1],
  ]);
  expect(resolveKeymap(base, [])).toEqual(defaults);
});

test("F05 keeps custom conditions and unknown entries through edits and reset", () => {
  silence();
  const commands = ["first", "second", "third"].map((id) => ({ id, title: id }));
  const ids = new Set(commands.map(({ id }) => id));
  const unknown = [{ command: "future", key: "Ctrl+1" }, { command: "-other" }];
  const overrides = [{ command: "first", key: "ctrl+2", when: "!inputFocused" }, ...unknown];
  const rows = buildRows(commands, resolveKeymap(defaults, overrides), defaults);
  expect(rows.map((r) => [r.key, r.global, r.customized, r.conflictWith])).toEqual([
    ["ctrl+2", false, true, ["second"]], ["Ctrl+2", true, false, ["first"]], [null, false, false, []],
  ]);
  const desired = new Map([
    ["first", { key: "F7", global: false }], ["second", { key: null, global: false }],
    ["third", { key: "F9", global: false }],
  ]);
  const changes = computeOverrides(desired, defaults, overrides, ids);
  expect(changes).toEqual([
    { command: "first", key: "F7", global: false, when: "!inputFocused" },
    { command: "-second" }, { command: "third", key: "F9", global: false }, ...unknown,
  ]);
  expect(resolveKeymap(defaults, changes).map((b) => b.command)).toEqual(["first", "third", "future"]);
  expect(computeOverrides(new Map(), defaults, changes, ids)).toEqual(unknown);
  expect(computeOverrides(new Map([["first", { key: "Ctrl+1", global: false }]]), defaults, [], ids)).toEqual([]);
});

test("F05 uses Rulegraph defaults and reserves the Q20 restoration chord", () => {
  const old = bindings => resolveKeymap(DEFAULT_KEYBINDINGS, bindings);
  const legacy = old([{command:"node.hide",key:"Delete",aliases:[]}]);
  expect(legacy.find(b=>b.command==="node.unplace")).toMatchObject({key:"Delete",aliases:[]});
  expect(legacy.some(b=>b.command==="node.hide")).toBe(false);
  expect(old([{command:"-node.hide"}]).some(b=>b.command==="node.unplace")).toBe(false);
  const custom=old([{command:"node.hide",key:"J"}]);
  expect(custom.some(b=>b.command==="node.unplace")).toBe(false);
  expect(custom.find(b=>b.key==="J").command).toBe("node.hide");
  const mixed=old([{command:"node.hide",key:"K",aliases:["Backspace"]}]);
  expect(mixed.find(b=>b.command==="node.unplace")).toMatchObject({key:"Backspace",aliases:[]});
  expect(mixed.find(b=>b.command==="node.hide")).toMatchObject({key:"K",aliases:[]});
  const bindings = new Map(DEFAULT_KEYBINDINGS.map((b) => [b.command, b.key]));
  expect(bindings.get("app.zoomIn")).toBe("Ctrl+Plus");
  expect(bindings.get("app.zoomOut")).toBe("Ctrl+Minus");
  expect(bindings.get("app.zoomReset")).toBe("Ctrl+0");
  expect(DEFAULT_KEYBINDINGS.filter((b) => b.global)).toEqual([
    { command: "window.toggleMinimize", key: "Ctrl+Alt+`", global: true },
  ]);
  expect(bindings.get("node.unplace")).toBe("Delete");
  expect(bindings.has("node.hide")).toBe(false);
  expect(bindings.get("favorites.toggle")).toBe("Ctrl+D");
  expect(DEFAULT_KEYBINDINGS.filter((b) => b.key === "Ctrl+D")).toHaveLength(1);
  expect(bindings.get("graph.fit")).toBe("F");
  expect(bindings.get("settings.open")).toBe("Ctrl+,");
  const overrides = [{ command: "app.zoomIn", key: "F" }];
  expect(resolveKeymap(DEFAULT_KEYBINDINGS, overrides).filter((b) => b.key === "F")
    .map((b) => b.command)).toEqual(["graph.fit", "app.zoomIn"]);
  expect(bindings.get("library.toggle")).toBe("Ctrl+B");
  expect(DEFAULT_KEYBINDINGS.filter((b) => b.key === "Ctrl+B")).toHaveLength(1);
  expect(resolveKeymap(DEFAULT_KEYBINDINGS, [{ command: "favorites.toggle", key: "Ctrl+B" }])
    .filter((b) => b.key === "Ctrl+B").map((b) => b.command)).toEqual(["library.toggle", "favorites.toggle"]);
  for (const key of ["Ctrl+T", "F2"]) {
    const reader=DEFAULT_KEYBINDINGS.find(b=>b.command.startsWith("reader.") && b.key===key);
    expect(reader.fallback).toBe(true);
    expect(parseWhen(reader.when)({detailView:false,rulesView:true})).toBe(false);
  }
  expect(keyEventToSpec(event("ㅅ",{code:"KeyT",ctrlKey:true}))).toBe("Ctrl+T");
  expect(keyEventToSpec(event("ㅅ",{code:"KeyT"}))).toBe("ㅅ");
  for (const key of ["Ctrl+Alt+D", "Tab", "Shift+Tab", "1", "Ctrl+Enter"])
    expect([...bindings.values()]).not.toContain(key);
});
