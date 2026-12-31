import { expect, test, vi } from "vitest";
import { mount, find } from "./fixture.js";

const ipc = mount("workspace.html", "main");
await import("../../src/workspace.js");
const {shortcuts}=await import("../../src/common.js");
const board = find("#rg-board");
board.setPointerCapture = vi.fn();
board.hasPointerCapture = () => false;
const docs = [
  { kind: "node", id: "t", name: "증기터빈", file: "t.md", nodes: [] },
  { kind: "node", id: "o", name: "석유 발전기", file: "o.md", nodes: [] },
  { kind: "relation", id: "c", name: "출력 상한", file: "c.md", nodes: ["t", "o"], text: "출력 ≤" },
];
const folder = (project, workspace = null, appZoom = 100) => ({
  project, folder: "발전 설비", docs, revision: 1, watching: true, warnings: [],
  report: { state: "none", message: "결과 없음", issues: [], checks: {} },
  personal: { workspace, appZoom, notice: "", keybindings: [] },
});
async function choose() {
  find("#choose").click();
  await vi.waitFor(() => expect(find("#choose").disabled).toBe(false));
}
function drag(target, x, y, button = 0) {
  for (const type of ["pointerdown", "pointermove", "pointerup"]) {
    const down = type === "pointerdown";
    const ev = new MouseEvent(type, {
      bubbles: true, button, clientX: down ? 0 : x, clientY: down ? 0 : y,
    });
    Object.defineProperties(ev, { pointerId: { value: 7 }, isPrimary: { value: true } });
    (down ? target : board).dispatchEvent(ev);
  }
}
const active = () => find(".rg-active")?.dataset.el;
const saves = () => ipc.mock.calls.filter(([cmd]) => cmd === "save_personal").map(([, arg]) => arg);

test("F03 reopens a moved turbine and hidden oil generator by ID with independent zoom", async () => {
  let next = folder("A", null, 120);
  ipc.mockImplementation(async (cmd) => cmd === "choose_folder" ? next : null);
  await choose();
  find("[data-list=t]").click();
  drag(find("[data-el=t]"), 44, 100);
  find("[data-list=o]").click();
  board.focus();
  expect(await shortcuts.commands.run("node.hide")).toBe(true);
  find("[data-list=t]").click();
  find("[data-rule=c]").click();
  find("[data-camera=in]").click();
  drag(board, 31, 27, 2);
  const camera = find("#rg-world").style.transform;
  expect(find("[data-el=t]").style.left).toBe("44px");
  expect(find("[data-el=o]")).toBeNull();
  next = folder("B");
  await choose();
  expect(active()).toBeUndefined();
  expect(find(".rg-ratio").textContent).toBe("100%");
  const saved = saves().at(-1);
  expect(saved?.project).toBe("A");
  const view = saved.change.workspace;
  expect(view).toMatchObject({ version: 1, selected: "t", mark: "c", hidden: ["o"], placed: ["t"] });
  expect(view.board.camera.z).toBeCloseTo(1.15);
  expect(JSON.stringify(view)).not.toMatch(/appZoom|project|증기|\.md|report|profileId|sessionId/);
  next = { ...folder("new-A", view, 120), docs: [
    { ...docs[0], name: "새 터빈", file: "다른 경로.md" }, ...docs.slice(1),
    { ...docs[0], id: "different" },
  ] };
  const count = saves().length;
  await choose();
  expect(find(".rg-active").textContent).toContain("새 터빈");
  expect(find(".rg-active").style.top).toBe("100px");
  expect(find("[data-rule=c]").getAttribute("aria-pressed")).toBe("true");
  expect(find("[data-restore=o]")).toBeTruthy();
  expect(find("#rg-world").style.transform).toBe(camera);
  expect(find("[data-el=different]")).toBeNull();
  expect(saves()).toHaveLength(count);
  expect(ipc).toHaveBeenCalledWith("set_app_zoom", { percent: 120 });
  window.dispatchEvent(new KeyboardEvent("keydown", { key: "+", ctrlKey: true }));
  await vi.waitFor(() => expect(saves().at(-1)).toEqual({ project: "new-A", change: { appZoom: 130 } }));
  expect(find("#rg-world").style.transform).toBe(camera);
});

