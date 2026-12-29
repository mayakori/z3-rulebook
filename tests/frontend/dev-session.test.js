import { expect, test, vi } from "vitest";
import { mount, find } from "./fixture.js";

const ipc = mount("workspace.html", "main");
test("worktree title and native zoom survive a change of Vite port", async () => {
  vi.stubGlobal("__RULEGRAPH_DEV_SUFFIX__", " [D02 창 분리 · 1421]");
  const zoom = "rulegraph.preview.appZoom.v1";
  localStorage.setItem(zoom, "80");
  ipc.mockImplementation(async (cmd) => {
    if (cmd === "dev_zoom") return 130;
    if (cmd === "choose_folder")
      return {
        project: "session-b",
        folder: "공통 폴더",
        watching: true,
        revision: 1,
        docs: [],
        warnings: [],
        report: { state: "none", issues: [], checks: {} },
      };
    return null;
  });
  await import("../../src/workspace.js");
  await vi.waitFor(() => expect(ipc).toHaveBeenCalledWith("set_app_zoom", { percent: 130 }));
  expect(localStorage.getItem(zoom)).toBe("130");
  find("#choose").click();
  await vi.waitFor(() => expect(document.title).toBe("공통 폴더 — Rulegraph [D02 창 분리 · 1421]"));
  window.dispatchEvent(new KeyboardEvent("keydown", { key: "+", ctrlKey: true }));
  await vi.waitFor(() =>
    expect(ipc).toHaveBeenCalledWith("set_app_zoom", { percent: 140, persist: true }),
  );
  expect(localStorage.getItem(zoom)).toBe("140");
});
