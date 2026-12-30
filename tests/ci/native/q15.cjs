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
  await r.locator('[data-doc-link="t"]').first().click();
  await r.locator(".facts .source").filter({ hasText: /· t$/ }).waitFor();
  await r.keyboard.press("Alt+ArrowLeft");
  await r.locator(".facts .source").filter({ hasText: /· c$/ }).waitFor();
  row.link = await r.locator("#article-forward").isEnabled();
  await closeReader(app, reader);
  await p.locator("#recent-tab").click();
  await p.locator('[data-visit-id="t"]').waitFor();
  await p.locator("#recent-tab").hover();
  await p.waitForFunction(() => !!document.querySelector("[data-visit-id=t] small")?.clientWidth);
  await capture(p, "recent");
  row.visits = await ids();
  assert.deepEqual(row.visits, ["t", "c"]);
  await p.locator("#recent-more").click();
  await p.locator("#recent-pause").click();
  await selectFolder(app, fixture("빈목록-" + app.pid));
  await selectFolder(app, dir);
  await p.locator("#recent-tab").click();
  await p.locator("#recent-resume").waitFor();
  row.restored = await ids();
  assert.deepEqual(row.restored, row.visits);
  await p.locator('[data-visit-id="c"]').hover();
  await p.locator('[data-visit-remove="c"]').click();
  row.after = await ids();
  assert.deepEqual(row.after, ["t"]);
  assert.deepEqual(errors, []);
});
