"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { single, example } = require("./windows.cjs");

single("F13.SETTINGS", async (app, row) => {
  await example(app, "키 설정");
  const page = app.page;
  const sheet = page.locator("#settings-sheet");
  const open = page.locator("#settings");
  const slot = (id) => sheet.locator('[data-command="' + id + '"] [data-bind]');
  const state = () => sheet.evaluate((el) => ({
    overflow: el.scrollWidth - el.clientWidth,
    keys: el.querySelectorAll("[data-key]").length,
    tab: el.querySelector('[role=tab][aria-selected=true]')?.textContent.trim(),
  }));
  const shot = (name) => page.screenshot({ path: path.join(global.runFolder, name + ".png") });
  assert.equal(await open.count(), 1, "settings button in the main window");
  await open.click();
  await sheet.waitFor();
  await page.evaluate(() => document.fonts.ready.then(() => true));
  row.desktop = await state();
  assert.equal(row.desktop.tab, "단축키");
  assert.ok(row.desktop.keys > 50 && row.desktop.overflow <= 1);
  await shot("shortcuts");
  await sheet.locator("[data-mode=key]").click();
  await page.keyboard.press("Control+0");
  row.search = await sheet.locator("[data-command]:visible").evaluateAll((items) =>
    items.map((el) => el.dataset.command),
  );
  assert.deepEqual(row.search, ["app.zoomReset"]);
  await sheet.locator("[data-mode=name]").click();
  await slot("graph.zoomIn").click();
  await page.keyboard.press("Escape");
  assert.ok(await sheet.isVisible());
  await slot("graph.zoomIn").click();
  await page.keyboard.press("F8");
  await slot("app.zoomReset").click();
  await page.keyboard.press("F8");
  row.conflict = await sheet.locator("[data-conflict=true]").count();
  assert.equal(row.conflict, 2);
  await shot("conflict");
  await sheet.locator('[data-command="app.zoomReset"] [data-restore-key]').click();
  assert.equal(await sheet.locator("[data-conflict=true]").count(), 0);
  const saved = () => page.waitForFunction(
    () => document.querySelector("#shortcut-status").textContent === "저장됨",
    null, { timeout: 3000 },
  );
  await saved();
  const personal = path.join(app.root, ".harness/dev/appdata/personal");
  const files = fs.readdirSync(personal).map((dir) => path.join(personal, dir, "keybindings.json"))
    .filter((file) => fs.existsSync(file));
  assert.equal(files.length, 1);
  const bindings = () => JSON.parse(fs.readFileSync(files[0], "utf8"));
  assert.deepEqual(bindings(), [{ command: "graph.zoomIn", key: "F8", global: false }]);
  const cdp = await page.context().newCDPSession(page);
  try {
    await cdp.send("Emulation.setDeviceMetricsOverride", {
      mobile: false, width: 480, height: 610, deviceScaleFactor: 1,
    });
    await page.waitForFunction(() => innerWidth === 480);
    row.narrow = await state();
    assert.ok(row.narrow.overflow <= 1);
    await shot("narrow");
  } finally {
    await cdp.send("Emulation.clearDeviceMetricsOverride");
    await cdp.detach();
  }
  await sheet.locator("[data-close-settings]").click();
  await sheet.waitFor({ state: "hidden" });
  row.focus = await page.evaluate(() => document.activeElement.id);
  assert.equal(row.focus, "settings");
  await page.reload();
  await page.locator("#work:not([hidden])").waitFor();
  await page.locator("[data-camera=reset]").click();
  await page.keyboard.press("F8");
  row.zoom = await page.locator(".rg-ratio").innerText();
  assert.equal(row.zoom, "115%");
  await open.click();
  await sheet.locator("[data-reset-keys]").focus();
  await page.keyboard.down("Space");
  try {
    await page.waitForFunction(() =>
      !document.querySelector("#settings-sheet [data-customized=true]"), null, { timeout: 3000 });
  } finally {
    await page.keyboard.up("Space");
  }
  await saved();
  assert.deepEqual(bindings(), []);
  await page.keyboard.press("Escape");
  await sheet.waitFor({ state: "hidden" });
  await page.keyboard.press("F8");
  row.afterReset = await page.locator(".rg-ratio").innerText();
  assert.equal(row.afterReset, "115%");
});
