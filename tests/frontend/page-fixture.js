import { beforeEach, vi } from "vitest";
import { mount } from "./fixture.js";

// The custom-element registry belongs to the jsdom window, not to a page.
// Cache the real registration module across module resets.
vi.mock("../../src/number-slider.js", importOriginal => importOriginal());

export { find } from "./fixture.js";

// Vitest isolates files. A window entry point also owns state for the lifetime
// of its module, DOM and global listeners, so give each case a fresh page.
export function mountPage(file, label) {
  const ipc = mount(file, label);
  const initial = document.documentElement.cloneNode(true);
  const tauri = window.__TAURI__;
  const resize = globalThis.ResizeObserver;

  beforeEach(() => {
    vi.resetModules();
    vi.stubGlobal("__TAURI__", tauri);
    vi.stubGlobal("ResizeObserver", resize);
    document.documentElement.replaceWith(initial.cloneNode(true));
    localStorage.clear();
    sessionStorage.clear();

    const listeners = [];
    const spies = [window, document].map(target => {
      const add = target.addEventListener.bind(target);
      return vi.spyOn(target, "addEventListener").mockImplementation((type, handler, options) => {
        const capture = typeof options === "boolean" ? options : !!options?.capture;
        listeners.push(() => target.removeEventListener(type, handler, capture));
        add(type, handler, options);
      });
    });
    return () => {
      try {
        window.dispatchEvent(new Event("pagehide"));
      } finally {
        for (const remove of listeners) remove();
        for (const spy of spies) spy.mockRestore();
      }
    };
  });
  return ipc;
}
