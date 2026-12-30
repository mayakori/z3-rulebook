// Refresh the offline mock with: node docs/mockups/f13/sync-shortcuts.mjs
// Local file URLs in Edge cannot import the app's ES modules. Keep their
// readable source, excluding Tauri, storage, and the old modal window host.
import { writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

function read(name) {
  // Freeze the pre-window editor used in the design comparison.
  return execFileSync("git", ["show", "4e6ba2a:src/" + name], {
    cwd: fileURLToPath(new URL("../../../", import.meta.url)), encoding: "utf8",
  }).replaceAll("\r\n", "\n");
}
function between(text, start, end) {
  const a = text.indexOf(start);
  const b = text.indexOf(end, a);
  if (a < 0 || b < 0) throw Error("Check the F13 source boundary: " + start + " … " + end);
  return text.slice(a, b);
}
function script(name) {
  return read(name).replace(/^import .*\n/gm, "").replace(/^export /gm, "").trim();
}
function adapt(source, edits) {
  for (const [from, to] of edits) {
    if (!source.includes(from)) throw Error("Check the F13 snapshot adapter: " + from);
    source = source.replace(from, () => to);
  }
  return source;
}

// Inline Lucide 1.96.0 SVGs for file://, using the workbench's currentColor.
// Sources: lucide-static/icons/{layout-grid,delete,rotate-ccw}.svg. See lucide-LICENSE.txt.
const windowsIcon = '<svg class="rg-i lucide lucide-layout-grid" aria-hidden="true" viewBox="0 0 24 24">' +
  '<rect width="7" height="7" x="3" y="3" rx="1"/><rect width="7" height="7" x="14" y="3" rx="1"/>' +
  '<rect width="7" height="7" x="14" y="14" rx="1"/><rect width="7" height="7" x="3" y="14" rx="1"/></svg>';
const backspaceIcon = '<svg class="rg-i lucide lucide-delete" aria-hidden="true" viewBox="0 0 24 24">' +
  '<path d="M10 5a2 2 0 0 0-1.344.519l-6.328 5.74a1 1 0 0 0 0 1.481l6.328 5.741A2 2 0 0 0 10 19h10a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2z"/>' +
  '<path d="m12 9 6 6"/><path d="m18 9-6 6"/></svg>';
const resetIcon = '<svg class="rg-i lucide lucide-rotate-ccw" aria-hidden="true" viewBox="0 0 24 24">' +
  '<path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/></svg>';

// The standalone window focuses its active sidebar tab, including in the catalog iframe.
const panel = between(read("workspace.html"), '<section id="shortcut-panel"', "</dialog>");
const markup = adapt(panel, [
  [between(panel, '<div class="ks-legend">', '</div>') + '</div>', ''],
  ['class="ks-toolbar"', 'class="ks-toolbar rg-tools"'],
  ['class="ks-modes"', 'class="ks-modes rg-cluster"'],
  ['<button data-mode="name"', '<button class="rg-tool" data-mode="name"'],
  ['<button data-mode="key"', '<button class="rg-tool" data-mode="key"'],
  ['<button data-reset-keys', '<button class="rg-tool" data-reset-keys'],
  ['<i data-rg-icon="undo"></i>전체 초기화<span>(꾹)</span>', resetIcon + '전체 초기화'],
  ["키 칸을 클릭하고 새 조합을 누르세요.", "조합 클릭으로 변경 · × 제거 ·"],
  [" autofocus", ""],
]).trim();
const common = read("common.js");
// The existing dispatcher, conflict groups, map and filters already support
// aliases. Preserve an explicitly edited list (even []) in the in-memory writer.
const keymap = adapt(script("keymap.js"), [
  ['  { command: "app.zoomReset", key: "Ctrl+0" },', '  { command: "app.zoomReset", key: "Ctrl+0" },\n  { command: "settings.open", key: "Ctrl+," },'],
  ["const binding = { command, key };", "const binding = { command, key };\n  if (Array.isArray(value.aliases)) binding.aliases = combinations.aliases(key, value.aliases);"],
  ["if (prior?.aliases &&", "if (!patch.aliases && prior?.aliases &&"],
  ["const customized = normKey(key)", "const customized = !combinations.sameAliases(binding?.aliases, def?.aliases) || normKey(key)"],
  ["const { key, global } = desired.get(command);", "const { key, global, aliases = [] } = desired.get(command);"],
  ["else if (def && normKey(def.key)", "else if (def && combinations.sameAliases(aliases, def.aliases) && normKey(def.key)"],
  ["const change = { command, key, global };", "const change = { command, key, global, aliases };"],
]);
const rawMap = script("shortcut-map.js");
const map = rawMap
  .replace(between(rawMap, "function caps(", "function heldModifiers("), "const caps = spec => e(combinations.format(spec));\n\n")
  .replace('e(label(key)) +', '(keyIcons.get(key) ?? e(label(key))) +')
  .replace('aria-label="\' + e(key)', 'aria-label="\' + (key === "Meta" ? "Windows 키 (Meta)" : e(key))');
const rawTab = script("shortcut-settings.js");
const tab = adapt(rawTab, [
  [between(rawTab, "function commandRow(", "function installShortcutSettings("), ""],
  ["commandRow(row, commands.get(row.id), bindings.get(row.id)?.aliases || [])",
   "combinations.row(row, commands.get(row.id), bindings.get(row.id)?.aliases || [], groups)"],
  ["function apply(id, change) {", `function editCombination(button, spec) {
    const id = button.closest("[data-command]").dataset.command;
    const result = combinations.edit(bindings.get(id), button, spec);
    stopCapture();
    if (result.change) apply(id, result.change, result.focus);
    else {
      button.closest("li").querySelectorAll("[data-bind]")[result.focus].focus();
      if (result.duplicate) $("#event").textContent = "이 명령에 이미 지정된 조합입니다.";
    }
  }

  function apply(id, change, focus = 0) {`],
  ["{ key: r.key, global: r.global }", "{ key: r.key, global: r.global, aliases: bindings.get(r.id)?.aliases }"],
  ['item.querySelector("[data-bind]")', '(item.querySelectorAll("[data-bind]")[focus] || item.querySelector("[data-add-key]"))'],
  ['apply(el.closest("[data-command]").dataset.command, { key: spec });', 'editCombination(el, spec);'],
  ['button.hasAttribute("data-bind")', 'button.matches("[data-bind], [data-add-key]")'],
  ['apply(id, { key: null })', 'editCombination(button, null)'],
]);
const editor = between(tab, "const holdMs", "  sheet.onclose") +
  "  function resetSearch() {\n" + between(tab, "      initial = true;", "      sheet.showModal()") +
  '      list.scrollTop = 0;\n  }\n  return {\n    resetSearch, stopInput,\n' +
  tab.slice(tab.indexOf("    bindProject(data, writer)"));
const output = [
  "// Generated by sync-shortcuts.mjs from the local Rulegraph sources. Do not edit here.",
  "const F13 = (() => {",
  '"use strict";',
  'const root = document.getElementById("rg-workbench");',
  'root.querySelector("#editor").innerHTML = ' + JSON.stringify(markup) + ";",
  "// common.js — icons and the selected turbine in the main window sample",
  between(common, "const $ =", "root.insertAdjacentHTML("),
  between(common, "root.insertAdjacentHTML(", '<symbol id="rg-turbine"') +
    between(common, '<symbol id="rg-turbine"', "</symbol>") + "</symbol>\n" +
    between(common, "</defs>", "const cap ="),
  "// keymap.js — multi-shortcut prototype", keymap,
  "// shortcuts.js", script("shortcuts.js"),
  "// Lucide 1.96.0 — see lucide-LICENSE.txt.",
  "const keyIcons = new Map(" + JSON.stringify([["Meta", windowsIcon], ["Backspace", backspaceIcon]]) + ");",
  "const resetIcon = " + JSON.stringify(resetIcon) + ";",
  "const combinations = createCombinationEditor({ e, ic, resetIcon, normKey });",
  "const shortcuts = createShortcuts();",
  "// shortcut-map.js", "{", map,
  "// shortcut-settings.js — the new window supplies open, focus and close",
  editor,
  "return { $, $$, ic, shortcuts, editor: installShortcutSettings() };",
  "}", "})();", "",
].join("\n");
writeFileSync(new URL("shortcut-tab.js", import.meta.url), output);
