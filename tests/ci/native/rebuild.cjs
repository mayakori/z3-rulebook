"use strict";
const {
  scenario,
  meta,
  run,
  check,
  startPair,
  pairDone,
  openPair,
  assertPeer,
  tree,
  nonce,
} = require("./checks.cjs");
const {
  state,
  snapshot,
  selectFolder,
  attach,
  alive,
  fixture,
  note,
  hash,
  wait,
  live,
} = require("./native.cjs");
const fs = require("node:fs"),
  path = require("node:path"),
  assert = require("node:assert/strict");
const { setTimeout: delay } = require("node:timers/promises");
const { finishPicker } = require("./picker.cjs");
scenario("REBUILD", async () => {
  const [a, b] = await startPair("rebuild");
  meta.windows = [snapshot(a), snapshot(b)];
  const dir = fixture("빌드-" + run);
  const bstate = await openPair(a, b, dir);
  meta.peer = bstate;
  const webFile = path.join(a.root, "src/workspace.js"),
    rsFile = path.join(a.root, "src-tauri/src/dev.rs");
  const originalJS = fs.readFileSync(webFile, "utf8"),
    originalRust = fs.readFileSync(rsFile, "utf8");
  const needle = "let task = &profile.title;";
  assert.equal(originalRust.split(needle).length, 2);
  try {
    for (let i = 1; i <= 3; i++)
      await check("REBUILD", i, async (row) => {
        if (i !== 1) {
          await selectFolder(a, dir);
          await a.page.locator("[data-list=t]").click();
        }
        const before = await state(a);
        row.before = { ...snapshot(a), load: before.load, binary: hash(a.exe) };
        const tag = "update" + i;
        let start = Date.now();
        fs.writeFileSync(
          webFile,
          originalJS + '\ndocument.documentElement.dataset.rgTest = "' + tag + '";\n',
        );
        await wait(
          "A HMR updated",
          () =>
            a.page.evaluate(
              ({ tag, old, folder }) => {
                return (
                  document.documentElement.dataset.rgTest === tag &&
                  performance.timeOrigin !== old &&
                  document.querySelector("#folder").textContent === folder &&
                  document.querySelector(".rg-active")?.dataset.el === "t"
                );
              },
              { tag, old: before.load, folder: before.folder },
            ),
          3000,
          40,
        );
        row.hotReloadMs = Date.now() - start;
        assert.ok(row.hotReloadMs <= 3000);
        row.afterHmr = await state(a);
        assert.equal(await a.page.title(), a.title);
        assert.deepEqual({ ...row.afterHmr, load: before.load }, before);
        assert.equal(hash(a.exe), row.before.binary);
        assert.ok(alive(a.pid));
        await assertPeer(b, bstate);
        assert.equal(await b.page.evaluate(() => document.documentElement.dataset.rgTest), undefined);
        const old = tree(a);
        const oldRuntime = old.filter(
          (x) => x.name === "rulegraph-preview.exe" || x.name === "msedgewebview2.exe",
        );
        const marker = "native" + i;
        start = Date.now();
        fs.writeFileSync(
          rsFile,
          originalRust.replace(needle, 'let task = &format!("{} ' + marker + '", profile.title);'),
        );
        await wait("previous native app ended", () => !alive(row.before.pid), 10000);
        row.oldAppExitMs = Date.now() - start;
        await wait(
          "old WebView2 tree ended",
          () => oldRuntime.every((p) => !alive(p.pid)),
          Math.max(100, 10000 - (Date.now() - start)),
        );
        row.oldTreeExitMs = Date.now() - start;
        assert.ok(row.oldTreeExitMs <= 10000);
        row.released = oldRuntime.map((p) => p.pid);
        await assertPeer(b, bstate);
        await Promise.race([
          attach(a, a.target, Math.max(500, 30000 - (Date.now() - start))),
          a.exit.then((code) => {
            throw new Error("launcher closed: " + code);
          }),
        ]);
        row.rustReloadMs = Date.now() - start;
        assert.ok(row.rustReloadMs <= 30000);
        row.afterRust = {
          ...snapshot(a),
          binary: hash(a.exe),
          title: a.title,
          load: (await state(a)).load,
        };
        delete row.afterRust.appStartedMs;
        assert.notEqual(row.afterRust.pid, row.before.pid);
        assert.notEqual(row.afterRust.generation, row.before.generation);
        assert.notEqual(row.afterRust.binary, row.before.binary);
        assert.equal(a.title, a.tag + " " + marker);
        assert.equal(await a.page.evaluate(() => window.__RULEGRAPH_DEV_TITLE__), a.title);
        assert.equal(
          await a.page.evaluate(() => window.__RULEGRAPH_DEV_SUFFIX__),
          " [" + a.title + " · " + new URL(a.url).port + "]",
        );
        assert.equal(await a.page.evaluate(() => document.documentElement.dataset.rgTest), tag);
        assert.equal(await nonce(a), a.nonce);
        assert.ok(tree(a).some((e) => e.pid === a.procID));
        // After a real process restart, accept the first picker without typing a path.
        assert.equal(await a.page.locator("#start").isVisible(), true);
        assert.equal((await state(a)).folder, "");
        row.firstPicker = await finishPicker(a, true, "#start");
        const reopened = await state(a);
        assert.equal(reopened.folder, path.basename(dir));
        assert.equal(reopened.active, "t");
        row.firstPickerRestored = true;
        await delay(200);
        row.peerAfter = await assertPeer(b, bstate);
        row.peerHash = hash(b.exe);
        row.peerWindow = snapshot(b);
        note(
          "rebuild",
          i,
          row.hotReloadMs,
          row.rustReloadMs,
          row.before.pid,
          "to",
          row.afterRust.pid,
          "peer",
          b.pid,
        );
      });
    await pairDone(a, b);
  } finally {
    if (live.size) {
      note("native diagnostics", a.buf.slice(-580));
      for (const s of [...live])
        await require("./native.cjs")
          .stop(s)
          .catch(() => {});
    }
    fs.writeFileSync(webFile, originalJS);
    fs.writeFileSync(rsFile, originalRust);
  }
});
