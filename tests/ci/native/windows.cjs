"use strict";
// Helpers only for the native CI entry point after its desktop/owner check.
const assert = require("node:assert/strict");
const { reset, tree, meta, check, scenario, end } = require("./checks.cjs");
const { boot, children, wait, post, fmt, snapshot, selectFolder, fixture } = require("./native.cjs");

async function start(name) {
  reset("A");
  const app = await boot("A", "win-" + name.toLowerCase());
  assert.ok(app.startMs <= 30000, "startup exceeded 30 seconds");
  tree(app);
  return app;
}

function single(name, fn, repeats = 1) {
  const id = "WIN." + name;
  scenario(
    id,
    async () => {
      for (let i = 1; i <= repeats; i++) {
        await check(id, i, async (row) => {
          const app = await start(name + i);
          row.window = snapshot(app);
          const hooks = await fn(app, row, i);
          // DETAIL intentionally leaves the second reader open until WM_CLOSE.
          row.exit = await end(app, false, undefined, hooks?.beforeClose);
          row.remaining = row.exit.remaining;
          assert.equal(children(app.pid).length, 0);
          hooks?.afterClose?.();
        });
      }
    },
    repeats,
  );
}

const readerHandles = require("./reader-handles.cjs");
const readers = (s) => readerHandles(children(s.pid), s.handle, fmt);
const pages = (s) =>
  s.browser
    .contexts()
    .flatMap((ctx) => ctx.pages())
    .filter((p) => p.url() === s.url + "/article.html");

async function openReader(s, selector = "#rg-inspect-body [data-open=c]", {
  name = "출력 상한", id = "c", modifiers = [], firstTabId = id,
} = {}) {
  const previous = new Set(readers(s).map((w) => fmt(w.h)));
  const prior = new Set(pages(s));
  const time = Date.now();
  await s.page.locator(selector).click({modifiers});
  const [win, page] = await Promise.all([
    wait(
      "new detail HWND",
      () =>
        readers(s).find(
          (w) =>
            w.visible &&
            w.title.includes(s.tag) &&
            w.title.includes(name) &&
            !previous.has(fmt(w.h)),
        ),
      10000,
      20,
    ),
    wait("new detail WebView", () => pages(s).find((p) => !prior.has(p)), 10000, 20),
  ]);
  const hwnd = fmt(win.h);
  global.checkDesktop("reader", win.h, s.pid, { tag: s.tag, hwnd });
  const left = () => Math.max(1, 10000 - (Date.now() - time));
  if (firstTabId===null) {
    await page.locator("#reader-note-add").waitFor({ state:"visible",timeout:left() });
    assert.equal(await page.locator("#document-tabs [role=tab]").count(),0);
  } else {
    await page.locator('#reader-tab-0[data-id="' + firstTabId + '"]').waitFor({ state: "attached", timeout: left() });
    await page.locator(".reading .markdown-host").first().waitFor({ state: "visible", timeout: left() });
  }
  const data = await page.evaluate(async ({name, id, firstTabId}) => ({
    id: (await window.__TAURI__.core.invoke("read_article",{revision:0})).doc.id,
    label: window.__TAURI__.window.getCurrentWindow().label,
    ready:
      document.querySelector("#document-title").textContent.includes(name) &&
      (document.querySelector(".reading .markdown-host").dataset.documentId ?? null) === firstTabId &&
      (document.querySelector('#document-tabs [aria-selected=true]')?.dataset.id ?? null) === firstTabId &&
      !!document.querySelector(id === "c" ? '.original [data-doc-link=t]:enabled' :
        '.facts .claim-link [data-doc-link=c]:enabled'),
  }), {name, id, firstTabId});
  await wait(
    "ready reader HWND and title",
    () => {
      const current = readers(s);
      return (
        current.length === previous.size + 1 &&
        current.some(
          (w) => fmt(w.h) === hwnd && w.visible && w.title.includes(s.tag) && w.title.includes(name),
        )
      );
    },
    left(),
    20,
  );
  const elapsed = Date.now() - time;
  assert.equal(data.id, id);
  assert.match(data.label, /^reader-[a-f\d-]+$/);
  assert.ok(data.ready && elapsed <= 10000, "reader not ready in 10s");
  return { win, page, hwnd, elapsed, ...data };
}

async function closeReader(s, r, caption = false) {
  assert.ok(readers(s).some((w) => fmt(w.h) === r.hwnd));
  global.checkDesktop("reader-close", r.win.h, s.pid, { hwnd: r.hwnd });
  const start = Date.now();
  if (caption) await r.page.locator('.titlebar [data-action="close"]').click();
  else assert.ok(post(r.win.h, 0x10, 0, 0), "WM_CLOSE for reader");
  await wait(
    "reader teardown",
    () => !readers(s).some((w) => fmt(w.h) === r.hwnd) && r.page.isClosed(),
    10000,
    20,
  );
  const elapsed = Date.now() - start;
  assert.ok(elapsed <= 10000, "reader teardown exceeded 10s");
  return elapsed;
}

async function example(s, name) {
  const dir = fixture(name + "-" + meta.run + "-" + s.pid);
  await selectFolder(s, dir);
  await s.page.locator("[data-list=t]").click();
  await s.page.locator("[data-el=t].rg-active").waitFor();
  return dir;
}

module.exports = { single, example, openReader, closeReader, readers, pages };
