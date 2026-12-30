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
    // Sample every frame, including the short interval before the writer returns.
    const watch = await p.evaluateHandle(async () => {
      await document.fonts.ready;
      const elements = ["footer", "#help", "#library", "#rg-board", "#rg-inspect"].map((s) =>
        document.querySelector(s),
      );
      const measure = () => elements.flatMap((el) => {
        const { x, y, width, height } = el.getBoundingClientRect();
        return [x, y, width, height];
      });
      const initial = measure();
      let frame, maxShift = 0;
      function sample() {
        measure().forEach((value, i) => {
          maxShift = Math.max(maxShift, Math.abs(value - initial[i]));
        });
        frame = requestAnimationFrame(sample);
      }
      sample();
      return () => {
        cancelAnimationFrame(frame);
        const [bar, help] = elements.map((el) => el.getBoundingClientRect());
        // The grid ends at the inside edge of the window's border.
        const shell = elements[0].closest(".rg-window");
        const border = parseFloat(getComputedStyle(shell).borderBottomWidth);
        return {
          height: bar.height,
          border,
          bottomGap: shell.getBoundingClientRect().bottom - border - bar.bottom,
          viewportGap: innerHeight - border - bar.bottom,
          helpInside: help.top >= bar.top && help.bottom <= bar.bottom,
          maxShift,
        };
      };
    });
    await p.keyboard.press("Control+d");
    assert.equal(await p.locator("footer #favorite-status").textContent(), "즐겨찾기 추가 1개");
    assert.ok(await p.locator("footer #favorite-status").isVisible());
    await shot(p, "footer");
    await p.waitForFunction(() => !document.querySelector("#favorite-status").textContent);
    row.footer = await watch.evaluate((finish) => finish());
    await watch.dispose();
    assert.equal(row.footer.height, 36);
    assert.equal(row.footer.bottomGap, 0);
    assert.equal(row.footer.viewportGap, 0);
    assert.equal(row.footer.helpInside, true);
    assert.equal(row.footer.maxShift, 0);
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
    row.readerZoom = await r.page.evaluate(async () => {
      const zoom = await import(new URL("app-zoom.js", location.href).href);
      await Promise.all([zoom.waitForZoom(), document.fonts.ready]);
      await new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok)));
      return zoom.currentZoom();
    });
    assert.equal(row.readerZoom, 200);
    const star = r.page.locator("#position-star");
    await star.evaluate((button) => {
      button.dataset.clicks = "0";
      button.addEventListener("click", (event) => {
        if (event.isTrusted) button.dataset.clicks = String(Number(button.dataset.clicks) + 1);
      });
    });
    const paragraph = r.page.locator(".markdown p").first();
    try {
      await paragraph.click();
      await r.page.locator("#position-star:enabled").waitFor();
      row.chosen = await r.page.locator("#position-state").textContent();
      assert.match(row.chosen, /^\d+행 \d+열/);
      await star.click();
      row.clicks = Number(await star.getAttribute("data-clicks"));
      assert.equal(row.clicks, 1);
      await p.locator('[data-pin-kind="position"]').waitFor();
      await r.page.locator("#position-star[aria-pressed=true]").waitFor();
      assert.ok(
        (await p.locator('[data-pin-kind="position"]').textContent()).includes(
          row.chosen.split(" · ")[0],
        ),
      );
    } catch (error) {
      row.diagnostic = {
        errors,
        ids: await ids(),
        reader: await r.page.locator("#position-state").textContent(),
        pressed: await star.getAttribute("aria-pressed"),
        enabled: await star.isEnabled(),
        clicks: await star.getAttribute("data-clicks"),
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
    row.rowsFit = await p.locator(".favorite-row").evaluateAll(
      (rows) =>
        rows.length === 2 &&
        rows.every((row) => {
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

    const divider = p.locator("#library-divider");
    async function measureLabel(selector, key) {
      await divider.press(key);
      const label = p.locator(selector);
      await label.scrollIntoViewIfNeeded();
      return label.evaluate((el) => {
        const style = getComputedStyle(el);
        const row = el.closest(".rg-lib-row");
        const star = row.querySelector(".pin-star").getBoundingClientRect();
        const box = el.getBoundingClientRect();
        return {
          pane: document.querySelector("#library").clientWidth,
          height: row.getBoundingClientRect().height,
          oneLine: box.height <= parseFloat(style.lineHeight) + 1 && box.height > 0,
          ellipsis: style.whiteSpace === "nowrap" && style.textOverflow === "ellipsis" &&
            style.overflowX === "hidden" && el.scrollWidth > el.clientWidth,
          inside: box.width > 0 && box.right <= star.left && star.width > 0,
        };
      });
    }
    for (const [tab, selector] of [
      ["favorites", '[data-pin-kind="position"] small'],
      ["elements", '[data-list="o"] .entry-title'],
    ]) {
      if (tab === "elements") await p.locator("#elements-tab").click();
      const narrow = await measureLabel(selector, "Home");
      if (tab === "elements") {
        await p.locator("[data-list=o]").hover();
        const star = p.locator("[data-star=o]");
        await star.click();
        assert.equal(await star.getAttribute("aria-pressed"), "true");
        assert.equal(await p.locator("#favorite-count").textContent(), "3");
        await star.click();
        assert.equal(await star.getAttribute("aria-pressed"), "false");
        assert.equal(await p.locator("#favorite-count").textContent(), "2");
      }
      await shot(p, tab + "-narrow");
      const wide = await measureLabel(selector, "End");
      row[tab + "Label"] = { narrow, wide };
      assert.ok(narrow.pane < wide.pane && narrow.ellipsis && !wide.ellipsis);
      assert.ok(narrow.oneLine && wide.oneLine && narrow.inside && wide.inside);
      assert.equal(narrow.height, wide.height);
    }
    row.listEllipsis = true;
    assert.deepEqual(errors, []);
  },
  3,
);
