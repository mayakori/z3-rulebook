import { expect, test, vi } from "vitest";
import { mount, find } from "./fixture.js";

const ipc = mount("workspace.html", "main");
test("F13 waits for startup zoom before laying out the restored sheet", async () => {
  vi.stubGlobal("__RULEGRAPH_DEV_SUFFIX__", " [F13]");
  vi.stubGlobal("__RULEGRAPH_RESTORE__", { opened:true });
  const ready = Promise.withResolvers();
  ipc.mockImplementation(async cmd => {
    if (cmd === "dev_zoom") return 200;
    if (cmd === "set_app_zoom") return ready.promise;
    if (cmd === "refresh_folder") return {
      project:"reloaded", folder:"발전 설비", watching:true, revision:1,
      docs:[], warnings:[], report:{state:"none",issues:[],checks:[]},
    };
    return null;
  });
  await import("../../src/workspace.js");
  await vi.waitFor(() => expect(ipc).toHaveBeenCalledWith("set_app_zoom", {percent:200}));
  try {
    expect(find("#work").hidden).toBe(true);
  } finally {
    ready.resolve();
  }
  await vi.waitFor(() => expect(find("#work").hidden).toBe(false));
  expect(find("#folder").textContent).toBe("발전 설비");
  const { currentZoom } = await import("../../src/app-zoom.js");
  expect(currentZoom()).toBe(200);
});
