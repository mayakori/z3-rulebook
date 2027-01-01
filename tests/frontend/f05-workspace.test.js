import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { find, mountPage } from "./page-fixture.js";

const ipc = mountPage("workspace.html", "main");
let common, board, input;
beforeEach(async () => {
  await import("../../src/workspace.js");
  common = await import("../../src/common.js");
  board = find("#rg-board");
  input = find("#palette-query");
});
const open = { project: "power", id: "c" };
const press = (el, key, opts = {}) => {
  const ev = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...opts });
  el.dispatchEvent(ev);
  return ev.defaultPrevented;
};
const zoom = () => ipc.mock.calls.filter(([cmd]) => cmd === "set_app_zoom");
const articles = () => ipc.mock.calls.filter(([cmd]) => cmd === "open_article");

async function load(project, keybindings) {
  const folder = {
    project, revision: 1, folder: "발전 설비", watching: true, warnings: [], keybindings,
    docs: [
      { id: "t", name: "증기터빈", kind: "node", nodes: [] },
      { id: "o", name: "석유 발전기", kind: "node", nodes: [] },
      { id: "c", name: "출력 상한", kind: "relation", nodes: ["t", "o"], text: "상한", file: "c.md" },
    ],
    report: {
      state: "complete", message: "제약 위반 1건", checks: {},
      issues: [{ kind: "violation", targets: ["c"], related: [], message: "상한" }],
    },
  };
  ipc.mockImplementation(async (cmd) => cmd === "choose_folder" ? folder : null);
  find("#choose").click();
  await vi.waitFor(() => expect(find("#choose").disabled).toBe(false));
  find("[data-list=t]").click();
  expect(document.activeElement).toBe(board);
}

afterEach(() => {
  vi.restoreAllMocks();
  find("#help-sheet").removeAttribute("open");
  if (document.activeElement===input) press(input,"Escape");
});

test("F05 plain F fits the sheet without intercepting typing and respects remapping", async () => {
  const helpKey = () => {
    const dialog = find("#help-sheet");
    dialog.showModal = () => { dialog.open = true; }; // jsdom lacks native dialogs
    try {
      find("#help").click();
      return find("#help-fit-key")?.textContent;
    } finally {
      dialog.open = false;
      delete dialog.showModal;
    }
  };
  await load("fit-default");
  expect(helpKey()).toBe("F");
  const transform = () => find("#rg-world").style.transform;
  const fitted = transform();
  find("[data-camera=in]").click();
  const enlarged = transform();
  expect(enlarged).not.toBe(fitted);
  input.focus();
  expect(press(input, "f")).toBe(false);
  press(input,"Escape");
  board.focus();
  // F09-B consumes Ctrl+F for read-only search. It must never fit the graph.
  expect(press(board, "f", { ctrlKey: true })).toBe(true);
  expect(document.activeElement).toBe(find("#palette-query"));
  expect(transform()).toBe(enlarged);
  press(document.activeElement,"Escape");
  expect(document.activeElement).toBe(board);
  for (const opts of [{ shiftKey: true }, { altKey: true }, { isComposing: true }])
    expect(press(board, "f", opts)).toBe(false);
  expect(transform()).toBe(enlarged);
  expect(press(board, "f")).toBe(true);
  expect(transform()).toBe(fitted);
  expect(find(".rg-active").dataset.el).toBe("t");
  expect(zoom()).toEqual([]);
  await load("fit-remapped", [{ command: "graph.fit", key: "J" }]);
  expect(helpKey()).toBe("J");
  find("[data-camera=in]").click();
  expect(press(board, "f")).toBe(false);
  expect(transform()).toBe(enlarged);
  expect(press(board, "j")).toBe(true);
  expect(transform()).toBe(fitted);
  await load("fit-disabled", [{ command: "-graph.fit" }]);
  expect(helpKey()).toBe("미지정");
  expect(press(board, "f")).toBe(false);
});