test("F03 rejects ambiguous IDs and keeps the camera on refresh", async () => {
  const view = {
    version: 1, selected: "t", mark: "c", hidden: [], placed: ["t", "o"], folded: [],
    board: { positions: [["t", { x: 0, y: 0 }], ["o", { x: 200, y: 0 }]],
      camera: { x: 999, y: 321, z: 2 }, fitted: false },
  };
  const conflict = { ...docs[0], conflict: true };
  const data = { ...folder("duplicate", view), docs: [conflict, { ...conflict, file: "copy.md" }, ...docs.slice(1)] };
  ipc.mockImplementation(async (cmd) => cmd === "choose_folder" ? data :
    cmd === "refresh_folder" ? { ...folder("duplicate", view), revision: 2 } : null);
  await choose();
  expect(active()).toBeUndefined();
  expect(find("[data-el=t]")).toBeNull();
  expect(find("[data-el=o]")).toBeTruthy();
  const camera = find("#rg-world").style.transform;
  window.dispatchEvent(new Event("focus"));
  await vi.waitFor(() => expect(active()).toBe("t"));
  expect(find("#rg-world").style.transform).toBe(camera);
  expect(saves()).toHaveLength(0);
});

test("F03 close hook waits for the last accepted board edit", async () => {
  const { flushPersonal } = await import("../../src/workspace.js");
  expect(flushPersonal).toBeTypeOf("function");
  let release;
  ipc.mockImplementation(async (cmd) => {
    if (cmd === "choose_folder") return folder("closing");
    if (cmd === "save_personal" && saves().length === 1)
      return new Promise((resolve) => { release = resolve; });
    return null;
  });
  await choose();
  find("[data-list=t]").click();
  find("[data-list=o]").click();
  const ready = vi.fn();
  const wait = flushPersonal().then(ready);
  await Promise.resolve();
  expect(ready).not.toHaveBeenCalled();
  release({});
  await wait;
  expect(ready).toHaveBeenCalledWith(true);
  expect(saves().at(-1).change.workspace.selected).toBe("o");
});

test("F03 serializes edits and retries the newest failed snapshot before switching", async () => {
  let release, count = 0, next = folder("lag");
  ipc.mockImplementation(async (cmd) => {
    if (cmd === "choose_folder") return next;
    if (cmd !== "save_personal") return null;
    count++;
    if (count === 1) return new Promise((resolve) => { release = resolve; });
    if (count === 2) throw new Error("쓰기 실패");
    return { notice: "이 PC에만 저장" };
  });
  await choose();
  find("[data-list=t]").click();
  await vi.waitFor(() => expect(count).toBe(1));
  find("[data-list=o]").click();
  find("[data-camera=in]").click();
  expect(count).toBe(1);
  release({});
  await vi.waitFor(() => expect(find("#status").textContent).toContain("저장 안 됨"));
  expect(active()).toBe("o");
  expect(find("#retry-save").hidden).toBe(false);
  expect(saves()[1].change.workspace.selected).toBe("o");
  expect(saves()[1].change.workspace.board.camera.z).toBeCloseTo(1.15);
  find("#retry-save").click();
  await vi.waitFor(() => expect(find("#retry-save").hidden).toBe(true));
  expect(saves()[2]).toEqual(saves()[1]);
  expect(find("#status").textContent).toContain("이 PC");
  next = folder("after");
  await choose();
  expect(active()).toBeUndefined();
  expect(find("footer").hidden).toBe(false);
  expect(find("footer #status").textContent).toBe("");
  expect(find("#retry-save").hidden).toBe(true);
});

test("D11 a lost save acknowledgement keeps only the queued newer edit for retry", async () => {
  const { personalWriter } = await import("../../src/personal.js");
  const first = Promise.withResolvers();
  const writes = [];
  ipc.mockImplementation(async (cmd, { change } = {}) => {
    if (cmd !== "save_personal") return null;
    writes.push(change.appZoom);
    if (writes.length === 1) return first.promise;
    return {};
  });
  const status = vi.fn();
  const writer = personalWriter(folder("lost-ack"), status);
  writer.edit("appZoom", 120);
  writer.edit("appZoom", 140);
  expect(writes).toEqual([120]);
  first.reject(new Error("lost acknowledgement"));
  expect(await writer.flush()).toBe(false);
  expect(status).toHaveBeenLastCalledWith(expect.stringContaining("저장 안 됨"), true);
  expect(writes).toEqual([120]);
  await writer.retry();
  expect(await writer.flush()).toBe(true);
  await writer.retry();
  expect(writes).toEqual([120, 140]);
  expect(status).toHaveBeenLastCalledWith("", false);
});

function confirmed(project, appZoom) {
  const view = folder(project, null, appZoom);
  view.personal.confirmedKey = "appZoom";
  return view;
}

