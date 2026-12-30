import { e, ic } from "./common.js";
import { normKey, parseKey } from "./keymap.js";

import { createCombinationEditor } from "./combinations.js";

// Lucide 1.96.0 — see lucide-LICENSE.txt.
const keyIcons = new Map([["Meta","<svg class=\"rg-i lucide lucide-layout-grid\" aria-hidden=\"true\" viewBox=\"0 0 24 24\"><rect width=\"7\" height=\"7\" x=\"3\" y=\"3\" rx=\"1\"/><rect width=\"7\" height=\"7\" x=\"14\" y=\"3\" rx=\"1\"/><rect width=\"7\" height=\"7\" x=\"14\" y=\"14\" rx=\"1\"/><rect width=\"7\" height=\"7\" x=\"3\" y=\"14\" rx=\"1\"/></svg>"],["Backspace","<svg class=\"rg-i lucide lucide-delete\" aria-hidden=\"true\" viewBox=\"0 0 24 24\"><path d=\"M10 5a2 2 0 0 0-1.344.519l-6.328 5.74a1 1 0 0 0 0 1.481l6.328 5.741A2 2 0 0 0 10 19h10a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2z\"/><path d=\"m12 9 6 6\"/><path d=\"m18 9-6 6\"/></svg>"]]);
const resetIcon = "<svg class=\"rg-i lucide lucide-rotate-ccw\" aria-hidden=\"true\" viewBox=\"0 0 24 24\"><path d=\"M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8\"/><path d=\"M3 3v5h5\"/></svg>";
export const combinations = createCombinationEditor({ e, ic, resetIcon, normKey });

const modifiers = ["Ctrl", "Shift", "Alt", "Meta"];
const labels = {
  Escape: "Esc", Meta: "⊞", Backspace: "⌫", Minus: "−", Plus: "+", Delete: "Del",
};
// The map shows the unshifted key legends. KeyboardEvent.key reports the
// shifted character on the Korean/US layout. Plus and Minus use F05 names.
const shifted = new Map([
  ["`", "~"], ["1", "!"], ["2", "@"], ["3", "#"], ["4", "$"], ["5", "%"],
  ["6", "^"], ["7", "&"], ["8", "*"], ["9", "("], ["0", ")"], ["[", "{"],
  ["]", "}"], ["\\", "|"], [";", ":"], ["'", '"'], [",", "<"], [".", ">"], ["/", "?"],
]);
const legends = new Map([...shifted].map(([key, symbol]) => [symbol, key]));

function combo(active, key) {
  const mods = modifiers.filter((mod) => active.has(mod));
  if (!key) return mods.join("+");
  return [...mods, active.has("Shift") ? shifted.get(key) ?? key : key].join("+");
}
const layout = [
  "Escape :0.75 F1 F2 F3 F4 :0.5 F5 F6 F7 F8 :0.5 F9 F10 F11 F12 :0.25 Delete",
  "` 1 2 3 4 5 6 7 8 9 0 Minus Plus Backspace:2",
  "Tab:1.5 Q W E R T Y U I O P [ ] \\:1.5",
  "Caps:1.75 A S D F G H J K L ; ' Enter:2.25",
  "Shift:2.25 Z X C V B N M , . / Shift:2.75",
  "Ctrl:1.25 Meta:1.25 Alt:1.25 Space:6.25 Alt:1.25 Meta:1.25 Menu:1.25 Ctrl:1.25",
];

function label(part) {
  return Object.hasOwn(labels, part) ? labels[part] : part.length === 1 ? part.toUpperCase() : part;
}

export const caps = spec => e(combinations.format(spec));

export function heldModifiers(ev) {
  const released = ev.type === "keyup" ? ev.key : "";
  return modifiers.filter((mod) =>
    ev[mod.toLowerCase() + "Key"] && released !== (mod === "Ctrl" ? "Control" : mod),
  ).join("+");
}

function parts(spec) {
  return spec ? spec.split("+") : [];
}

export function matches(spec, query) {
  if (!query) return true;
  if (!spec) return false;
  if (parseKey(query)) return normKey(spec) === normKey(query);
  const parsed = parseKey(spec);
  return parsed && modifiers.every((mod) => parsed[mod.toLowerCase()] === parts(query).includes(mod));
}

// Group only registered commands. Include aliases in search and in conflict
// badges, in the same order used to resolve a key in the window.
export function keyGroups(bindings, commands) {
  const groups = new Map();
  for (const binding of bindings) {
    const command = commands.get(binding.command);
    if (!command) continue;
    for (const spec of [binding.key, ...(binding.aliases || [])]) {
      const key = normKey(spec);
      if (!groups.has(key)) groups.set(key, { spec, titles: [] });
      groups.get(key).titles.push(command.title);
    }
  }
  return groups;
}

function keyButton(item) {
  const [key, width = 1] = item.split(":");
  const style = 'style="--units:' + width + '"';
  if (!key) return "<span " + style + "></span>";
  const attr = modifiers.includes(key) ? "data-mod" : "data-key";
  const control = ["Caps", "Menu"].includes(key)
    ? "disabled" : attr + '="' + e(key.toLowerCase()) + '" aria-pressed="false"';
  return '<button type="button" tabindex="-1" ' + style + " " + control +
    ' aria-label="' + (key === "Meta" ? "Windows 키 (Meta)" : e(key)) + '" value="' + e(key) + '">' +
    (keyIcons.get(key) ?? e(label(key))) + "<small hidden></small></button>";
}

export function keyboardMap(board, pick) {
  board.innerHTML = layout.map((row) => "<div>" + row.split(" ").map(keyButton).join("") + "</div>").join("");
  const buttons = new Map([...board.querySelectorAll("[data-key]")].map((b) => [b.dataset.key, b]));
  let active, main, searching;

  board.addEventListener("click", (ev) => {
    const button = ev.target.closest("button:enabled");
    if (!button) return;
    const key = button.value;
    if (button.dataset.mod) {
      if (!active.has(key)) active.add(key);
      else if (searching) active.delete(key);
    } else {
      main = main === key.toLowerCase() ? "" : key.toLowerCase();
    }
    pick(combo(active, buttons.get(main)?.value || main));
  });

  return (groups, query, initial) => {
    const parsed = parseKey(query);
    searching = !!query;
    active = new Set(initial ? ["Ctrl"] : parts(query).filter((part) => modifiers.includes(part)));
    main = legends.get(parsed?.key) ?? parsed?.key ?? "";
    for (const button of board.querySelectorAll("[data-mod]"))
      button.setAttribute("aria-pressed", String(active.has(button.value)));
    const assigned = new Set();
    for (const key of groups.keys()) {
      const name = key.split("+").at(-1);
      assigned.add(legends.get(name) ?? name);
    }
    for (const [name, button] of buttons) {
      const spec = combo(active, button.value);
      const titles = groups.get(normKey(spec))?.titles || [];
      button.dataset.state = titles.length > 1 ? "conflict" : titles.length ? "bound" :
        assigned.has(name) ? "other" : "free";
      button.setAttribute("aria-pressed", String(name === main));
      button.title = [spec, ...titles].join(" · ");
      const count = button.querySelector("small");
      count.hidden = titles.length < 2;
      count.textContent = count.hidden ? "" : String(titles.length);
    }
  };
}