test("F07 help shows only the active fit and history shortcuts after collisions", async () => {
  await load("history-collisions", [
    { command: "app.zoomIn", key: "Ctrl+Z" },
    { command: "app.zoomOut", key: "Ctrl+Y" },
    { command: "app.zoomReset", key: "F" },
  ]);
  expect(press(board, "z", { ctrlKey: true })).toBe(true);
  await vi.waitFor(() => expect(zoom().at(-1)).toEqual(["set_app_zoom", { percent: 110 }]));
  expect(press(board, "f")).toBe(true);
  await vi.waitFor(() => expect(zoom().at(-1)).toEqual(["set_app_zoom", { percent: 100 }]));
  const dialog = find("#help-sheet");
  dialog.showModal = () => { dialog.open = true; };
  try {
    find("#help").click();
    expect(find("#help-fit-key").textContent).toBe("미지정");
    expect(find("#help-undo-key").textContent).toBe("미지정");
    expect(find("#help-redo-key").textContent).toBe("Ctrl+Shift+Z");
    expect(find('[data-help-command="settings.open"]').textContent).toBe("Ctrl+,");
  } finally {
    delete dialog.showModal;
  }
});

test("Q14 Ctrl+B and the footer toggle fully hide the library while preserving the active tab and filter", async () => {
  const library = find("#library"), divider = find("#library-divider"), button = find("#library-toggle");
  const toggle = (target = board, opts = {}) => press(target, "b", { ctrlKey: true, ...opts });
  await load("sidebar");
  expect(button.hidden).toBe(false);
  expect(button.getAttribute("aria-controls")).toBe("library");
  expect(button.closest("#library")).toBeNull();
  find("#rg-lib [data-group]").click();
  expect(find("#rg-lib [data-group]").ariaExpanded).toBe("false");
  expect(press(board, "f", { ctrlKey:true })).toBe(true);
  input.value = "터빈";
  input.dispatchEvent(new Event("input"));
  expect(toggle(input)).toBe(false);
  expect(input.value).toBe("터빈");
  expect(find("#palette-results [data-result=t]")).toBeTruthy();
  expect(find("#palette-results [data-result=o]")).toBeNull();
  press(input,"Escape");
  find("#favorites-tab").click();
  expect(toggle(find("#favorites-tab"), { isComposing: true })).toBe(false);
  expect(library.hidden).toBe(false);
  expect(toggle(find("#favorites-tab"))).toBe(true);
  expect(document.activeElement).toBe(board);
  expect(library.hidden && divider.hidden).toBe(true);
  expect(button.getAttribute("aria-expanded")).toBe("false");
  expect(toggle(board, { repeat: true })).toBe(true);
  expect(library.hidden).toBe(true);
  button.click();
  expect(library.hidden || divider.hidden).toBe(false);
  expect(button.getAttribute("aria-expanded")).toBe("true");
  expect(find("#favorites-tab").getAttribute("aria-selected")).toBe("true");
  find("#elements-tab").click();
  expect(find("#rg-lib [data-group]").ariaExpanded).toBe("false");
  expect(find("[data-list=t]")).toBeTruthy();
  expect(find("[data-list=o]").closest(".rg-entries").hidden).toBe(true);
  expect(find("[data-el=t].rg-active")).toBeTruthy();
  expect(toggle()).toBe(true);
  expect(toggle()).toBe(true);
  expect(library.hidden).toBe(false);
});

test("Q14 library toggle respects modal and menu ownership and the configured binding", async () => {
  await load("sidebar-custom", [{ command: "library.toggle", key: "F8" }]);
  const library = find("#library");
  expect(press(board, "b", { ctrlKey: true })).toBe(false);
  find("#issues").click();
  press(board, "F8");
  expect(library.hidden).toBe(false);
  find("#issues").click();
  find("#help-sheet").setAttribute("open", "");
  expect(press(board, "F8")).toBe(false);
  find("#help-sheet").removeAttribute("open");
  expect(press(board, "F8")).toBe(true);
  expect(library.hidden).toBe(true);
  find("#library-toggle").click();
  expect(library.hidden).toBe(false);
});

