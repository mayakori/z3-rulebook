import { expect, test, vi } from "vitest";
import { mount } from "./fixture.js";
import { installAppZoom } from "../../src/app-zoom.js";

const ipc = mount("article.html", "reader-1");

test("opening a reader cannot undo a newer zoom from the main view", async () => {
  vi.stubGlobal("__RULEGRAPH_DEV_SUFFIX__", " [D02 · 1421]");
  const key = "rulegraph.preview.appZoom.v1";
  let resolveZoom;
  ipc.mockImplementation(async (command) => {
    if (command === "dev_zoom")
      return new Promise((resolve) => {
        resolveZoom = resolve;
      });
  });
  installAppZoom(document.body);
  await vi.waitFor(() => expect(resolveZoom).toBeTypeOf("function"));
  localStorage.setItem(key, "120");
  window.dispatchEvent(new StorageEvent("storage", { key, newValue: "120" }));
  resolveZoom(110);
  await vi.waitFor(() => expect(ipc).toHaveBeenCalledWith("set_app_zoom", { percent: 120 }));
  expect(ipc).not.toHaveBeenCalledWith("set_app_zoom", { percent: 110 });
  expect(localStorage.getItem(key)).toBe("120");
});
