export const READER_TAB_COMMANDS = Array.from({ length: 9 }, (_, index) => "reader.tab" + (index + 1));

// A detail window has its own actions even when the canvas uses the same keys.
const READER_KEYBINDINGS = [
  { command: "reader.edit", key: "Ctrl+E", when: "detailView", fallback:true },
  { command: "reader.save", key: "Ctrl+S", when: "detailView", fallback:true },
  { command: "reader.newNote", key: "Ctrl+T", when: "detailView", fallback:true },
  { command: "reader.renameNote", key: "F2", when: "detailView", fallback:true },
  { command: "reader.close", key: "Escape", when: "detailView", fallback:true },
  { command: "reader.next", key: "Ctrl+Tab", when: "detailView", fallback:true },
  { command: "reader.previous", key: "Ctrl+Shift+Tab", when: "detailView", fallback:true },
  ...READER_TAB_COMMANDS.map((command, index) => ({
    command, key: "Ctrl+" + (index + 1), when: "detailView", fallback: true,
  })),
  { command: "reader.deleteNote", key: "Delete", when: "detailView && !inputFocused", fallback: true },
];

export function readerKeybindings(shared = DEFAULT_KEYBINDINGS) {
  return [...READER_KEYBINDINGS, ...shared.map(binding =>
    binding.command === "favorites.toggle" ? {...binding, when:"dataFolderOpen"} : binding)];
}

// Ctrl+9 follows the last tab even when there are more than nine tabs.
export const CANVAS_TAB_KEYS = Array.from({length:8}, (_,i) => ({
  command: "canvas.tab"+(i+1), key: "Ctrl+"+(i+1),
}));

// Only actions with an existing surface have local defaults. F15 owns the
// session's Raw Input receiver. Its declaration never installs an OS hotkey.
export const DEFAULT_KEYBINDINGS = [
  { command: "node.add", key: "Shift+A", when: "rulesView && !inputFocused", fallback: true },
  { command: "commandPalette.open", key: "Ctrl+P", fallback: true },
  { command: "codex.open", key: "Ctrl+Shift+P", fallback: true },
  { command: "codex.attach", key: "Ctrl+`", fallback: true },
  { command: "rule.find", key: "Ctrl+F", fallback: true },
  // Later bindings win. Keep the new shortcuts behind existing personal keys in priority.
  {
    command: "node.unplace",
    key: "Delete",
    aliases: ["Backspace"],
    when: "rulesView && boardFocused && hasSelection && !inputFocused",
  },
  { command: "library.toggle", key: "Ctrl+B", when: "rulesView && !inputFocused", fallback: true },
  { command: "canvas.new", key: "Ctrl+T", when: "rulesView && !inputFocused", fallback: true },
  { command: "canvas.close", key: "Ctrl+W", when: "rulesView && !inputFocused", fallback: true },
  ...CANVAS_TAB_KEYS.map(binding => ({ ...binding, when: "rulesView && !inputFocused", fallback: true })),
  { command: "canvas.lastTab", key: "Ctrl+9", when: "rulesView && !inputFocused", fallback: true },
  { command: "canvas.save", key: "Ctrl+S", when: "rulesView && !inputFocused", fallback: true },
  { command: "canvas.saveAs", key: "Ctrl+Shift+S", when: "rulesView && !inputFocused", fallback: true },
  { command: "canvas.toggleExplorer", key: "Ctrl+Shift+E", when: "rulesView && !inputFocused", fallback: true },
  { command: "settings.open", key: "Ctrl+,", fallback: true },
  { command: "graph.fit", key: "F", fallback: true },
  { command: "favorites.toggle", key: "Ctrl+D", when: "dataFolderOpen && !inputFocused" },
  { command: "navigation.back", key: "Alt+ArrowLeft", aliases: ["BrowserBack"], when: "dataFolderOpen && !inputFocused" },
  { command: "navigation.forward", key: "Alt+ArrowRight", aliases: ["BrowserForward"], when: "dataFolderOpen && !inputFocused" },
  { command: "graph.undo", key: "Ctrl+Z", when: "dataFolderOpen && !inputFocused" },
  { command: "graph.redo", key: "Ctrl+Shift+Z", aliases: ["Ctrl+Y"], when: "dataFolderOpen && !inputFocused" },
  { command: "app.zoomIn", key: "Ctrl+Plus" },
  { command: "app.zoomOut", key: "Ctrl+Minus" },
  { command: "app.zoomReset", key: "Ctrl+0" },
  { command: "window.toggleMinimize", key: "Ctrl+Alt+`", global: true },
];

