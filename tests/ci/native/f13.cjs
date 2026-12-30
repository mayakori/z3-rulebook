"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { single, example, openReader, closeReader } = require("./windows.cjs");
const openSettings = require("./settings.cjs");

single("F13.SETTINGS", async (app, row) => {
  await example(app, "키 설정");
  const main = app.page;
  const reader = await openReader(app);
  for (let i=0;i<10;i++) await main.keyboard.press("Control+=");
  await main.waitForFunction(() => localStorage.getItem("rulegraph.preview.appZoom.v1")==="200");
  const open = main.locator("#settings");
  assert.equal(await open.count(), 1, "settings button in the main window");
  let { page } = await openSettings(app);
  let sheet = page.locator("#settings-sheet");
  const slot = (id) => sheet.locator('[data-command="' + id + '"]').locator("[data-bind], [data-add-key]").first();
  const state = () => sheet.evaluate((el) => ({
    overflow: el.scrollWidth - el.clientWidth,
    keys: el.querySelectorAll("[data-key]").length,
    tab: el.querySelector('[role=tab][aria-selected=true]')?.textContent.trim(),
  }));
  const shot = async name => {
    // Capture the entire WebView surface, including the compensated titlebar at 200%.
    const session = await page.context().newCDPSession(page);
    try {
      const image = await session.send("Page.captureScreenshot", {format:"png"});
      fs.writeFileSync(path.join(global.runFolder, name + ".png"), Buffer.from(image.data, "base64"));
    } finally {
      await session.detach();
    }
  };
  await sheet.waitFor();
  await page.evaluate(() => document.fonts.ready.then(() => true));
  assert.equal((await state()).tab, "외형");
  row.defaultDistance = Number(await sheet.locator("#snap-distance").inputValue());
  assert.equal(row.defaultDistance, 12);
  await sheet.locator("#snap-distance").fill("18");
  await page.keyboard.press("Enter");
  await sheet.locator("[data-theme=dark]").click();
  await page.waitForFunction(() => document.querySelector("#appearance-status").textContent === "저장됨");
  row.themes = [];
  for (const view of [page,main,reader.page]) {
    await view.waitForFunction(() => document.documentElement.style.colorScheme === "dark");
    row.themes.push(await view.evaluate(() => document.documentElement.style.colorScheme));
  }
  await closeReader(app,reader);
  await shot("appearance");
  await sheet.locator("#zoom").fill("150");
  await page.waitForTimeout(520);
  assert.equal(await main.evaluate(() => localStorage.getItem("rulegraph.preview.appZoom.v1")), "200");
  await sheet.locator("#zoom").blur();
  await main.waitForFunction(() => localStorage.getItem("rulegraph.preview.appZoom.v1") === "150");
  await page.waitForFunction(() =>
    Math.abs(Number(document.documentElement.style.getPropertyValue("--caption-scale")) - 2/3) < 0.00001);
  await sheet.locator("#zoom").fill("200");
  await sheet.locator("#zoom").blur();
  await main.waitForFunction(() => localStorage.getItem("rulegraph.preview.appZoom.v1") === "200");
  await page.waitForFunction(() => document.documentElement.style.getPropertyValue("--caption-scale") === "0.5");
  await sheet.locator("#shortcut-tab").click();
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
  await sheet.locator("#appearance-tab").click();
  assert.equal(await sheet.locator('[data-capturing=true]').count(),0);
  await sheet.locator("#shortcut-tab").click();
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
  await main.keyboard.press("Control+0");
  await page.waitForFunction(()=>document.documentElement.style.getPropertyValue("--caption-scale")==="1");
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
  await Promise.all([page.waitForEvent("close"), page.locator(".titlebar [data-action=close]").click()]);
  await main.waitForFunction(() => document.activeElement.id === "settings");
  row.focus = await main.evaluate(() => document.activeElement.id);
  assert.equal(row.focus, "settings");
  await main.reload();
  await main.locator("#work:not([hidden])").waitFor();
  await main.locator("[data-camera=reset]").click();
  await main.keyboard.press("F8");
  row.zoom = await main.locator(".rg-ratio").innerText();
  assert.equal(row.zoom, "115%");
  ({ page } = await openSettings(app));
  sheet = page.locator("#settings-sheet");
  assert.equal((await state()).tab, "단축키");
  row.restoredDistance = Number(await sheet.locator("#snap-distance").inputValue());
  assert.equal(row.restoredDistance, 18);
  await sheet.locator('[data-command="graph.zoomIn"] [data-add-key]').click();
  await page.keyboard.press("F7");
  await saved();
  assert.deepEqual(bindings(), [{command:"graph.zoomIn", key:"F8", aliases:["F7"], global:false}]);
  row.extraKeys = bindings()[0].aliases;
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
  // Escape closes this WebView on keydown. Observe destruction and release
  // the key on the isolated main view that received focus.
  await Promise.all([page.waitForEvent("close"), page.keyboard.down("Escape")]);
  assert.ok(page.isClosed());
  await main.waitForFunction(() => document.activeElement.id === "settings");
  await main.keyboard.up("Escape");
  await main.keyboard.press("F8");
  row.afterReset = await main.locator(".rg-ratio").innerText();
  assert.equal(row.afterReset, "115%");
  ({page} = await openSettings(app));
  await page.locator('[data-command="graph.zoomIn"] [data-add-key]').click();
  let editTime;
  return {
    async beforeClose() {
      editTime = Date.now();
      await page.keyboard.press("F9");
    },
    afterClose() {
      row.exitEditMs = app.stopAt - editTime;
      assert.ok(row.exitEditMs >= 0 && row.exitEditMs < 300);
      assert.deepEqual(bindings(), [{command:"graph.zoomIn",key:"F9",global:false}]);
    },
  };
});
