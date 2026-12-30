"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { single, example, openReader, closeReader } = require("./windows.cjs");
const { selectFolder, fixture } = require("./native.cjs");

single(
  "Q14.PINS",
  async (app, row, attempt) => {
    async function shot(page, file) {
      if (attempt !== 1) return;
      const cdp = await page.context().newCDPSession(page);
      try {
        const { data } = await cdp.send("Page.captureScreenshot", { format: "png" });
        fs.writeFileSync(path.join(global.runFolder, file + ".png"), Buffer.from(data, "base64"));
      } finally {
        await cdp.detach();
      }
    }
    const dir = await example(app, "즐겨찾기");
    const p = app.page;
    row.appZoom = await p.evaluate(async () =>
      (await import(new URL("app-zoom.js", location.href).href)).currentZoom(),
    );
    assert.equal(row.appZoom, 200);
    const ids = () => p.locator("[data-pin-id]").evaluateAll((a) => a.map((x) => x.dataset.pinId));
    await p.keyboard.press("Control+d");
    await p.locator("[data-rule=c]").click();
    await p.keyboard.press("Control+d");
    await p.locator("#favorites-tab").click();
    row.mixed = await ids();
    assert.deepEqual(row.mixed, ["t", "c"]);
    await p.keyboard.press("Control+z");
    row.undo = await ids();
    assert.deepEqual(row.undo, ["t"]);
    await p.locator("#favorite-new").click();
    await p.locator("#favorite-title").fill("설비");
    await p.locator("#favorite-title").press("Enter");
    await p.locator("[data-pin-folder]").first().waitFor();
    const r = await openReader(app);
    const paragraph = r.page.locator(".markdown p").first();
    await paragraph.click();
    await r.page.locator("#position-star").click();
    await p.locator('[data-pin-kind="position"]').waitFor();
    row.position = true;
    await closeReader(app, r);
    await selectFolder(app, fixture("다른폴더-" + app.pid));
    await selectFolder(app, dir);
    await p.locator("#favorites-tab").click();
    row.restored = (await ids()).join() === "t,c";
    row.folder = await p
      .locator("[data-pin-folder]")
      .first()
      .textContent()
      .then((t) => t.includes("설비"));
    assert.ok(row.restored && row.folder);
    const again = await openReader(app, '[data-pin-kind="position"]');
    await again.page.locator("#position-star[aria-pressed=true]").waitFor();
    row.caret = await again.page.locator(".favorite-caret").isVisible();
    assert.ok(row.caret);
    await shot(again.page, "cursor");
    await closeReader(app, again);
    const item = p.locator('[data-pin-id="t"]');
    const folder = p.locator("[data-pin-folder]").first();
    await item.dragTo(folder);
    await p.locator('[data-section]:not([data-section=""]) [data-pin-id="t"]').waitFor();
    row.moved = await ids();
    assert.deepEqual(row.moved, ["t", "c"]);
    await shot(p, "favorites");
    await item.dragTo(p.locator("#rg-board"));
    row.placed = await p.locator("[data-el=t]").count();
    assert.equal(row.placed, 1);
    assert.deepEqual(await ids(), ["t", "c"]);
  },
  3,
);