const modifiers = ["ctrl", "shift", "alt", "meta"];
const ignored = new Set(["control", "altgraph", "process", "dead", "unidentified"]);

export function parseKey(spec) {
  if (typeof spec !== "string") return null;
  const parts = spec.toLowerCase().split("+").map((part) => part.trim());
  let key = parts.pop();
  if (!key || /\s/.test(key) || modifiers.includes(key) || ignored.has(key)) return null;
  if (parts.some((part) => !modifiers.includes(part))) return null;
  const shiftedEqual = key === "=" && parts.includes("ctrl") &&
    !parts.includes("alt") && !parts.includes("meta");
  if (key === "=") key = "plus";
  if (key === "-") key = "minus";
  return {
    ctrl: parts.includes("ctrl"), shift: parts.includes("shift") && !shiftedEqual,
    alt: parts.includes("alt"), meta: parts.includes("meta"), key,
  };
}

// A shared comparison for the dispatcher, collision list and capture UI.
export function normKey(spec) {
  const parsed = parseKey(spec);
  if (!parsed) return null;
  return [...modifiers.filter((name) => parsed[name]), parsed.key].join("+");
}

export function keyEventToSpec(event) {
  let { key, code, shiftKey } = event;
  if (!key || ignored.has(key.toLowerCase()) || modifiers.includes(key.toLowerCase()))
    return null;

  // Shift produces '+' on Korean/US keyboards. Fold it only for the
  // conventional Ctrl+= shortcut, never for an extra keypad modifier.
  const ctrl = event.ctrlKey && !event.altKey && !event.metaKey;
  if (ctrl && code === "Backquote" && !shiftKey) key = "`";
  if (ctrl && /^[ㄱ-ㅎㅏ-ㅣ]$/.test(key) && /^Key[A-Z]$/.test(code))
    key = code.slice(3);
  if (key === "+" || key === "=" || code === "Equal" || code === "NumpadAdd") {
    if (ctrl && code !== "NumpadAdd") shiftKey = false;
    key = "Plus";
  } else if (key === "-" || code === "Minus" || code === "NumpadSubtract") {
    key = "Minus";
  } else if (code === "Digit0" && !shiftKey) key = "0";
  else if (shiftKey && !event.ctrlKey && !event.altKey && !event.metaKey && code === "KeyA" && key === "ㅁ") key = "A";
  else if (key === " ") key = "Space";
  else if (key.length === 1) key = key.toUpperCase();

  const parts = [];
  if (event.ctrlKey) parts.push("Ctrl");
  if (shiftKey) parts.push("Shift");
  if (event.altKey) parts.push("Alt");
  if (event.metaKey) parts.push("Meta");
  return [...parts, key].join("+");
}

export function parseWhen(expr = "") {
  if (typeof expr !== "string") return null;
  if (!expr.trim()) return () => true;
  const terms = [];
  for (const part of expr.split("&&")) {
    const match = /^(!?)\s*([A-Za-z][A-Za-z0-9]*)$/.exec(part.trim());
    if (!match) return null;
    terms.push({ name: match[2], negate: !!match[1] });
  }
  const warned = new Set();
  return (ctx = {}) => terms.every(({ name, negate }) => {
    const known = Object.hasOwn(ctx, name) && ctx[name] !== undefined;
    if (!known && !warned.has(name)) {
      warned.add(name);
      console.warn('[shortcuts] unknown condition "' + name + '"');
    }
    return (known && ctx[name] === true) !== negate;
  });
}