test("F05 board Delete respects IME modifiers consumption repeat and selection", async () => {
  await load("guards");
  for (const opts of [{ isComposing: true }, { keyCode: 229 }, { ctrlKey: true },
    { altKey: true }, { metaKey: true }, { shiftKey: true }, { repeat: true }]) {
    press(board, "Delete", opts);
    expect(find("[data-el=t].rg-active")).toBeTruthy();
  }
  board.addEventListener("keydown", (e) => e.preventDefault(), { once: true, capture: true });
  press(board, "Delete");
  expect(find("[data-el=t].rg-active")).toBeTruthy();
  input.focus();
  expect(press(input, "Backspace")).toBe(false);
  press(input,"Escape");
  expect(find("[data-el=t].rg-active")).toBeTruthy();
  board.focus();
  expect(press(board, "Backspace")).toBe(true);
  expect(find("[data-el=t]")).toBeNull();
  expect(press(board, "Delete")).toBe(false);
  find("[data-list=t]").click();
  expect(press(board, "Delete")).toBe(true);
  expect(find("[data-el=t]")).toBeNull();
});

test("F05 opens one claim through its button menu Alt click and rebound key", async () => {
  await load("power", JSON.stringify([{ command: "document.open", key: "F4", when: "rulesView && !inputFocused" }]));
  find("[data-mark=c]").click();
  const run = vi.spyOn(common.shortcuts.commands.get("document.open"), "run");
  find("#rg-inspect [data-open=c]").click();
  expect(run).toHaveBeenCalledTimes(1);
  find("#issues").click();
  find("#entries [data-open=c]").click();
  expect(find("#review").hidden).toBe(true);
  expect(document.activeElement).toBe(find("#issues"));
  expect(run).toHaveBeenCalledTimes(2);
  find("[data-rule=c]").dispatchEvent(new MouseEvent("click", { altKey: true, bubbles: true }));
  expect(run).toHaveBeenCalledTimes(3);
  board.focus();
  expect(press(board, "F4")).toBe(true);
  press(board, "F4", { repeat: true });
  expect(run).toHaveBeenCalledTimes(4);
  expect(articles()).toEqual(Array.from({ length: 4 }, () => ["open_article", open]));
  expect(await common.shortcuts.commands.run("document.open", { id: 1, node: true })).toBe(false);
  expect(press(board, "Enter", { ctrlKey: true })).toBe(false);
  expect(common.shortcuts.commands.get("rule.check")).toBeUndefined();
  expect(articles()).toHaveLength(4);
});

test("F05 preserves widget precedence capture and modal focus", async () => {
  await load("modal", ["Escape", "ArrowDown", "Home"].map((key, i) => ({
    command: ["app.zoomIn", "app.zoomOut", "app.zoomReset"][i], key,
  })));
  const btn = find("#issues");
  btn.focus();
  expect(press(btn, "ArrowDown")).toBe(true);
  expect(document.activeElement.dataset.open).toBe("c");
  expect(press(document.activeElement, "Escape")).toBe(true);
  expect(document.activeElement).toBe(btn);
  expect(find("#review").hidden).toBe(true);
  const capture = vi.fn();
  const release = common.shortcuts.capture(capture);
  try {
    expect(press(btn, "ArrowDown")).toBe(true);
    expect(find("#review").hidden).toBe(true);
    expect(capture).toHaveBeenCalledOnce();
  } finally { release(); }
  const dialog = find("#help-sheet");
  dialog.open = true;
  expect(press(dialog, "Escape")).toBe(false);
  dialog.open = false;
  await Promise.resolve();
  expect(zoom()).toEqual([]);
});

