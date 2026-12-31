import { beforeEach, expect, test, vi } from "vitest";
import { find, mount } from "./fixture.js";

const ipc = mount("index.html", "main");
await import("../../src/dashboard.js");

beforeEach(() => find('.rg-lib-item[data-id="t"]').click());

test("the preview also uses the shared toolbar dropdown and plain wheel", () => {
  const toggle=find("[data-act=violation]");
  const list=find("#rg-issues");
  expect(find(".rg-logo")).toBeNull();
  toggle.click();
  expect(list.hidden).toBe(false);
  expect(toggle.getAttribute("aria-expanded")).toBe("true");
  list.querySelector("button").dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",bubbles:true,cancelable:true}));
  expect(list.hidden).toBe(true);
  expect(document.activeElement).toBe(toggle);
  const board=find("#rg-board");
  const rect=vi.spyOn(board,"getBoundingClientRect").mockReturnValue(new DOMRect(0,0,800,600));
  for(const deltaY of [-120,120]) {
    const event = new WheelEvent("wheel",{deltaY,cancelable:true});
    board.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
  }
  rect.mockRestore();
});

test("the preview keeps the verification dropdown inside the open inspector", () => {
  const toggle=find("[data-act=violation]");
  const list=find("#rg-issues");
  const drawer=find("[data-act=drawer]");
  expect(find(".rg-logo")).toBeNull();
  expect(find("#rg-inspect").firstElementChild.contains(toggle)).toBe(true);
  drawer.click();
  toggle.click();
  expect(drawer.getAttribute("aria-expanded")).toBe("true");
  expect(list.hidden).toBe(false);
  expect(toggle.getAttribute("aria-expanded")).toBe("true");
  list.querySelector("button").dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",bubbles:true,cancelable:true}));
  expect(list.hidden).toBe(true);
  expect(document.activeElement).toBe(toggle);
  expect(drawer.getAttribute("aria-expanded")).toBe("true");
  toggle.click();
  list.querySelector("button").click();
  expect(list.hidden).toBe(true);
  expect(drawer.getAttribute("aria-expanded")).toBe("true");
  find(".rg-backdrop").click();
});

test("app zoom handles main and keypad keys without changing the graph zoom", async () => {
  const board = find("#rg-board");
  const rect = vi.spyOn(board, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 800, 600));
  const graphZoom = () => JSON.parse(localStorage.getItem("rulegraph.preview.view.v1")).z;
  const wheel = new WheelEvent("wheel", { deltaY: -120, cancelable: true });
  board.dispatchEvent(wheel);
  for(const deltaY of [-120,120]) {
    const zoom = new WheelEvent("wheel",{deltaY,ctrlKey:true,cancelable:true});
    board.dispatchEvent(zoom);
    expect(zoom.defaultPrevented).toBe(true);
  }
  rect.mockRestore();
  expect(wheel.defaultPrevented).toBe(true);
  expect(graphZoom()).toBe(1.1);
  const press = (key, options = {}) => {
    const event = new KeyboardEvent("keydown", {
      key, ctrlKey: true, bubbles: true, cancelable: true, ...options,
    });
    find("#rg-input").dispatchEvent(event);
    return event.defaultPrevented;
  };
  expect(press("=", { code: "Equal" })).toBe(true);
  expect(press("+", { code: "Equal", shiftKey: true })).toBe(true);
  expect(press("+", { code: "NumpadAdd" })).toBe(true);
  expect(press("-", { code: "NumpadSubtract" })).toBe(true);
  expect(press("-", { code: "Minus" })).toBe(true);
  expect(press("0", { code: "Digit0" })).toBe(true);
  await vi.waitFor(() => expect(ipc.mock.calls).toEqual(
    [110, 100, 110, 120, 130, 120, 110, 100].map(percent => ["set_app_zoom", { percent }]),
  ));
  expect(graphZoom()).toBe(1.1);
  expect(find(".rg-app-zoom").textContent).toContain("100%");
});

test("bare keys, IME input and other shortcuts never change app zoom", () => {
  for (const modifiers of [
    { ctrlKey: false }, { altKey: true }, { metaKey: true }, { isComposing: true },
    { key: "Insert", code: "Numpad0" }, { key: "_", code: "Minus", shiftKey: true },
  ]) {
    const event = new KeyboardEvent("keydown", {
      ctrlKey: true, key: "+", bubbles: true, cancelable: true, ...modifiers,
    });
    find("#rg-input").dispatchEvent(event);
    expect(event.defaultPrevented).toBe(false);
  }
  expect(ipc).not.toHaveBeenCalled();
});

test("app zoom clamps both ends, resets and recovers from a rejected change", async () => {
  const press = (key) => window.dispatchEvent(new KeyboardEvent("keydown", { ctrlKey: true, key }));
  const saved = () => localStorage.getItem("rulegraph.preview.appZoom.v1");
  for (let i = 0; i < 12; i++) press("+");
  await vi.waitFor(() => expect(saved()).toBe("200"));
  for (let i = 0; i < 18; i++) press("-");
  await vi.waitFor(() => expect(saved()).toBe("50"));
  expect(ipc).toHaveBeenCalledTimes(25);
  press("0");
  await vi.waitFor(() => expect(saved()).toBe("100"));
  ipc.mockRejectedValueOnce(new Error("zoom failed"));
  press("+");
  await vi.waitFor(() => expect(find(".rg-app-zoom").textContent).toContain("못했습니다"));
  expect(saved()).toBe("100");
  press("-");
  await vi.waitFor(() => expect(saved()).toBe("90"));
  press("0");
  await vi.waitFor(() => expect(saved()).toBe("100"));
});

test("a definition opens by ID without invoking the native runtime", () => {
  find('.rg-open-doc[data-id="def-t"]').click();
  expect(ipc).toHaveBeenCalledExactlyOnceWith("open_detail", { id: "def-t", compare: false });
});

test("a normal rule click selects it, Alt+click requests a separate document", () => {
  const limit = () => find('#rg-inspect [data-act="rule"][data-id="c"]');
  limit().click();
  expect(limit().getAttribute("aria-pressed")).toBe("true");
  expect(ipc).not.toHaveBeenCalled();
  limit().dispatchEvent(new MouseEvent("click", { bubbles: true, altKey: true }));
  expect(ipc).toHaveBeenCalledExactlyOnceWith("open_detail", { id: "c", compare: false });
});

test("a failed request leaves the graph intact and reports the error", async () => {
  ipc.mockRejectedValueOnce(new Error("test rejection"));
  find('.rg-open-doc[data-id="c"]').click();
  await vi.waitFor(() => expect(find("#rg-message").textContent).toContain("test rejection"));
  expect(document.querySelectorAll("[data-el]")).toHaveLength(4);
});
