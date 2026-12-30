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
      if (attempt !== 1 && !file.endsWith("-failure")) return;
      if (file.endsWith("-failure")) file += "-" + attempt;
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
    const errors = [];
    const listen = (page) =>
      page.on("pageerror", (err) => errors.push(err.name + ": " + err.message.slice(0, 120)));
    listen(p);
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
    listen(r.page);
    // Observe the actual click and any intervening zoom or rejected request.
    // Only fixture state and event types are retained, never document text.
    await r.page.evaluate(() => {
      const events = window.pinEvents = [];
      for (const type of ["pointerdown", "pointerup", "click"])
        document.addEventListener(type, ev => {
          events.push([type, ev.target.closest("button")?.id || ev.target.tagName,
            innerWidth, document.querySelector("#position-star").disabled]);
        }, true);
      const status = document.querySelector("#position-state");
      new MutationObserver(() => {
        if (status.textContent.includes("다시 시도")) events.push(["retry"]);
      }).observe(status, { childList: true });
    });
    const paragraph = r.page.locator(".markdown p").first();
    await paragraph.click();
    try {
      await r.page.locator("#position-star").click();
      await p.locator('[data-pin-kind="position"]').waitFor();
    } catch (error) {
      row.diagnostic = {
        errors,
        ids: await ids(),
        reader: await r.page.locator("#position-state").textContent(),
        events: await r.page.evaluate(() => window.pinEvents),
        pressed: await r.page.locator("#position-star").getAttribute("aria-pressed"),
        main: await p.locator("#favorite-status").textContent(),
      };
      await shot(r.page, "cursor-failure");
      await shot(p, "pins-failure");
      throw error;
    }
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
    await again.page.waitForFunction(() => {
      const rect = document.querySelector(".favorite-caret").getBoundingClientRect();
      return (
        rect.top >= 0 && rect.bottom < document.querySelector("#pin-tools").getBoundingClientRect().top
      );
    });
    row.caret = await again.page.locator(".favorite-caret").isVisible();
    assert.ok(row.caret);
    await shot(again.page, "cursor");
    await closeReader(app, again);
    const item = p.locator('[data-pin-id="t"]');
    const folder = p.locator("[data-pin-folder]").first();
    await shot(p, "before-drag");
    await item.dragTo(folder);
    await p.locator('[data-section]:not([data-section=""]) [data-pin-id="t"]').waitFor();
    row.moved = await ids();
    assert.deepEqual(row.moved, ["t", "c"]);
    await shot(p, "favorites");
    row.rowsFit = await p.locator(".favorite-row").evaluateAll((rows) =>
      rows.length === 2 && rows.every((row) => {
        const bounds = row.getBoundingClientRect();
        const name = row.querySelector(".entry-name").getBoundingClientRect();
        return name.top >= bounds.top - 1 && name.bottom <= bounds.bottom + 1;
      }),
    );
    assert.equal(row.rowsFit, true);
    await item.dragTo(p.locator("#rg-board"));
    row.placed = await p.locator("[data-el=t]").count();
    assert.equal(row.placed, 1);
    assert.deepEqual(await ids(), ["t", "c"]);
    assert.deepEqual(errors, []);
  },
  3,
);
