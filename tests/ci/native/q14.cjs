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
    // This disposable profile starts with one existing folder. Exercise
    // actual creation through that folder's management menu.
    await p.evaluate(async () => {
      const { invoke } = window.__TAURI__.core;
      const { project } = await invoke("refresh_folder", { project: "", revision: 0, force: false });
      const folders = [{ id: "parent", parent: "", name: "발전", collapsed: false }];
      await invoke("save_personal", { project, change: { pins: { version: 1, folders, items: [] } } });
    });
    await selectFolder(app, fixture("준비-" + app.pid));
    await selectFolder(app, dir);
    await p.locator("[data-el=t].rg-active").waitFor();
    await p.locator("#rg-board").focus();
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
      const measure = () =>
        elements.flatMap((el) => {
          const { x, y, width, height } = el.getBoundingClientRect();
          return [x, y, width, height];
        });
      const initial = measure();
      let frame,
        maxShift = 0;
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
    const flags = p.locator("#favorite-list .flag.bad");
    row.listStars = await p
      .locator("#library .pin-star, #favorites-tab svg, #rg-inspect .pin-star")
      .count();
    assert.equal(row.listStars, 0);
    row.badges = await flags.evaluateAll((items) => items.map((el) => el.title));
    assert.deepEqual(row.badges, ["연결된 명제의 제약 위반", "제약 위반"]);
    assert.equal(await p.locator("[data-list=t] .flag.bad").getAttribute("title"), row.badges[0]);
    await shot(p, "violations");
    await p.keyboard.press("Control+z");
    row.undo = await ids();
    assert.deepEqual(row.undo, ["t"]);
    assert.equal(await p.locator("#favorite-new, #library-nav button:not([role=tab])").count(), 0);
    await p.locator("[data-manage=parent]").click();
    await p.locator("[data-graph-action=child]").click();
    await p.locator("#favorite-title").fill("설비");
    await p.locator("#favorite-title").press("Enter");
    const child = p.locator('[data-section="parent"] [data-section] [data-pin-folder]').filter({ hasText: "설비" });
    await child.waitFor();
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
    await r.page.evaluate(() => {
      const body = document.body;
      body.dataset.toggleKeys = "0";
      window.addEventListener(
        "keydown",
        (event) => {
          if (event.isTrusted && event.ctrlKey && event.code === "KeyD")
            body.dataset.toggleKeys = String(Number(body.dataset.toggleKeys) + 1);
        },
        true,
      );
    });
    const paragraph = r.page.locator(".markdown-host p [data-row]").first();
    try {
      await paragraph.click();
      await r.page.waitForFunction(() =>
        /^\d+행 \d+열/.test(document.querySelector("#position-state").textContent),
      );
      assert.ok(await star.isHidden());
      row.chosen = await r.page.locator("#position-state").textContent();
      assert.match(row.chosen, /^\d+행 \d+열/);
      await r.page.keyboard.press("Control+d");
      row.toggleKeys = Number(await r.page.locator("body").getAttribute("data-toggle-keys"));
      assert.equal(row.toggleKeys, 1);
      await p.locator('[data-pin-kind="position"]').waitFor();
      row.positionWarning = await p
        .locator('[data-pin-kind="position"] .flag.bad')
        .getAttribute("title");
      assert.equal(row.positionWarning, "제약 위반");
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
        toggleKeys: row.toggleKeys,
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
    row.folder = await child
      .textContent()
      .then((t) => t.includes("설비"));
    assert.ok(row.restored && row.folder);
    const again = await openReader(app, '[data-pin-kind="position"]');
    await again.page.locator("#position-star[aria-pressed=true]").waitFor();
    await again.page.waitForFunction(() => {
      const rect = document.querySelector(".favorite-caret").getBoundingClientRect();
      return (
        rect.height > 0 && rect.top >= document.querySelector(".reading").getBoundingClientRect().top && rect.bottom < document.querySelector("#pin-tools").getBoundingClientRect().top
      );
    });
    const marker = again.page.locator(".favorite-caret");
    await marker.waitFor({state:"visible",timeout:2500}).catch(async () => {
      const evidence = await marker.evaluate(el => ({
        hidden: el.hidden, visibility: getComputedStyle(el).visibility,
        active: document.activeElement?.className, owner: document.querySelector("#rg-workbench").className,
        focus: document.hasFocus(), rect: el.getBoundingClientRect().toJSON(),
      }));
      await shot(again.page, "restored-point");
      throw Error("Saved caret not visible: " + JSON.stringify(evidence));
    });
    row.caret = await marker.isVisible();
    assert.ok(row.caret);
    await shot(again.page, "cursor");
    await closeReader(app, again);
    const item = p.locator('[data-pin-id="t"]');
    const folder = child;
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
    const pair = ["t:node", "c:position"];
    async function verifyPins(expected) {
      await p.locator("#favorites-tab").click();
      const actual = await p.locator("[data-pin-id]").evaluateAll((items) =>
        items.map((el) => el.dataset.pinId + ":" + el.dataset.pinKind),
      );
      assert.deepEqual(actual, expected);
      await p.locator("#elements-tab").click();
    }
    async function measureLabel(selector, key) {
      await divider.press(key);
      const label = p.locator(selector);
      await label.scrollIntoViewIfNeeded();
      return label.evaluate((el) => {
        const style = getComputedStyle(el);
        const row = el.closest(".rg-lib-row");
        const flag = row.querySelector(".flag.bad .rg-i").getBoundingClientRect();
        const box = el.getBoundingClientRect();
        const library = document.querySelector("#library");
        const title = row.querySelector(".entry-title");
        const group = row.closest("section").querySelector("h3 .rg-folder span");
        const tab = library.querySelector('[aria-selected="true"] span');
        const start = (node) => node.getBoundingClientRect().left - library.getBoundingClientRect().left;
        return {
          pane: library.clientWidth,
          counters: library.querySelectorAll("#count, #favorite-count, .rg-qty").length,
          tabText: tab.textContent,
          tabFits: tab.scrollWidth <= tab.clientWidth,
          fonts: [title, group, tab].map((node) => getComputedStyle(node).fontSize),
          textStart: start(title),
          groupStart: start(group),
          flagInset: row.getBoundingClientRect().right - flag.right,
          height: row.getBoundingClientRect().height,
          oneLine: box.height <= parseFloat(style.lineHeight) + 1 && box.height > 0,
          ellipsis:
            style.whiteSpace === "nowrap" &&
            style.textOverflow === "ellipsis" &&
            style.overflowX === "hidden" &&
            el.scrollWidth > el.clientWidth,
          inside:
            box.width > 0 &&
            box.right <= flag.left &&
            flag.width > 0 &&
            flag.right <= row.getBoundingClientRect().right,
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
        await p.locator("[data-list=o]").click();
        // Both generators share the same claim. Select it explicitly, then
        // clear only the claim to exercise a single-node shortcut as well.
        const claim = p.locator("[data-rule=c]");
        await claim.click();
        assert.equal(await claim.getAttribute("aria-pressed"), "true");
        await p.keyboard.press("Control+d");
        await verifyPins([...pair, "o:node", "c:relation"]);
        await p.keyboard.press("Control+d");
        await verifyPins(pair);
        await claim.click({ modifiers: ["Control"] });
        assert.equal(await claim.getAttribute("aria-pressed"), "false");
        await p.keyboard.press("Control+d");
        await verifyPins([...pair, "o:node"]);
        await p.keyboard.press("Control+d");
        await verifyPins(pair);
        assert.equal(await p.locator("#library .pin-star, [data-star], [data-unpin]").count(), 0);
      }
      await shot(p, tab + "-narrow");
      const wide = await measureLabel(selector, "End");
      row[tab + "Label"] = { narrow, wide };
      assert.ok(narrow.pane < wide.pane && narrow.ellipsis && !wide.ellipsis);
      assert.ok(narrow.oneLine && wide.oneLine && narrow.inside && wide.inside);
      assert.equal(narrow.flagInset, 8);
      assert.equal(wide.flagInset, 8);
      assert.equal(narrow.height, wide.height);
      for (const size of [narrow, wide]) {
        assert.equal(size.counters, 0);
        assert.equal(size.tabText, tab === "elements" ? "요소" : "즐겨찾기");
        assert.equal(size.tabFits, true);
        assert.equal(size.textStart, size.groupStart);
      }
      assert.equal(narrow.textStart, wide.textStart);
      assert.deepEqual(narrow.fonts, wide.fonts);
    }
    assert.equal(row.favoritesLabel.narrow.textStart, row.elementsLabel.narrow.textStart);
    assert.deepEqual(row.favoritesLabel.narrow.fonts, row.elementsLabel.narrow.fonts);
    // Move a warned node across groups. The original category is optional
    // and follows the text space remaining after the warning and icon.
    await p.locator("[data-list=t]").press("Alt+ArrowDown");
    const category = p.locator("[data-list=t] .rg-kind");
    await category.waitFor({ state: "visible" });
    assert.equal(await category.textContent(), "설비");
    await divider.press("Home");
    await category.waitFor({ state: "hidden" });
    assert.equal(await category.count(), 1);
    await divider.press("End");
    await category.waitFor({ state: "visible" });
    assert.equal(await category.textContent(), "설비");
    row.listEllipsis = true;

    // A hidden divider must not leave a transparent hit area over the canvas.
    await divider.press("Home");
    await divider.press("ArrowRight");
    await p.locator("#favorites-tab").click();
    const readPanes = () => p.evaluate(() => {
      const rect = (selector) => document.querySelector(selector).getBoundingClientRect();
      const work = rect("#work");
      const scene = rect(".rg-scene");
      return {
        library: rect("#library").width,
        divider: rect("#library-divider").width,
        offset: scene.left - work.left,
        canvas: scene.width,
        tab: document.querySelector("#library-tabs [aria-selected=true]").id,
        inspector: rect("#rg-inspect").height,
        expanded: document.querySelector("#library-toggle").getAttribute("aria-expanded"),
      };
    });
    const before = await readPanes();
    await p.keyboard.press("Control+b");
    const hidden = await readPanes();
    const edge = await p.evaluate(() => {
      const area = document.querySelector("#work").getBoundingClientRect();
      return !!document.elementFromPoint(area.left + 2, area.top + 12)?.closest(".rg-scene");
    });
    await shot(p, "sidebar-closed");
    const toggle = p.locator("#library-toggle");
    await toggle.click();
    const reopened = await readPanes();
    await shot(p, "sidebar-open");
    assert.ok(before.library > 0 && before.divider > 0 && before.expanded === "true");
    assert.equal(before.tab, "favorites-tab");
    assert.equal(hidden.expanded, "false");
    assert.deepEqual([hidden.library, hidden.divider, hidden.offset], [0, 0, 0]);
    assert.equal(hidden.canvas, before.canvas + before.library);
    assert.equal(hidden.inspector, before.inspector);
    assert.equal(edge, true);
    assert.deepEqual(reopened, before);
    await toggle.click();
    assert.deepEqual(await readPanes(), hidden);
    await p.keyboard.press("Control+b");
    assert.deepEqual(await readPanes(), before);
    row.sidebar = { before, hidden, edge, reopened };
    assert.deepEqual(errors, []);
  },
  3,
);
