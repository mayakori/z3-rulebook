import { expect, test, vi } from "vitest";
import { mountPage, find } from "./page-fixture.js";

const ipc = mountPage("workspace.html", "main");
const stale = vi.fn();
let previous;

async function exercisePage(name) {
  const workspace = await import("../../src/workspace.js");
  expect(workspace).not.toBe(previous);
  previous = workspace;
  expect(find("#choose").disabled).toBe(false);
  expect(localStorage.getItem("case")).toBeNull();
  expect(sessionStorage.getItem("case")).toBeNull();
  window.dispatchEvent(new Event("old-window"));
  document.dispatchEvent(new Event("old-document"));
  expect(stale).not.toHaveBeenCalled();
  expect(ipc).not.toHaveBeenCalledWith("prior-case");

  find("#choose").disabled = true;
  localStorage.setItem("case", name);
  sessionStorage.setItem("case", name);
  window.addEventListener("old-window", stale);
  document.addEventListener("old-document", stale, true);
  ipc("prior-case");
}

test("fresh workspace after another case first", () => exercisePage("first"));
test("fresh workspace after another case second", () => exercisePage("second"));
