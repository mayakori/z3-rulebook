"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { single, example, openReader, closeReader } = require("./windows.cjs");
const openSettings = require("./settings.cjs");

async function capture(view, name) {
  const session = await view.context().newCDPSession(view);
  try {
    const image = await session.send("Page.captureScreenshot", {format:"png"});
    fs.writeFileSync(path.join(global.runFolder, name + ".png"), Buffer.from(image.data, "base64"));
  } finally {
    await session.detach();
  }
}

async function documentAppearance(settings, reader) {
  const sheet = settings.locator("#settings-sheet");
  const choose = sheet.locator("#document-theme");
  const colorOf = selector => reader.locator(selector).first().evaluate(el => getComputedStyle(el).color);
  const heading = ".markdown-host h2";
  const claim = "#statement .original";
  const initial = await colorOf(heading);
  const ink = await colorOf(claim);
  const active = selector => reader.locator(".reading" + selector).waitFor({timeout:8000});
  await sheet.locator("#reader-theme-open").click();
  await sheet.locator("#palette-settings button[data-palette=teal]").click();
  await active('[data-reader-theme=rulegraph][data-palette=teal]');
  assert.notEqual(await colorOf(heading), initial);
  await capture(settings, "document-settings");
  await choose.selectOption("blue-topaz");
  await active('[data-reader-theme="blue-topaz"]');
  assert.equal(await colorOf(claim), ink);
  await capture(reader, "document-topaz");
  // Input is local to the fixture. A deliberately broad CSS selector must
  // have no effect on the claim, which lives outside of the reading surface.
  await sheet.locator("#theme-file").setInputFiles({
    name:"theme.css", mimeType:"text/css",
    buffer:Buffer.from("body.theme-dark h2, .original { color: rgb(219, 168, 130) !important; }")
  });
  await active('[data-reader-theme^="file-"]');
  assert.equal(await colorOf(heading), "rgb(219, 168, 130)");
  assert.equal(await colorOf(claim), ink);
  await sheet.locator("#restore-document-theme").click();
  await active("[data-reader-theme=rulegraph][data-palette=indigo]");
  // The appearance reset also returns the app theme to the system setting.
  await sheet.locator("#reader-theme-back").click();
  await sheet.locator('[data-theme=system][aria-pressed=true]').waitFor();
  await sheet.locator('[data-theme=dark]').click();
  await active(".theme-dark");
  assert.equal(await colorOf(heading), initial);
  await sheet.locator("#size").fill("20");
  const size = selector => reader.waitForFunction(selector => {
    const el = document.querySelector(selector);
    return el && getComputedStyle(el).fontSize === "20px";
  }, selector, {timeout:6000});
  await size(".markdown-host p");
  await reader.locator("#body-edit").click();
  await size(".reading .cm-content");
  await sheet.locator("#size-reset").click();
  await reader.waitForFunction(()=>getComputedStyle(document.querySelector(".cm-content")).fontSize !== "20px");
  await reader.locator("#body-edit").click();
  await reader.locator(".cm-content").waitFor({state:"detached"});
  await settings.waitForFunction(()=>document.querySelector("#appearance-status").textContent==="저장됨");
}

async function settingsBesideHelp(main) {
  return main.locator("#settings").evaluate(button => {
    const help = document.querySelector("#help").getBoundingClientRect();
    const gear = button.getBoundingClientRect();
    const footer = document.querySelector(".rg-window > footer").getBoundingClientRect();
    return help.left < 12 && gear.left >= help.right && gear.left - help.right < 12 &&
      Math.abs(gear.bottom - help.bottom) <= 1 && Math.abs(gear.bottom - footer.bottom) < 10 &&
      Math.abs(footer.bottom - innerHeight) <= 1 && gear.top >= footer.top &&
      gear.width === help.width && gear.height === help.height &&
      button.contains(document.elementFromPoint(gear.left + gear.width / 2, gear.top + gear.height / 2));
  });
}

