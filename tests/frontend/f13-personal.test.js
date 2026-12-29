import { beforeEach, expect, test, vi } from "vitest";
import { find, mount } from "./fixture.js";

const ipc = mount("workspace.html", "main");
const workspace = await import("../../src/workspace.js");
const dialog = find("#settings-sheet");
const saved = () => ipc.mock.calls.filter(([name]) => name === "save_personal").map(([, args]) => args);
const binding = { command: "graph.zoomIn", key: "F8", global: false };
function folder(project, keybindings = []) {
  return {
    project, keybindings, folder: project, docs: [], revision: 1, watching: true, warnings: [],
    report: { state: "none", issues: [], checks: {} },
    personal: { workspace: null, appZoom: 100, keybindings, notice: "" },
  };
}
async function choose() {
  find("#choose").click();
  await vi.waitFor(() => expect(find("#choose").disabled).toBe(false));
}
function press(key) {
  const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true });
  document.activeElement.dispatchEvent(event);
  return event.defaultPrevented;
}
function rebind() {
  find("#settings").click();
  find('[data-command="graph.zoomIn"] [data-bind]').click();
  expect(press("F8")).toBe(true);
}
beforeEach(() => {
  dialog.showModal = () => { dialog.open = true; };
  dialog.close = () => {
    dialog.open = false;
    dialog.dispatchEvent(new Event("close"));
  };
});

test("F13 flushes a pending binding to F03 before leaving the issuing project", async () => {
  let next = folder("A");
  ipc.mockImplementation(async (name) => name === "choose_folder" ? next : null);
  await choose();
  rebind();
  try {
    expect(saved()).toEqual([]);
    expect(workspace.flushPersonal).toBeTypeOf("function");
    expect(await workspace.flushPersonal()).toBe(true);
    expect(saved()).toEqual([{ project: "A", change: { keybindings: [binding] } }]);
    expect(find("#shortcut-status").textContent).toBe("저장됨");
  } finally { dialog.close(); }
  next = folder("B");
  await choose();
  expect(press("F8")).toBe(false);
  next = folder("reopened-A", [binding]);
  await choose();
  expect(press("F8")).toBe(true);
  await workspace.flushPersonal();
  expect(find(".rg-ratio").textContent).toBe("115%");
  expect(saved()).toHaveLength(2);
  expect(saved()[1]).toMatchObject({ project: "reopened-A", change: { workspace: {
    board: { camera: { z: 1.15 } },
  } } });
});

test("F13 keeps failed shortcut edits in the original project until retry succeeds", async () => {
  let next = folder("old"), fail = true;
  ipc.mockImplementation(async (name) => {
    if (name === "choose_folder") return next;
    if (name === "save_personal" && fail) throw new Error("저장 실패");
    return null;
  });
  await choose();
  rebind();
  dialog.close();
  next = folder("new");
  await choose();
  expect(find("#folder").textContent).toBe("old");
  expect(saved()).toEqual([{ project: "old", change: { keybindings: [binding] } }]);
  find("#settings").click();
  try {
    expect(find("#shortcut-retry").hidden).toBe(false);
    fail = false;
    find("#shortcut-retry").click();
    await vi.waitFor(() => expect(find("#shortcut-status").textContent).toBe("저장됨"));
    expect(saved()).toEqual([saved()[0], saved()[0]]);
  } finally { dialog.close(); }
  await choose();
  expect(find("#folder").textContent).toBe("new");
  expect(press("F8")).toBe(false);
});

test("F13 reflects a successful workspace retry in the settings tab", async () => {
  let fail = true;
  ipc.mockImplementation(async (name) => {
    if (name === "choose_folder") return folder("footer-retry");
    if (name === "save_personal" && fail) throw new Error("저장 실패");
    return null;
  });
  await choose();
  rebind();
  dialog.close();
  await vi.waitFor(() => expect(find("#shortcut-retry").hidden).toBe(false));
  expect(find("#retry-save").hidden).toBe(false);
  fail = false;
  find("#retry-save").click();
  await vi.waitFor(() => expect(find("#retry-save").hidden).toBe(true));
  find("#settings").click();
  try {
    expect(find("#shortcut-retry").hidden).toBe(true);
    expect(find("#shortcut-status").textContent).toBe("저장됨");
    expect(saved()).toHaveLength(2);
    expect(saved()[1]).toEqual({ project: "footer-retry", change: { keybindings: [binding] } });
  } finally { dialog.close(); }
});