test("F05 switches folder bindings without leaking aliases or reinstalling zoom", async () => {
  const custom = [
    { command: "node.unplace", key: "J", when: "" },
    { command: "app.zoomIn", key: "F7" },
    { command: "graph.zoomIn", key: "F8" },
  ];
  await load("power-a", custom);
  expect(press(board, "Delete")).toBe(false);
  expect(press(board, "Backspace")).toBe(false);
  expect(press(board, "=", { ctrlKey: true })).toBe(false);
  expect(press(board, "F7")).toBe(true);
  await vi.waitFor(() => expect(zoom()).toEqual([["set_app_zoom", { percent: 110 }]]));
  find("[data-camera=reset]").click();
  expect(press(board, "F8")).toBe(true);
  expect(find(".rg-ratio").textContent).toBe("115%");
  input.focus();
  expect(press(input, "j")).toBe(false);
  press(input,"Escape");
  expect(find("[data-el=t]")).toBeTruthy();
  board.focus();
  expect(press(board, "j")).toBe(true);
  expect(find("[data-el=t]")).toBeNull();
  await load("power-b", [{ command: "-node.unplace" }]);
  expect(press(board, "j")).toBe(false);
  expect(press(board, "F7")).toBe(false);
  expect(press(board, "Delete")).toBe(false);
  expect(press(board, "Backspace")).toBe(false);
  expect(press(board, "0", { ctrlKey: true })).toBe(true);
  await vi.waitFor(() => expect(zoom().at(-1)).toEqual(["set_app_zoom", { percent: 100 }]));
  await load("power-c");
  expect(press(board, "Delete")).toBe(true);
  expect(find("[data-el=t]")).toBeNull();
});

test("F05 typing wins over custom zoom letters without losing standard zoom chords", async () => {
  await load("edit", [
    { command: "app.zoomIn", key: "J" },
    { command: "app.zoomReset", key: "Backspace" },
  ]);
  input.focus();
  expect(press(input, "j")).toBe(false);
  expect(press(input, "Backspace")).toBe(false);
  expect(press(input, "-", { ctrlKey: true })).toBe(true);
  press(input,"Escape");
  await vi.waitFor(() => expect(zoom()).toEqual([["set_app_zoom", { percent: 90 }]]));
  board.focus();
  expect(press(board, "j")).toBe(true);
  await vi.waitFor(() => expect(zoom().at(-1)).toEqual(["set_app_zoom", { percent: 100 }]));
});

test("F05 toolbar command shares one toggle with the keyboard and skips repeats", async () => {
  await load("toolbar", [{ command: "verification.toggle", key: "F8" }]);
  const toggle = find("#issues");
  const panel = find("#review");
  const run = vi.spyOn(common.shortcuts.commands.get("verification.toggle"), "run");
  toggle.click();
  expect(panel.hidden).toBe(false);
  expect(press(document.activeElement, "F8")).toBe(true);
  expect(panel.hidden).toBe(true);
  expect(press(toggle, "F8")).toBe(true);
  expect(document.activeElement.dataset.open).toBe("c");
  press(document.activeElement, "F8", { repeat: true });
  expect(panel.hidden).toBe(false);
  expect(run).toHaveBeenCalledTimes(3);
  press(document.activeElement, "Escape");
  expect(document.activeElement).toBe(toggle);
  expect(articles()).toEqual([]);
});

test("F05 modal and IME zoom never reach IPC and pagehide detaches the store", async () => {
  await load("closing");
  const dialog = find("#help-sheet");
  dialog.open = true;
  expect(press(dialog, "=", { ctrlKey: true })).toBe(false);
  dialog.open = false;
  expect(press(board, "=", { ctrlKey: true, keyCode: 229 })).toBe(false);
  board.addEventListener("keydown", (e) => e.preventDefault(), { once: true });
  press(board, "=", { ctrlKey: true });
  window.dispatchEvent(new Event("pagehide"));
  expect(press(board, "=", { ctrlKey: true })).toBe(false);
  window.dispatchEvent(new StorageEvent("storage", { key: "rulegraph.preview.appZoom.v1", newValue: "130" }));
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(zoom()).toEqual([]);
});