async function wideMap(page, zoom) {
  const session = await page.context().newCDPSession(page);
  try {
    await session.send("Emulation.setDeviceMetricsOverride", {
      mobile:false, width:1600 * zoom / 100, height:960, deviceScaleFactor:1,
    });
    await page.waitForFunction(() => document.querySelector(".ks-map-box").clientWidth > 1150);
    const bounds = await page.locator("#shortcut-map").evaluate(map => {
      const box = map.parentElement.getBoundingClientRect(), r = map.getBoundingClientRect();
      return { width:r.width, offset:(r.left - box.left) - (box.right - r.right),
        overflow:map.scrollWidth - map.clientWidth };
    });
    assert.ok(Math.abs(bounds.offset) <= 1 && bounds.overflow <= 1, JSON.stringify(bounds));
    if (zoom === 200) await capture(page, "wide-map");
    return Math.round(bounds.width * zoom / 100);
  } finally {
    await session.send("Emulation.clearDeviceMetricsOverride");
    await session.detach();
  }
}

single("F13.SETTINGS", async (app, row) => {
  const main = app.page;
  await main.waitForFunction(() => localStorage.getItem("rulegraph.preview.appZoom.v1")==="200");
  await main.locator("#welcome").waitFor();
  row.corner = [await settingsBesideHelp(main)];
  await capture(main, "welcome");
  const start = await openSettings(app, main);
  await start.page.waitForFunction(() => document.documentElement.style.getPropertyValue("--app-zoom") === "2");
  row.opening = await start.page.evaluate(async () => {
    await document.fonts.ready;
    const body = document.querySelector(".appearance-scroll");
    return {width:innerWidth, height:innerHeight, dpr:devicePixelRatio, work:[screen.availWidth,screen.availHeight],
      overflow:body.scrollWidth - body.clientWidth, vertical:body.scrollHeight - body.clientHeight};
  });
  assert.ok(row.opening.overflow <= 1 && row.opening.width > row.opening.height);
  if (row.opening.work[0] >= 1950 && row.opening.work[1] >= 1375) {
    assert.ok(Math.abs(row.opening.width - 896) <= 1 && Math.abs(row.opening.height - 632) <= 1);
    assert.ok(row.opening.vertical <= 1, JSON.stringify(row.opening));
  }
  await capture(start.page, "opening");
  await Promise.all([start.page.waitForEvent("close"), start.page.locator(".titlebar [data-action=close]").click()]);
  await main.waitForFunction(() => document.activeElement.id === "settings");
  await example(app, "직전 설정");
  const previous = (await openSettings(app)).page;
  await previous.locator("#snap-plus").click();
  await previous.waitForFunction(() => document.querySelector("#appearance-status").textContent === "저장됨");
  await Promise.all([previous.waitForEvent("close"), previous.locator(".titlebar [data-action=close]").click()]);
  await example(app, "키 설정");
  row.corner.push(await settingsBesideHelp(main));
  assert.deepEqual(row.corner, [true, true]);
  await capture(main, "workspace");
  const reader = await openReader(app);
  const open = main.locator("#settings");
  assert.equal(await open.count(), 1, "settings button in the main window");
  // The same settings window must be reachable from a live editor too.
  await reader.page.keyboard.press("Control+e");
  const typingSurface = reader.page.locator(".cm-content");
  await typingSurface.focus();
  const openedWhileWriting = await openSettings(app, reader.page);
  await reader.page.keyboard.press("Control+e");
  await typingSurface.waitFor({state:"detached"});
  const fromReader = await openSettings(app, reader.page);
  assert.equal(openedWhileWriting.page, fromReader.page);
  let { page } = await openSettings(app);
  assert.equal(fromReader.page, page, "reader shortcut and main button reuse settings");
  let sheet = page.locator("#settings-sheet");
  const slot = (id) => sheet.locator('[data-command="' + id + '"]').locator("[data-bind], [data-add-key]").first();
  const state = () => sheet.evaluate((el) => ({
    overflow: el.scrollWidth - el.clientWidth,
    keys: el.querySelectorAll("[data-key]").length,
    tab: el.querySelector('[role=tab][aria-selected=true]')?.textContent.trim(),
  }));
  const shot = name => capture(page, name);
  await sheet.waitFor();
  await page.evaluate(() => document.fonts.ready.then(() => true));
  assert.equal((await state()).tab, "일반");
  row.defaultDistance = Number(await sheet.locator("#snap-distance").inputValue());
  assert.equal(row.defaultDistance, 12);
  await sheet.locator("#snapping").click();
  assert.equal(await sheet.locator("#snap").evaluate(el => el.inert), true);
  await sheet.getByRole("button",{name:"직전 폴더에서 설정 가져오기"}).click();
  await page.waitForFunction(() => document.querySelector("#copy-result").textContent.includes("가져왔습니다"));
  assert.equal(await sheet.locator("#snap-distance").inputValue(), "13");
  assert.equal(await sheet.locator("#snapping").isChecked(), true);
  await shot("general");
  await sheet.locator("#snap-distance").fill("18");
  await page.keyboard.press("Enter");
  await sheet.locator("#appearance-tab").click();
  await sheet.locator("[data-theme=dark]").click();
  await page.waitForFunction(() => document.querySelector("#appearance-status").textContent === "저장됨");
  row.themes = [];
  for (const view of [page,main,reader.page]) {
    await view.waitForFunction(() => document.documentElement.style.colorScheme === "dark");
    row.themes.push(await view.evaluate(() => document.documentElement.style.colorScheme));
  }
  await documentAppearance(page, reader.page);
  row.zoomKeys = [];
  for (const [origin, key, value] of [
    [main, "Control+-", 190], [reader.page, "Control+-", 180],
    [page, "Control+=", 190], [main, "Control+=", 200],
  ]) {
    await origin.keyboard.press(key);
    for (const view of [page,main,reader.page]) {
      await view.waitForFunction(n => Number(document.documentElement.style.getPropertyValue("--app-zoom")) === n/100, value);
    }
    await page.waitForFunction(n => document.querySelector("#zoom").value === String(n), value);
    row.zoomKeys.push(Number(await sheet.locator("#zoom").inputValue()));
  }
  assert.deepEqual(row.zoomKeys, [190,180,190,200]);
  await shot("appearance");
  await sheet.locator("#zoom").fill("150");
  await page.waitForTimeout(520);
  assert.equal(await main.evaluate(() => localStorage.getItem("rulegraph.preview.appZoom.v1")), "200");
  await sheet.locator("#zoom").blur();
  await main.waitForFunction(() => localStorage.getItem("rulegraph.preview.appZoom.v1") === "150");
  await page.waitForFunction(() =>
    Number(document.documentElement.style.getPropertyValue("--app-zoom")) === 1.5);
  await sheet.locator("#zoom").fill("200");
  await sheet.locator("#zoom").blur();
  await main.waitForFunction(() => localStorage.getItem("rulegraph.preview.appZoom.v1") === "200");
  await page.waitForFunction(() => document.documentElement.style.getPropertyValue("--app-zoom") === "2");
  await sheet.locator("#shortcut-tab").click();
  assert.equal(await slot("settings.open").innerText(), "Ctrl + ,");
  row.desktop = await state();
  assert.equal(row.desktop.tab, "단축키");
  assert.ok(row.desktop.keys > 50 && row.desktop.overflow <= 1);
  await shot("shortcuts");
  row.mapWidths = [await wideMap(page, 200)];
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
  // The emulated viewport is expressed before WebView2 app zoom.
  const scale = await page.evaluate(() => Number(localStorage.getItem("rulegraph.preview.appZoom.v1") || 100) / 100);
  assert.equal(scale, 2);
  async function narrowView(scale, name) {
    const cdp = await page.context().newCDPSession(page);
    try {
      await cdp.send("Emulation.setDeviceMetricsOverride", {
        mobile: false, width: 480 * scale, height: 610 * scale, deviceScaleFactor: 1,
      });
      await page.waitForFunction(() => innerWidth === 480 && innerHeight === 610);
      const view = await state();
      assert.ok(view.overflow <= 1 && view.keys > 50 && view.tab === "단축키");
      await shot(name);
      return view;
    } finally {
      await cdp.send("Emulation.clearDeviceMetricsOverride");
      await cdp.detach();
    }
  }
  row.narrow = await narrowView(scale, "narrow");
  await main.keyboard.press("Control+0");
  // Acknowledging set_app_zoom precedes WebView2's resize and native hit-map update.
  // Measure the rendered viewport only after the new device scale reaches both.
  // The polling predicate must return a boolean, not an always-truthy promise.
  await page.waitForFunction(initial =>
    document.documentElement.style.getPropertyValue("--app-zoom") === "1" &&
    Math.abs(devicePixelRatio - initial / 2) < 0.01 &&
    document.querySelector(".titlebar").dataset.hitScale === String(devicePixelRatio),
    row.opening.dpr);
  row.resetView = await page.evaluate(async () => {
    const zoom = await import(new URL("app-zoom.js", location.href).href);
    return {width:innerWidth, height:innerHeight, dpr:devicePixelRatio, percent:zoom.currentZoom()};
  });
  assert.equal(row.resetView.percent, 100);
  assert.ok(Math.abs(row.resetView.dpr - row.opening.dpr / 2) < 0.01);
  assert.ok(Math.abs(row.resetView.width - 2 * row.opening.width) <= 2, JSON.stringify(row.resetView));
  assert.ok(Math.abs(row.resetView.height - 2 * row.opening.height) <= 2, JSON.stringify(row.resetView));
  row.mapWidths.push(await wideMap(page, 100));
  assert.deepEqual(row.mapWidths, [1080, 1080]);
  row.narrow100 = await narrowView(1, "narrow100");
  await Promise.all([page.waitForEvent("close"), page.locator(".titlebar [data-action=close]").click()]);
  await main.waitForFunction(() => document.activeElement.id === "settings");
  row.focus = await main.evaluate(() => document.activeElement.id);
  assert.equal(row.focus, "settings");
  // Each caller gets the focus receipt for the window it opened.
  await closeReader(app,reader,true);
  await main.waitForFunction(()=>document.activeElement?.dataset.open==="c");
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
  const zoomRow = sheet.locator('[data-command="graph.zoomIn"]');
  await zoomRow.locator("[data-add-key]").click();
  await page.keyboard.press("g");
  const label = zoomRow.locator("[data-bind]").last();
  assert.equal(await label.innerText(), "G");
  assert.ok(await label.evaluate(el => el === document.activeElement));
  await page.keyboard.press("Tab");
  assert.ok(await zoomRow.locator("[data-clear-key]").last().evaluate(el =>
    el === document.activeElement && getComputedStyle(el.parentElement).outlineStyle === "none"));
  await page.keyboard.press("Shift+Tab");
  row.keyFocus = await label.evaluate(el => {
    const range = document.createRange();
    range.selectNodeContents(el);
    const text = range.getBoundingClientRect(), box = el.getBoundingClientRect();
    return {
      centered: Math.abs(text.left + text.right - box.left - box.right) < 1,
      chip: getComputedStyle(el.closest(".ks-chip")).outlineStyle,
      label: getComputedStyle(el).outlineStyle,
      focused: el.matches(":focus-visible"),
    };
  });
  assert.deepEqual(row.keyFocus, {centered:true, chip:"solid", label:"none", focused:true});
  await shot("shortcut-focus");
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
