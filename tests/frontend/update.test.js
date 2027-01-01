import { expect, test, vi } from "vitest";
import { mount } from "./fixture.js";
import { updates } from "../../src/updates.js";
mount("workspace.html", "main");

test("D13 install requires confirmation and renders remote text safely", async () => {
  const invoke = vi.fn(async cmd => {
    if(cmd === "update_check") return { version:"1.1.0", notes:"<b>안내</b>" };
    if(cmd === "update_prepare") throw Error("signature");
  });
  const section = document.querySelector("#updates");
  const prefs = new Map();
  const ui = updates(section, invoke, prefs);
  await ui.check();
  expect(section.textContent).toContain("<b>안내</b>");
  expect(section.querySelector("b")).toBeNull();
  expect(invoke).toHaveBeenCalledTimes(1);
  section.querySelector("[data-install]").click();
  await vi.waitFor(() => expect(section.textContent).toContain("signature"));
  expect(invoke.mock.calls[1][0]).toBe("update_prepare");
});

test("D13 automatic checks respect preference and cooldown", async () => {
  const invoke = vi.fn(async () => null);
  const prefs = new Map([["auto","off"]]);
  const ui = updates(document.querySelector("#updates"), invoke, prefs);
  await ui.auto();
  expect(invoke).not.toHaveBeenCalled();
  prefs.set("auto","on");
  await ui.auto();
  await ui.auto();
  expect(invoke).toHaveBeenCalledTimes(1);
});

test("D13 queued install can be cancelled before exit", async () => {
  const invoke = vi.fn(async cmd => cmd === "update_check" ?
    {version:"1.1.0",signature:"abc",notes:"변경"} : null);
  const section = document.querySelector("#updates");
  const ui = updates(section, invoke, new Map());
  await ui.check();
  section.querySelector("[data-install]").click();
  const cancel = section.querySelector("[data-cancel]");
  await vi.waitFor(() => expect(cancel.hidden).toBe(false));
  expect(invoke).toHaveBeenCalledWith("update_prepare", {beta:false,version:"1.1.0",signature:"abc"});
  cancel.click();
  await vi.waitFor(() => expect(cancel.hidden).toBe(true));
  expect(invoke).toHaveBeenCalledWith("update_cancel");
});
