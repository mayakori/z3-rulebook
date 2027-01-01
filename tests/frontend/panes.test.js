import { expect, test, vi } from "vitest";
import { mount, find } from "./fixture.js";
import { installPanes } from "../../src/panes.js";

mount("workspace.html", "main");

test("pane boundaries resize independently, preserve the canvas and reset per pane", () => {
  const area = find("#work"),
    frame = area.parentElement;
  const left = find("#library-divider"),
    right = find("#inspector-divider");
  const box = { width: 1200 };
  Object.defineProperty(area, "clientWidth", { get: () => box.width });
  Object.defineProperty(area, "clientHeight", { value: 600 });
  Object.defineProperty(find("#library"), "offsetWidth", { value: 180 });
  Object.defineProperty(find("#rg-inspect"), "offsetWidth", { value: 320 });
  Object.defineProperty(find("#rg-inspect"), "offsetHeight", { value: 240 });
  const size = (panel) => Number(panel.getAttribute("aria-valuenow"));
  const key = (panel, key) =>
    panel.dispatchEvent(
      new KeyboardEvent("keydown", { key, cancelable: true }),
    );
  const { layout, toggleLibrary } = installPanes(area);
  layout();
  expect([size(left), size(right)]).toEqual([180, 320]);
  key(left, "ArrowRight");
  key(right, "ArrowLeft");
  expect([size(left), size(right)]).toEqual([188, 328]);
  key(right, "End");
  expect(size(left) + size(right)).toBe(1200 - 240);
  right.dispatchEvent(new MouseEvent("dblclick"));
  expect([size(left), size(right)]).toEqual([188, 320]);
  box.width = 680;
  layout();
  expect(size(left) + size(right)).toBe(680 - 240);
  const clamped = size(right);
  const header = frame.style.getPropertyValue("--left");
  toggleLibrary();
  expect(size(right)).toBe(clamped);
  expect(frame.style.getPropertyValue("--left")).toBe(header);
  toggleLibrary();
  expect(size(right)).toBe(clamped);
  box.width = 1200;
  layout();
  expect([size(left), size(right)]).toEqual([188, 320]);
  area.style.setProperty("--stacked", "1");
  box.width = 540;
  layout();
  expect(right.getAttribute("aria-orientation")).toBe("horizontal");
  key(right, "ArrowUp");
  expect(frame.style.getPropertyValue("--bottom")).toBe("248px");
  expect(frame.style.getPropertyValue("--right")).toBe("");
  area.style.removeProperty("--stacked");
  box.width = 1200;
  layout();
  expect([size(left), size(right)]).toEqual([188, 320]);

  left.setPointerCapture = vi.fn();
  left.hasPointerCapture = () => true;
  left.releasePointerCapture = vi.fn();
  const pointer = (type, x) =>
    left.dispatchEvent(
      new PointerEvent(type, {
        clientX: x,
        isPrimary: true,
        pointerId: 7,
        button: 0,
      }),
    );
  pointer("pointerdown", 188);
  pointer("pointermove", 244);
  expect(size(left)).toBe(244);
  key(left, "Escape");
  expect(size(left)).toBe(188);
  expect(left.releasePointerCapture).toHaveBeenCalledWith(7);
  pointer("pointerdown", 188);
  pointer("pointermove", 225);
  pointer("pointerup", 225);
  expect([size(left), size(right)]).toEqual([225, 320]);
  expect(JSON.parse(sessionStorage.getItem("rulegraph.panes.v1")).left).toBe(
    225,
  );
  pointer("pointerdown", 225);
  toggleLibrary();
  expect(find("#library").hidden).toBe(false);
  key(left, "Escape");
  toggleLibrary();
  expect(find("#library").hidden && left.hidden).toBe(true);
  expect(Number(right.getAttribute("aria-valuemax"))).toBe(box.width - 240);
  key(right, "End");
  expect(size(right)).toBe(box.width - 240);
  toggleLibrary();
  expect(size(left)).toBe(225);
  expect(size(left) + size(right)).toBe(box.width - 240);
  area.style.setProperty("--stacked", "1");
  box.width = 540;
  layout();
  key(left, "ArrowRight");
  const compact = size(left), bottom = size(right);
  toggleLibrary();
  expect(size(right)).toBe(bottom);
  expect(left.hidden).toBe(true);
  toggleLibrary();
  expect([size(left), size(right)]).toEqual([compact, bottom]);
  expect(JSON.parse(sessionStorage.getItem("rulegraph.panes.v1")).left).toBe(225);
});