function uniqueAliases(key, extra) {
  const seen = new Set([normKey(key)]);
  return extra.filter(spec => {
    const value = normKey(spec);
    if (!value || seen.has(value)) return false;
    seen.add(value);
    return true;
  });
}
function sameAliases(a = [], b = []) {
  return a.length === b.length && a.every((spec, i) => normKey(spec) === normKey(b[i]));
}


function entry(value) {
  if (!value || typeof value.command !== "string") return null;
  const { command, key, when, global } = value;
  if (!/^-?[^\s-]\S*$/.test(command) || !parseWhen(when)) return null;
  if (global !== undefined && typeof global !== "boolean") return null;
  if (command.startsWith("-")) return { command };
  if (!parseKey(key)) return null;
  const binding = { command, key };
  if (Array.isArray(value.aliases)) binding.aliases = uniqueAliases(key, value.aliases);
  if (when !== undefined) binding.when = when;
  if (global !== undefined) binding.global = global;
  return binding;
}

// F03 supplies the contents for this profile. Loading never schedules a write.
export function readKeybindings(contents) {
  if (contents == null) return [];
  let data = contents;
  if (typeof data === "string") {
    try {
      data = JSON.parse(data);
    } catch {
      console.warn("[shortcuts] invalid keybindings.json");
      return [];
    }
  }
  if (!Array.isArray(data)) {
    console.warn("[shortcuts] expected an array in keybindings.json");
    return [];
  }
  const result = [];
  data.forEach((value, i) => {
    const binding = entry(value);
    if (binding) result.push(binding);
    else console.warn("[shortcuts] skipped invalid entry", i);
  });
  return result;
}

// Older profiles edited Delete/Backspace together with Hide. Preserve the
// exact enabled subset on unplace, leaving personal hide chords intact.
function placementBindings(patches) {
  const old = patches.findLast(b=>b.command==="node.hide" || b.command==="-node.hide");
  if (!old || patches.some(b=>b.command.replace(/^-/,"")==="node.unplace")) return patches;
  const keys = old.key ? [old.key, ...(old.aliases ?? (normKey(old.key)==="delete" ? ["Backspace"] : []))] : [];
  const isDelete = key => ["delete","backspace"].includes(normKey(key));
  const move = keys.filter(isDelete), keep = keys.filter(key=>!isDelete(key));
  return patches.flatMap(binding => {
    if (binding !== old) return binding.command.replace(/^-/,"")==="node.hide" ? [] : [binding];
    const unplace = move.length
      ? {...old,command:"node.unplace",key:move[0],aliases:move.slice(1)}
      : {command:"-node.unplace"};
    return keep.length ? [unplace,{...old,key:keep[0],aliases:keep.slice(1)}] : [unplace];
  });
}

export function resolveKeymap(defaults, contents) {
  const byId = new Map();
  const fallbackIds = new Set();
  for (const { fallback, ...binding } of defaults) {
    byId.set(binding.command, binding);
    if (fallback) fallbackIds.add(binding.command);
  }
  const overrides = readKeybindings(contents);
  for (const patch of byId.has("node.unplace") ? placementBindings(overrides) : overrides) {
    const id = patch.command;
    if (id.startsWith("-")) {
      if (!byId.delete(id.slice(1))) console.warn("[shortcuts] no binding to remove", id);
      continue;
    }
    // A newly introduced fallback must not move a pre-existing personal
    // binding ahead of the other commands in the user's file.
    if (fallbackIds.delete(id)) byId.delete(id);
    const prior = byId.get(id);
    const next = { ...prior, ...patch };
    if (!patch.aliases && prior?.aliases && normKey(next.key) !== normKey(prior.key)) delete next.aliases;
    byId.set(id, next);
  }
  return [...byId.values()];
}

