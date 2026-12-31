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
  selectNode,
  replaceFile,
} = require("./checks.cjs");
const { state, snapshot, selectFolder, wait, fixture, note, hash } = require("./native.cjs");
const fs = require("node:fs"),
  path = require("node:path"),
  assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
async function changeZoom(s, value) {
  const before = await state(s);
  const start = Date.now();
  await s.page.keyboard.press("Control+=");
  await wait("native zoom " + value, async () => {
    const snap = await state(s);
    return (
      snap.saved === String(value) &&
      snap.zoom > before.zoom &&
      fs.readFileSync(path.join(s.root, ".harness/dev/appdata/config/app-zoom"), "utf8") === String(value)
    );
  });
  return { before: before.zoom, after: (await state(s)).zoom, percent: value, ms: Date.now() - start };
}
async function confirmData(a, b, node, marker, summary) {
  const now = Date.now();
  const values = await Promise.all(
    [a, b].map(async (s) => {
      await s.page.waitForFunction(
        ({ marker, summary }) =>
          document.querySelector("#rg-inspect").textContent.includes(marker) &&
          document.querySelector("#summary").textContent === summary,
        { marker, summary },
        { polling: 55, timeout: 3000 },
      );
      return { side: s.side, ms: Date.now() - now, summary: (await state(s)).summary, marker };
    }),
  );
  assert.ok(values.every((v) => v.ms <= 3000));
  return values;
}
scenario("SHARED", async () => {
  const [a, b] = await startPair("share");
  meta.windows = [snapshot(a), snapshot(b)];
  const dir = fixture("공통-" + run),
    other = fixture("전환-" + run, "Z3 발전 효율");
  const root = path.join(dir, "요소", "증기터빈.md"),
    report = path.join(dir, ".gamerules", "verification.json");
  const original = fs.readFileSync(root, "utf8"),
    data = fs.readFileSync(report);
  const prior = await openPair(a, b, dir);
  meta.peer = prior;
  for (let i = 1; i <= 3; i++)
    await check("SHARED", i, async (row) => {
      if (i !== 1) {
        await selectFolder(a, dir);
        await selectNode(a);
      }
      row.input = { folder: path.basename(dir), initial: await state(a) };
      assert.equal(row.input.initial.active, "t");
      assert.equal((await state(b)).active, "t");
      const marker = "D02SHARED" + i;
      replaceFile(root, original.replace("증기를 공급받아", marker + " 증기를 공급받아"));
      row.markdown = await confirmData(a, b, root, marker, "Z3 · 제약 위반 1건");
      replaceFile(report, JSON.stringify({ v: 2, state: "pending", runId: randomUUID() }));
      row.pending = await confirmData(a, b, root, marker, "결과 갱신 대기");
      replaceFile(report, data);
      row.restored = await confirmData(a, b, root, marker, "Z3 · 제약 위반 1건");
      row.zoom = await changeZoom(a, 100 + 10 * i);
      // F03. Move the selected turbine and hide the oil generator in A only.
      const p = a.page;
      const rect = await p.locator("[data-el=t]").boundingBox();
      await p.mouse.move(rect.x + rect.width / 2, rect.y + rect.height / 2);
      await p.mouse.down();
      await p.mouse.move(rect.x + rect.width / 2 + 21, rect.y + rect.height / 2 + 13);
      await p.mouse.up();
      await p.locator("[data-list=o]").click();
      await p.locator("[data-el=o] button").click({ button:"right" });
      await p.locator('[data-graph-action="hide"]').click();
      await selectNode(a);
      await p.locator("[data-camera=in]").click();
      row.beforeSwitch = await state(a);
      assert.ok(!row.beforeSwitch.nodes.some(([id]) => id === "o"));
      assert.notDeepEqual(row.beforeSwitch.nodes.find(([id]) => id === "t"), row.input.initial.nodes.find(([id]) => id === "t"));
      await selectFolder(a, other);
      row.changed = await state(a);
      assert.equal(row.changed.folder, path.basename(other));
      assert.ok(row.changed.summary.includes("모순"));
      assert.deepEqual(row.changed.nodes, []);
      await selectFolder(a, dir);
      row.reopened = await state(a);
      assert.deepEqual(row.reopened.nodes, row.beforeSwitch.nodes);
      assert.equal(row.reopened.active, "t");
      assert.equal(row.reopened.camera, row.beforeSwitch.camera);
      assert.ok(!fs.existsSync(path.join(dir, ".gamerules/personal")));
      assert.ok(!fs.existsSync(path.join(dir, ".gitignore")));
      await selectFolder(a, other);
      row.peerAfter = await assertPeer(b, prior);
      assert.equal(fs.existsSync(path.join(b.root, ".harness/dev/appdata/config/app-zoom")), false);
      row.sourceHash = hash(root);
      row.reportHash = hash(report);
      note(
        "sync",
        row.markdown.map((x) => x.ms),
        row.pending.map((x) => x.ms),
        row.restored.map((x) => x.ms),
        row.zoom,
      );
    });
  await pairDone(a, b);
});
