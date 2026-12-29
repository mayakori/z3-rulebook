import { expect, test, vi } from "vitest";
import { find, mount } from "./fixture.js";

const ipc = mount("detail.html", "detail-c");
localStorage.setItem("rulegraph.preview.appZoom.v1", "120");
await import("../../src/detail.js");
const initialCalls = [...ipc.mock.calls];

test("detail restores app zoom, follows other windows and can change it", async () => {
  expect(initialCalls).toEqual([["set_app_zoom", { percent: 120 }]]);
  const key = "rulegraph.preview.appZoom.v1";
  window.dispatchEvent(new StorageEvent("storage", { key, newValue: "140" }));
  await vi.waitFor(() => expect(ipc).toHaveBeenCalledWith("set_app_zoom", { percent: 140 }));
  window.dispatchEvent(new KeyboardEvent("keydown", { key: "-", ctrlKey: true }));
  await vi.waitFor(() => expect(localStorage.getItem(key)).toBe("130"));
  expect(ipc).toHaveBeenLastCalledWith("set_app_zoom", { percent: 130 });
  expect(find("#document-title").textContent).toContain("출력 상한");
});

test("the current label selects one document and excludes it from comparison", () => {
  expect(find("#document-title").textContent).toContain("출력 상한");
  expect(find('#compare-options [data-id="c"]')).toBeNull();
  expect(find("#paper").textContent).toContain("130 kW > 120 kW");
  expect(ipc).not.toHaveBeenCalled();
});

test("comparison sends the other ID and keeps the original document", () => {
  find("#compare").click();
  find('#compare-options [data-id="b"]').click();
  expect(ipc).toHaveBeenCalledExactlyOnceWith("open_detail", { id: "b", compare: true });
  expect(find("#document-title").textContent).toContain("출력 상한");
  expect(find("#compare-options").hidden).toBe(true);
});

test("comparison errors are displayed without losing the source", async () => {
  ipc.mockRejectedValueOnce(new Error("test rejection"));
  find("#compare").click();
  find('#compare-options [data-id="b"]').click();
  await vi.waitFor(() => expect(find("#feedback").textContent).toContain("test rejection"));
  expect(find("#document-title").textContent).toContain("출력 상한");
});
