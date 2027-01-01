"use strict";
const assert = require("node:assert/strict");
const { single, example, openReader, closeReader } = require("./windows.cjs");
const { wait } = require("./native.cjs");

async function heldEnter(page) {
  // Supply just the personal keymap to this test WebView. Exercise the real
  // default button activation after the first press moves focus into the menu.
  const log = await page.evaluateHandle(async () => {
    const { shortcuts } = await import(new URL("common.js", location.href).href);
    shortcuts.applyKeybindings([{ command: "verification.toggle", key: "Enter", when: "!menuOpen" }]);
    let repeats = 0, clicks = 0;
    const key = (ev) => { if (ev.repeat) repeats++; };
    const click = (ev) => { if (ev.target.closest("#entries button")) clicks++; };
    window.addEventListener("keydown", key);
    document.addEventListener("click", click, true);
    return () => {
      window.removeEventListener("keydown", key);
      document.removeEventListener("click", click, true);
      shortcuts.applyKeybindings([]);
      return { repeats, clicks, focus: document.activeElement.dataset.open };
    };
  });
  try {
    await page.keyboard.down("Enter");
    await page.keyboard.down("Enter");
    await page.keyboard.up("Enter");
    return await log.evaluate((finish) => finish());
  } finally {
    await log.dispose();
  }
}

// Target only the verified WebViews on the runner's inactive desktop.
single("F05.KEYS", async (app, row) => {
  await example(app, "단축키");
  const page = app.page;
  const active = page.locator("[data-el=t].rg-active");
  const board = page.locator("#rg-board");
  await page.keyboard.press("Control+f");
  const filter = page.locator('#command-palette[data-mode="find"] #palette-query');
  await filter.fill("증기");
  await filter.press("Backspace");
  row.filter = await filter.inputValue();
  assert.equal(row.filter, "증");
  await filter.press("Escape");
  assert.equal(await active.count(), 1);
  await board.focus();
  row.composing = await board.evaluate((el) =>
    el.dispatchEvent(new KeyboardEvent("keydown", {
      key: "Delete", bubbles: true, cancelable: true, isComposing: true,
    })),
  );
  assert.equal(row.composing, true, "IME Delete must stay with the input method");
  await page.keyboard.press("Control+Delete");
  row.selected = await active.count();
  assert.equal(row.selected, 1);
  await page.locator("#help").click();
  await page.locator("#help-sheet[open]").waitFor();
  // Open the bundled guide, without writing to the shared Windows clipboard.
  await page.locator("#ai-guide summary").click();
  await page.locator("#ai-guide-copy:enabled").waitFor();
  const guide = await page.locator("#ai-guide-source").inputValue();
  const source = require("node:fs").readFileSync(
    require("node:path").resolve(__dirname, "../../../docs/ai-data-guide.md"), "utf8",
  );
  assert.ok(guide === source.replace(/\r\n/g, "\n"), "unexpected guide in Help");
  assert.ok(await page.locator("#help-sheet").evaluate(el => el.scrollWidth <= el.clientWidth + 1));
  await page.keyboard.press("Control+=");
  await page.keyboard.press("Escape");
  await page.locator("#help-sheet").waitFor({ state: "hidden" });
  await page.locator("#issues").press("ArrowDown");
  row.focus = await page.evaluate(() => document.activeElement.dataset.open);
  assert.equal(row.focus, "c");
  await page.keyboard.press("Escape");
  assert.ok(await page.locator("#issues").evaluate((el) => el === document.activeElement));
  row.held = await heldEnter(page);
  assert.deepEqual(row.held, { repeats: 1, clicks: 0, focus: "c" });
  await page.keyboard.press("Escape");

  const reader = await openReader(app);
  row.reader = reader.id;
  const zoom = (p) => p.evaluate(() => Number(localStorage.getItem("rulegraph.preview.appZoom.v1") || 100));
  row.modalZoom = await zoom(page);
  assert.equal(row.modalZoom, 100);
  await reader.page.keyboard.press("Control+=");
  await wait("reader zoom", async () => (await zoom(reader.page)) === 110);
  await reader.page.keyboard.press("Delete");
  row.readerZoom = await zoom(reader.page);
  assert.equal(await active.count(), 1);
  await closeReader(app, reader);

  await page.reload();
  await active.waitFor();
  await board.focus();
  await page.keyboard.press("Control+=");
  await wait("one step after reload", async () => (await zoom(page)) === 120);
  await page.keyboard.press("Delete");
  await active.waitFor({ state: "detached" });
  row.hidden = await page.locator("[data-el=t]").count();
  row.reloadZoom = await zoom(page);
  assert.equal(row.hidden, 0);
  assert.equal(row.reloadZoom, 120);
}, 3);
