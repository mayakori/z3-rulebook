import { expect, test, vi } from "vitest";
import { mount, find } from "./fixture.js";

const ipc = mount("workspace.html", "main");
test("worktree title and native zoom survive a change of Vite port", async () => {
  const task = "F13 단축키 설정";
  vi.stubGlobal("__RULEGRAPH_DEV_TITLE__", task);
  vi.stubGlobal("__RULEGRAPH_DEV_SUFFIX__", " [F13 단축키 설정 · 1421]");
  let folder = "공통 폴더";
  const zoom = "rulegraph.preview.appZoom.v1";
  localStorage.setItem(zoom, "80");
  ipc.mockImplementation(async (cmd) => {
    if (cmd === "dev_zoom") return 130;
    if (cmd === "choose_folder")
      return {
        project: folder,
        folder,
        watching: true,
        revision: 1,
        docs: [],
        warnings: [],
        report: { state: "none", issues: [], checks: {} },
      };
    return null;
  });
  await import("../../src/workspace.js");
  expect(document.title).toBe(task);
  await vi.waitFor(() => expect(ipc).toHaveBeenCalledWith("set_app_zoom", { percent: 130 }));
  expect(localStorage.getItem(zoom)).toBe("130");
  find("#choose").click();
  await vi.waitFor(() => expect(find("#folder").textContent).toBe(folder));
  expect(document.title).toBe(task);
  folder = "다른 데이터";
  find("#choose").click();
  await vi.waitFor(() => expect(find("#folder").textContent).toBe(folder));
  expect(document.title).toBe(task);
  window.dispatchEvent(new KeyboardEvent("keydown", { key: "+", ctrlKey: true }));
  await vi.waitFor(() =>
    expect(ipc).toHaveBeenCalledWith("set_app_zoom", { percent: 140, persist: true }),
  );
  expect(localStorage.getItem(zoom)).toBe("140");
});
