import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterAll, afterEach, beforeEach, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { clearMocks, mockIPC, mockWindows } from "@tauri-apps/api/mocks";

// Supply the same public API shape as Tauri's withGlobalTauri, in jsdom only.
export function mount(file, label) {
  const html = readFileSync(resolve(import.meta.dirname, "../../src", file), "utf8");
  const parsed = new DOMParser().parseFromString(html, "text/html");
  document.body.replaceChildren(...parsed.body.childNodes);
  vi.stubGlobal("__TAURI__", { core: { invoke }, window: { getCurrentWindow } });
  // jsdom does not perform layout. These tests exercise state and command routing.
  vi.stubGlobal("ResizeObserver", class {
    observe() {}
    disconnect() {}
  });
  const ipc = vi.fn();
  const install = () => {
    mockWindows(label);
    mockIPC(ipc);
  };
  install();
  beforeEach(() => {
    ipc.mockReset();
    install();
  });
  afterEach(clearMocks);
  afterAll(() => {
    vi.unstubAllGlobals();
    document.body.replaceChildren();
  });
  return ipc;
}

export const find = (selector) => document.querySelector(selector);
