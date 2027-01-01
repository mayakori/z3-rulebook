"use strict";
const assert = require("node:assert/strict");
const { single, example, openReader, closeReader, readers, pages } = require("./windows.cjs");
const { fmt } = require("./native.cjs");

single(
  "DETAIL",
  async (app, row) => {
    await example(app, "상세");
    const first = await openReader(app);
    const second = await openReader(app);
    row.handles = [first.hwnd, second.hwnd];
    row.labels = [first.label, second.label];
    row.ids = [first.id, second.id];
    row.openMs = [first.elapsed, second.elapsed];
    assert.notEqual(first.label, second.label);
    assert.notEqual(first.hwnd, second.hwnd);
    row.closedMs = await closeReader(app, first);
    row.peerAlive =
      readers(app).length === 1 &&
      pages(app).length === 1 &&
      readers(app).some((w) => fmt(w.h) === second.hwnd) &&
      !second.page.isClosed();
    assert.ok(row.peerAlive);
    assert.equal(await second.page.locator("#reader-tab-0").getAttribute("data-id"), "c");
    assert.equal(await second.page.locator(".markdown-host").getAttribute("data-document-id"), "c");
    assert.equal(await second.page.locator(".facts .source").count(), 0);
    assert.match(await second.page.locator("#article-state").innerText(), /출력 상한\.md$/);
  },
  3,
);
