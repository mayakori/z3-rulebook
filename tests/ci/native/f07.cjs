"use strict";
const assert = require("node:assert/strict");
const path = require("node:path");
const { single, example } = require("./windows.cjs");

// All pointer and key events go to the runner's verified WebView only.
single("F07.MULTI", async (app, row, attempt) => {
  await example(app, "다중선택");
  const p = app.page;
  const active = () => p.locator(".rg-active").evaluateAll((els) => els.map(e => e.dataset.el).sort());
  const centre = async (selector) => {
    const box = await p.locator(selector).boundingBox();
    assert.ok(box);
    return [Math.round(box.x + box.width / 2), Math.round(box.y + box.height / 2)];
  };
  const t = "[data-el=t]", o = "[data-el=o]";
  await p.locator(o).click({ modifiers: ["Shift"] });
  row.selected = await active();
  assert.deepEqual(row.selected, ["o","t"]);
  assert.match(await p.locator(".rg-identity h2").textContent(), /석유 발전기 - 선택 2개/);

  const from = await centre(t);
  const before = await centre(o);
  await p.mouse.move(...from);
  await p.mouse.down();
  await p.mouse.move(from[0] + 12, from[1] + 8);
  await p.mouse.up();
  row.deltas = [];
  for (const [selector, origin] of [[o,before],[t,from]]) {
    const after = await centre(selector);
    row.deltas.push(after.map((n, i) => n - origin[i]));
    assert.ok(Math.abs(after[0]-origin[0]-12) <= 1 && Math.abs(after[1]-origin[1]-8) <= 1);
  }
  row.moved = await active();
  assert.deepEqual(row.moved, row.selected);
  await p.locator(o).click({ modifiers: ["Control"] });
  assert.deepEqual(await active(), ["t"]);
  const mark = await centre("[data-mark=c]");
  await p.keyboard.down("Shift");
  await p.mouse.move(...mark);
  await p.mouse.down();
  await p.keyboard.up("Shift");
  const target = await centre(o);
  await p.mouse.move(target[0]+5, target[1]+5);
  await p.locator(".rg-marquee").waitFor({state:"attached"});
  if (attempt === 1) await p.screenshot({ path: path.join(global.runFolder, "marquee.png") });
  await p.mouse.up();
  row.mixed = await active();
  row.claim = await p.locator("[data-mark=c]").getAttribute("aria-pressed");
  assert.deepEqual(row.mixed, ["o","t"]);
  assert.equal(row.claim, "true");
  await p.locator(t).click({button:"right"});
  await p.locator("[data-graph-action=related]").waitFor();
  if (attempt === 1) await p.screenshot({ path: path.join(global.runFolder, "menu.png") });
  await p.keyboard.press("Escape");
  await p.locator("[data-graph-action=related]").waitFor({state:"hidden"});
  await p.locator("#rg-board").focus();
  await p.keyboard.press("Delete");
  row.hidden = await p.locator(t + "," + o).count();
  assert.equal(row.hidden, 0);
  await p.keyboard.press("Control+z");
  row.restored = await active();
  assert.deepEqual(row.restored, ["o","t"]);
}, 3);