test("D11 confirming the same project's applied edit prevents a duplicate write", async () => {
  const { personalWriter } = await import("../../src/personal.js");
  const project = "committed";
  let stored = 100;
  ipc.mockImplementation(async (cmd, args) => {
    if (cmd === "save_personal") {
      stored = args.change.appZoom;
      throw new Error("lost acknowledgement");
    }
    if (cmd === "refresh_folder") return confirmed(project, stored);
  });
  const writer = personalWriter(folder(project), vi.fn());
  writer.edit("appZoom", 120);
  expect(await writer.flush()).toBe(true);
  expect(ipc).toHaveBeenCalledWith("refresh_folder", {
    project, revision: 0, force: false, confirmPersonal: "appZoom",
  });
  await writer.retry();
  expect(stored).toBe(120);
  expect(saves()).toHaveLength(1);
});

test("D11 an unconfirmed zoom cannot discard a return to the original value", async () => {
  const { personalWriter } = await import("../../src/personal.js");
  for (const when of ["queued", "after", "stale"]) {
    ipc.mockReset();
    const first = Promise.withResolvers();
    const status = vi.fn();
    let stored = 100;
    ipc.mockImplementation(async (cmd, args) => {
      if (cmd === "refresh_folder") {
        if (when === "stale") return folder(when);
        return when === "queued" ? confirmed(when, stored) : confirmed("other", 100);
      }
      if (cmd === "save_personal") {
        stored = args.change.appZoom;
        if (saves().length === 1) return first.promise;
      }
    });
    const writer = personalWriter(folder(when), status);
    writer.edit("appZoom", 120);
    if (when !== "after") writer.edit("appZoom", 100);
    first.reject(new Error("lost acknowledgement"));
    expect(await writer.flush()).toBe(false);
    if (when === "after") writer.edit("appZoom", 100);
    expect(await writer.flush()).toBe(false);
    expect(stored).toBe(120);
    expect(status).toHaveBeenLastCalledWith(expect.stringContaining("저장 안 됨"), true);
    await writer.retry();
    expect(await writer.flush()).toBe(true);
    expect(stored).toBe(100);
    expect(saves().map(call => call.change.appZoom)).toEqual([120, 100]);
    expect(status).toHaveBeenLastCalledWith("", false);
  }
});

test("D11 a confirmed rollback clears the error without rewriting the original", async () => {
  const { personalWriter } = await import("../../src/personal.js");
  const status = vi.fn();
  ipc.mockImplementation(async (cmd) => {
    if (cmd === "save_personal") throw new Error("rollback");
    if (cmd === "refresh_folder") return confirmed("rollback", 100);
  });
  const writer = personalWriter(folder("rollback"), status);
  writer.edit("appZoom", 120);
  expect(await writer.flush()).toBe(false);
  writer.edit("appZoom", 100);
  expect(await writer.flush()).toBe(true);
  expect(saves()).toHaveLength(1);
  expect(status).toHaveBeenLastCalledWith("", false);
});

test("D11 acknowledgement matches reordered object keys and preserves array order", async () => {
  const { personalWriter } = await import("../../src/personal.js");
  const data = folder("settings");
  const first = { command: "graph.fit", key: "F" };
  const second = { command: "graph.hide", key: "H" };
  ipc.mockImplementation(async (cmd) => {
    if (cmd === "save_personal") throw new Error("lost acknowledgement");
    if (cmd === "refresh_folder") return {
      ...data,
      personal: {
        confirmedKey: "keybindings",
        keybindings: [{ key: "F", command: "graph.fit" }, second],
      },
    };
  });
  const writer = personalWriter(data, vi.fn());
  writer.edit("keybindings", [first, second]);
  expect(await writer.flush()).toBe(true);
  writer.edit("keybindings", [second, first]);
  expect(await writer.flush()).toBe(false);
});

test("F03 an unregistered picker stays usable without issuing writes", async () => {
  let data = { ...folder("unbound"), personal: { available: false, notice: "프로필 확인 필요" } };
  ipc.mockImplementation(async (cmd) => {
    if (cmd === "choose_folder") return data;
    if (cmd === "save_personal") throw new Error("no profile");
    return null;
  });
  await choose();
  find("[data-list=t]").click();
  expect(find("#status").textContent).toContain("프로필 확인 필요");
  data = folder("registered");
  await choose();
  expect(active()).toBeUndefined();
  expect(saves()).toHaveLength(0);
});
