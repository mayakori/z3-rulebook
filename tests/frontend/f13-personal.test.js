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
  find("#shortcut-tab").click();
  find('[data-command="graph.zoomIn"] [data-add-key]').click();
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

test("F13 blocks commands throughout folder selection and resumes on cancel or error", async () => {
  let response = folder("owner", [{ command: "settings.open", key: "F4" }, binding]);
  let poll = null;
  ipc.mockImplementation(async (name) =>
    name === "choose_folder" ? response : name === "refresh_folder" ? poll : null);
  await choose();
  const refresh = Promise.withResolvers();
  poll = refresh.promise;
  window.dispatchEvent(new Event("focus"));
  await vi.waitFor(() => expect(ipc).toHaveBeenCalledWith("refresh_folder", expect.anything()));
  response = null;
  find("#choose").click();
  try {
    expect(find("#settings").disabled).toBe(true);
    expect(press("F4")).toBe(false);
    expect(dialog.open).toBe(false);
  } finally {
    refresh.resolve(null);
    poll = null;
  }
  await vi.waitFor(() => expect(find("#choose").disabled).toBe(false));
  expect(ipc.mock.calls.filter(([name]) => name === "choose_folder")).toHaveLength(2);
  for (const cancel of [true, false]) {
    const picker = Promise.withResolvers();
    response = picker.promise;
    ipc.mockClear();
    find("#choose").click();
    await vi.waitFor(() => expect(ipc).toHaveBeenCalledWith("choose_folder", {}));
    try {
      expect(find("#settings").disabled).toBe(true);
      find("#settings").click();
      expect(press("F4")).toBe(false);
      expect(dialog.open).toBe(false);
      expect(press("F8")).toBe(false);
      expect(pressWithCtrl()).toBe(false);
      expect(saved()).toHaveLength(0);
    } finally {
      if (cancel) picker.resolve(null);
      else picker.reject(new Error("열기 실패"));
    }
    await vi.waitFor(() => expect(find("#choose").disabled).toBe(false));
    expect(find("#folder").textContent).toBe("owner");
    expect(find("#settings").disabled).toBe(false);
    expect(press("F4")).toBe(true);
    expect(dialog.open).toBe(true);
    dialog.close();
  }
});

function pressWithCtrl() {
  const ev = new KeyboardEvent("keydown", { ctrlKey: true, key: "=", cancelable: true });
  window.dispatchEvent(ev);
  return ev.defaultPrevented;
}

test("F13 keeps capture active when a folder refresh returns the just saved bindings", async () => {
  let next = null;
  ipc.mockImplementation(async (name) => {
    if (name === "choose_folder") return folder("refresh-save");
    return name === "refresh_folder" ? next : null;
  });
  await choose();
  rebind();
  try {
    expect(await workspace.flushPersonal()).toBe(true);
    expect(saved()).toEqual([{ project: "refresh-save", change: { keybindings: [binding] } }]);
    const current = () => find('[data-command="app.zoomOut"] [data-bind]');
    current().click();
    expect(current().dataset.capturing).toBe("true");
    next = {
      ...folder("refresh-save", [{ command: "graph.zoomIn", global: false, key: "F8" }]),
      revision: 2, folder: "updated",
    };
    window.dispatchEvent(new Event("focus"));
    await vi.waitFor(() => expect(find("#folder").textContent).toBe("updated"));
    expect(current().dataset.capturing).toBe("true");
    expect(press("Escape")).toBe(true);
    expect(saved()).toHaveLength(1);
  } finally { dialog.close(); }
});