// Pure model for F13. Show conflicting rows even when one loses at dispatch.
export function buildRows(commands, effective, defaults = DEFAULT_KEYBINDINGS) {
  const byId = new Map(effective.map((b) => [b.command, b]));
  const groups = new Map();
  for (const { id } of commands) {
    const binding = byId.get(id);
    if (!binding) continue;
    for (const key of [binding.key, ...(binding.aliases || [])]) {
      const normalized = normKey(key);
      if (!groups.has(normalized)) groups.set(normalized, []);
      groups.get(normalized).push(id);
    }
  }
  return commands.map(({ id, title }) => {
    const def = defaults.find((b) => b.command === id);
    const binding = byId.get(id);
    const key = binding?.key ?? null;
    const global = binding?.global ?? false;
    const customized = !sameAliases(binding?.aliases, def?.aliases) || normKey(key) !== normKey(def?.key) ||
      global !== (def?.global ?? false) || binding?.when !== def?.when;
    const conflicts = [key, ...(binding?.aliases || [])]
      .flatMap((k) => groups.get(normKey(k)) || []).filter((other) => other !== id);
    return { id, title, key, global, customized, conflictWith: [...new Set(conflicts)] };
  });
}

// desired contains all edited rows. Omit a row to restore it, or pass an
// empty map to restore every registered command. Unknown owners keep their data.
export function computeOverrides(desired, defaults, previous, registeredIds) {
  const out = [];
  // Preserve the file order for commands without defaults even when the UI
  // displays rows in a different registration or search order.
  const explicit = new Map();
  const removed = new Set();
  for (const patch of previous) {
    if (patch.command.startsWith("-")) {
      const id = patch.command.slice(1);
      removed.add(id);
      explicit.delete(id);
    } else explicit.set(patch.command, patch.when ?? explicit.get(patch.command));
  }
  const initial = defaults.filter((b) => !b.fallback && !removed.has(b.command)).map((b) => b.command);
  const order = new Set([...initial, ...explicit.keys(), ...desired.keys()]);
  for (const command of order) {
    if (!registeredIds.has(command) || !desired.has(command)) continue;
    const { key, global, aliases = [] } = desired.get(command);
    const def = defaults.find((b) => b.command === command);
    if (key === null) {
      if (def) out.push({ command: "-" + command });
      continue;
    }
    const when = explicit.get(command);
    const keepPriority = def?.fallback && explicit.has(command) &&
      [...desired].some(([id, value]) => id !== command &&
        [value.key, ...(value.aliases || [])].some(other => normKey(other) === normKey(key)));
    // Re-adding a removed default moves it to the end at that point in the
    // file. Keep the removal so later edits cannot change the winner.
    if (def && removed.has(command) && explicit.has(command)) out.push({ command: "-" + command });
    else if (def && !keepPriority && sameAliases(aliases, def.aliases) && normKey(def.key) === normKey(key) && (def.global ?? false) === global &&
        (when === undefined || when === def.when)) continue;
    const change = { command, key, global };
    // [] explicitly clears a default alias. Keep single-key files unchanged.
    if (aliases.length || def?.aliases) change.aliases = aliases;
    if (when !== undefined) change.when = when;
    out.push(change);
  }
  // A new explicit Hide assignment must not look like an old profile.
  if (out.some(b=>b.command==="node.hide") && !out.some(b=>b.command.replace(/^-/,"")==="node.unplace")) {
    const placement = defaults.find(b=>b.command==="node.unplace");
    if (placement && registeredIds.has("node.unplace"))
      out.push({command:placement.command,key:placement.key,aliases:placement.aliases});
  }
  return out.concat(previous.filter((p) => !registeredIds.has(p.command.replace(/^-/, ""))));
}
