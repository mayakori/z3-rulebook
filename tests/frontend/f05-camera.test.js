import { expect, test, vi } from "vitest";
import { mount, find } from "./fixture.js";

const ipc = mount("workspace.html", "main");
const { shortcuts } = await import("../../src/common.js");
const { createBoard } = await import("../../src/board.js");

test("F05 camera command reports one confirmed change per button or key", () => {
  const changed = vi.fn();
  const graph = createBoard({ changed });
  let menuOpen = false;
  shortcuts.setContext(() => ({ rulesView: true, menuOpen }));
  shortcuts.applyKeybindings([{ command: "graph.zoomIn", key: "F8" }]);
  const button = find("[data-camera=in]");
  const press = () => find("#rg-board").dispatchEvent(
    new KeyboardEvent("keydown", { key: "F8", bubbles: true, cancelable: true }),
  );
  button.click();
  expect(graph.snapshot().camera.z).toBeCloseTo(1.15);
  expect(press()).toBe(false);
  expect(graph.snapshot().camera.z).toBeCloseTo(1.15 ** 2);
  expect(changed).toHaveBeenCalledTimes(2);
  menuOpen = true;
  expect(press()).toBe(true);
  expect(changed).toHaveBeenCalledTimes(2);
  expect(ipc).not.toHaveBeenCalled();
});
