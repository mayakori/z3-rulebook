"use strict";
const assert = require("node:assert/strict");
const {
  post, getPid, openThread, watchPicker, fmt, wait, children, checkedDialog,
} = require("./native.cjs");

async function finishPicker(s, confirm = false, trigger = "#choose") {
  const action = confirm ? "confirm current" : "cancel";
  await s.page.locator(trigger).click();
  const dlg = await wait(action + " dialog", () => checkedDialog(s));
  const button = await wait(action + " button", () =>
    children(s.pid, dlg.h, true).find(
      (w) => w.cls === "Button" && w.visible && w.enabled && w.id === (confirm ? 1 : 2),
    ),
  );
  global.checkDesktop(action + " folder", dlg.h, s.pid, { hwnd: fmt(dlg.h) });
  global.checkDesktop(action + " button", button.h, s.pid);
  const owner = [0];
  const thread = openThread(0x00100000, 0, getPid(dlg.h, owner));
  assert.ok(thread && owner[0] === s.pid);
  const start = Date.now(),
    released = watchPicker(thread, start);
  assert.ok(post(button.h, 0xf5, 0, 0));
  await wait(action + " dismissed", () => !checkedDialog(s));
  await s.page.locator("#choose:enabled").waitFor();
  const elapsed = Date.now() - start;
  const releaseMs = await released;
  assert.ok(elapsed <= 3000 && releaseMs !== null && releaseMs <= 10000);
  return { elapsed, releaseMs };
}

module.exports = { finishPicker };
