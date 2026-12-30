"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
async function capture(page, name) {
  const cdp = await page.context().newCDPSession(page);
  try {
    const { data } = await cdp.send("Page.captureScreenshot", { format: "png" });
    fs.writeFileSync(path.join(global.runFolder, name + ".png"), Buffer.from(data, "base64"));
  } finally {
    await cdp.detach();
  }
}
const { single, example, openReader, closeReader } = require("./windows.cjs");
const { selectFolder, fixture } = require("./native.cjs");

single("Q15.NAV", async (app, row) => {
  const dir = await example(app, "방문");
  const p = app.page;
  row.appZoom = await p.evaluate(async () =>
    (await import(new URL("app-zoom.js", location.href).href)).currentZoom(),
  );
  assert.equal(row.appZoom, 200);
  const ids = () => p.locator("[data-visit-id]").evaluateAll((els) => els.map((e) => e.dataset.visitId));
  const errors = [];
  p.on("pageerror", (e) => errors.push(e.name));
  await p.locator("[data-el=t] button").dblclick();
  await p.locator("[data-sheet-index='1']").waitFor();
  await p.locator("#visit-back").click();
  await p.locator("[data-sheet-index='1']").waitFor({ state: "detached" });
  await p.keyboard.press("Alt+ArrowRight");
  await p.locator("[data-sheet-index='1']").waitFor();
  row.sheets = true;
  const reader = await openReader(app);
  const r = reader.page;
  r.on("pageerror", (e) => errors.push(e.name));
  await capture(r, "reader");
  const paper = r.locator(".reading");
  const restored = y => r.waitForFunction(expected => {
    const pane = document.querySelector(".reading");
    const img = pane.querySelector(".markdown-host img");
    return img?.naturalWidth > 0 && pane.scrollTop === expected;
  }, y);
  await restored(0);
  const first = await paper.evaluate(el => {
    el.scrollTop = 44;
    return el.scrollTop;
  });
  assert.equal(first, 44);
  assert.equal((await r.locator(".titlebar").boundingBox()).y, 0);
  await r.locator('[data-doc-link="t"]').first().click();
  await r.locator(".facts .source").filter({ hasText: /· t$/ }).waitFor();
  await r.waitForFunction(() => document.title.startsWith(
    document.querySelector(".titlebar #document-title").textContent.trim() + " — "));
  await r.keyboard.press("Alt+ArrowLeft");
  await r.locator(".facts .source").filter({ hasText: /· c$/ }).waitFor();
  await restored(first);
  row.link = await r.locator("#article-forward").isEnabled();
  row.reading = await paper.evaluate(el => el.scrollTop);
  assert.ok((await r.title()).startsWith((await r.locator(".titlebar #document-title").textContent()).trim() + " — "));
  assert.equal(row.reading, first);
  assert.equal((await r.locator(".titlebar").boundingBox()).y, 0);
  const end = await paper.evaluate(el => {
    el.scrollTop = el.scrollHeight;
    return el.scrollTop;
  });
  assert.ok(end >= first);
  await r.locator("#article-forward").click();
  await r.locator(".facts .source").filter({ hasText: /· t$/ }).waitFor();
  await r.locator("#article-back").click();
  await r.locator(".facts .source").filter({ hasText: /· c$/ }).waitFor();
  await restored(end);
  assert.equal(await paper.evaluate(el => el.scrollTop), end);
  await p.locator("#sheet-new").click();
  await p.locator("[data-work-tab='1'][aria-selected=true]").waitFor();
  assert.equal(await r.locator("#article-return").count(), 0);
  await closeReader(app, reader, true);
  await p.locator("[data-work-tab='0'][aria-selected=true]").waitFor();
  row.returned = await p.locator("[data-sheet-index='1']").isVisible();
  await p.locator("#recent-tab").click();
  await p.locator('[data-visit-id="t"]').waitFor();
  await p.locator("#recent-tab").hover();
  await p.waitForFunction(() => !!document.querySelector("[data-visit-id=t] small")?.clientWidth);
  row.inline = await p.locator("#recent-rows").evaluate(async (rows) => {
    const measure = async (width) => {
      rows.style.width = width + "px";
      await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
      return Array.from(rows.querySelectorAll("[data-visit-id]"), (b) => {
        const label = b.querySelector(".entry-name"),
          time = b.querySelector("small");
        return (
          !!time.clientWidth &&
          label.scrollWidth <= label.clientWidth &&
          Math.abs(b.offsetHeight - 32) <= 1
        );
      });
    };
    const full = await measure(128);
    const small = await measure(101);
    const again = await measure(128);
    rows.style.removeProperty("width");
    return [full, small, again];
  });
  assert.deepEqual(row.inline, [
    [true, true],
    [false, false],
    [true, true],
  ]);
  assert.equal(await p.locator("#recent-panel > h2, #recent-count, #recent-more, #favorite-new").count(), 0);
  const gap = await p.evaluate(() => {
    const bottom = document.getElementById("library-nav").getBoundingClientRect().bottom;
    return document.querySelector(".visit-row").getBoundingClientRect().top - bottom;
  });
  assert.ok(Math.abs(gap) <= 1, "unexpected space above first visit: " + gap);
  row.firstRowGap = gap;
  await capture(p, "recent");
  row.visits = await ids();
  assert.deepEqual(row.visits, ["t", "c"]);
  await p.locator("#recent-tab").click({ button: "right" });
  await p.locator("#recent-pause").click();
  await selectFolder(app, fixture("빈목록-" + app.pid));
  await selectFolder(app, dir);
  await p.locator("#recent-tab").click();
  await p.locator("#recent-resume").waitFor();
  row.restored = await ids();
  assert.deepEqual(row.restored, row.visits);
  const parent = await openReader(app, '[data-visit-id="c"]');
  parent.page.on("pageerror", e=>errors.push(e.name));
  await parent.page.locator('[data-doc-link="t"]').first().click();
  await parent.page.locator(".facts .source").filter({hasText: /· t$/}).waitFor();
  const child = await openReader({...app,page:parent.page}, '.claim-link [data-doc-link="c"]',
    { modifiers: ["Control"] });
  await parent.page.locator("#article-back").focus();
  await closeReader(app, child, true);
  await parent.page.waitForFunction(()=>document.activeElement?.dataset.docLink==="c");
  row.childReturned = await parent.page.locator("#article-back").isEnabled();
  await closeReader(app, parent);
  assert.deepEqual(await ids(), row.visits);
  await p.locator('[data-visit-id="c"]').hover();
  row.shared = await p.locator('[data-visit-id="c"]').evaluate((button) => {
    const stamp = button.querySelector("small"),
      remove = button.nextElementSibling;
    return (
      getComputedStyle(stamp).visibility === "hidden" &&
      getComputedStyle(remove).opacity === "1" &&
      Math.abs(stamp.getBoundingClientRect().right - remove.getBoundingClientRect().right) < 1
    );
  });
  await p.locator('[data-visit-remove="c"]').click();
  row.after = await ids();
  assert.deepEqual(row.after, ["t"]);
  const confirm = async () => {
    await p.locator("#recent-tab").click({ button: "right" });
    await p.locator("#recent-erase").click();
    await p.locator("#recent-confirm[open]").waitFor();
    await p.waitForFunction(() => document.activeElement?.id === "recent-cancel");
  };
  await confirm();
  const toggle = p.locator(".titlebar [data-action=toggle]");
  const before = await toggle.getAttribute("aria-label");
  await toggle.click();
  await p.locator('.titlebar [data-action=toggle][aria-label="' + (before === "최대화" ? "복원" : "최대화") + '"]').waitFor();
  await toggle.click();
  await p.locator('.titlebar [data-action=toggle][aria-label="' + before + '"]').waitFor();
  assert.ok(await p.locator("#recent-confirm[open]").isVisible());
  await p.keyboard.press("Escape");
  await p.waitForFunction(() => document.activeElement?.id === "recent-tab");
  assert.deepEqual(await ids(), row.after);
  await confirm();
  await p.locator("#recent-cancel").click();
  assert.deepEqual(await ids(), row.after);
  await confirm();
  await p.locator("#recent-clear").click();
  assert.deepEqual(await ids(), []);
  assert.deepEqual(errors, []);
});
