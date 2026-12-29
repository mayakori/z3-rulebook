"use strict";
const {
  scenario,
  meta,
  run,
  check,
  startPair,
  end,
  openPair,
  assertPeer,
  tree,
  nonce,
  replaceFile,
} = require("./checks.cjs");
const {
  state,
  snapshot,
  selectFolder,
  boot,
  alive,
  fixture,
  note,
  hash,
  wait,
  base,
  stamp,
} = require("./native.cjs");
const fs = require("node:fs"),
  path = require("node:path"),
  assert = require("node:assert/strict");
const n = 128;
const { insertBarriers, interruptPersonal } = require("./f03.cjs");
const filename = (i) => "test-" + String(i).padStart(4, "0") + ".md";
const contents = (i) =>
  "---\n종류: 노드\n이름: 등록시험" + i + "\n분류: 등록\n---\n\n테스트 본문 " + i + "\n";
const uuid = /^ID: ([a-f0-9-]{36})\r?\n/m;
function validate(dir) {
  const dirs = fs
    .readdirSync(dir, { withFileTypes: true })
    .filter((x) => x.isDirectory() && x.name.startsWith(".rulegraph-id-") && x.name.endsWith(".bak"));
  const backups = new Map();
  for (const bak of dirs)
    for (const name of fs.readdirSync(path.join(dir, bak.name))) {
      const saved = fs.readFileSync(path.join(dir, bak.name, name), "utf8");
      assert.equal(saved, contents(parseInt(name.slice(5), 10)));
      backups.set(name, saved);
    }
  const ids = new Map();
  let original = 0,
    recoverable = 0;
  for (let i = 0; i < n; i++) {
    const name = filename(i),
      f = path.join(dir, name);
    if (!fs.existsSync(f)) {
      assert.equal(backups.get(name), contents(i), "missing original or its backup");
      recoverable++;
      continue;
    }
    const data = fs.readFileSync(f, "utf8");
    assert.equal(data.replace(uuid, ""), contents(i), "source bytes " + name);
    const id = data.match(uuid);
    if (id) ids.set(name, id[1]);
    else original++;
  }
  assert.equal(new Set(ids.values()).size, ids.size);
  return {
    ids,
    counts: {
      registered: ids.size,
      original,
      recoverable,
      backups: backups.size,
      backupDirs: dirs.length,
      checked: n,
      unaccounted: n - ids.size - original - recoverable,
    },
  };
}
// The disposable A checkout alone gets a synchronization point. Real file
// writes, fsync, job termination and recovery all use the production path.
// A timer alone can miss an entire batch on a fast disk.
scenario("KILL", async () => {
  const source = path.join(base, "A/src-tauri/src/storage.rs");
  const original = fs.readFileSync(source, "utf8");
  const transaction = path.join(base, "A/src-tauri/src/personal/transaction.rs");
  const saving = fs.readFileSync(transaction, "utf8");
  const sync = "pending.as_file().sync_all()?;";
  assert.equal(original.split(sync).length, 2);
  const barrier = `
    if let Some(control) = std::env::var_os("RULEGRAPH_CI_HOLD") {
        if matches!(relative.to_str(), Some("test-0004.md" | "test-0036.md" | "test-0068.md" | "test-0100.md")) {
            let marker = std::path::Path::new(&control).canonicalize()?;
            if marker.parent() != root.parent().and_then(std::path::Path::parent) {
                return Err(std::io::Error::other("Invalid interruption directory"));
            }
            std::fs::OpenOptions::new().write(true).create_new(true).open(marker.join(relative))?;
            std::thread::sleep(std::time::Duration::from_secs(20));
        }
    }`;
  try {
    fs.writeFileSync(source, original.replace(sync, sync + barrier));
    fs.writeFileSync(transaction, insertBarriers(saving));
    await testInterruptedWrites();
  } finally {
    await require("./native.cjs").cleanup();
    fs.writeFileSync(source, original);
    fs.writeFileSync(transaction, saving);
  }
});

async function testInterruptedWrites() {
  for (let i = 1; i <= 3; i++)
    await check("KILL", i, async (row) => {
      const [a, b] = await startPair("kill" + i);
      row.windows = [snapshot(a), snapshot(b)];
      const dir = fixture("같은폴더-" + run + "-" + i);
      const prior = await openPair(a, b, dir);
      row.peer = prior;
      const testRoot = path.join(base, "data", "등록시험-" + run + "-" + i);
      fs.mkdirSync(testRoot);
      for (let k = 0; k < n; k++)
        fs.writeFileSync(path.join(testRoot, filename(k)), contents(k), { flag: "wx" });
      const list = tree(a);
      assert.equal(a.proc.pid, a.procID);
      await selectFolder(a, testRoot, false, false);
      const requested = Date.now();
      const first = path.join(testRoot, filename(3)),
        last = path.join(testRoot, filename(n - 1));
      await wait(
        "ID registration in progress",
        () =>
          fs.readdirSync(a.barrier).length === 4 &&
          uuid.test(fs.readFileSync(first, "utf8")) &&
          !uuid.test(fs.readFileSync(last, "utf8")),
        15000,
        2,
      );
      row.registrationStartMs = Date.now() - requested;
      const pickerReleasedMs = await a.pickerRelease;
      assert.ok(pickerReleasedMs !== null && pickerReleasedMs <= 10000, "folder picker still running");
      row.interruption = {
        at: stamp(),
        pickerReleasedMs,
        phase: "after sync_all, before publication",
        syncedPending: fs
          .readdirSync(testRoot)
          .filter((name) => name.startsWith(".rulegraph-id-") && name.endsWith(".tmp")).length,
        fourthAssigned: true,
        lastAssigned: false,
      };
      assert.equal(row.interruption.syncedPending, 4);
      row.forced = await end(a, true, list);
      const afterKill = validate(testRoot);
      row.afterKill = afterKill.counts;
      row.leftoverFiles = fs
        .readdirSync(testRoot, { withFileTypes: true })
        .filter((x) => x.isFile() && !x.name.endsWith(".md"))
        .map((x) => ({
          type: x.name.startsWith(".tmp") ? "temporary" : "other",
          bytes: fs.statSync(path.join(testRoot, x.name)).size,
        }));
      assert.ok(afterKill.ids.size > 0 && afterKill.ids.size < n, "not interrupted during batch");
      row.peerSurvived = await assertPeer(b, prior);
      const marker = "후속변경" + i;
      const md = path.join(dir, "요소", "증기터빈.md");
      const start = Date.now();
      replaceFile(md, fs.readFileSync(md, "utf8").replace("증기를 공급받아", marker + " 증기를 공급받아"));
      await b.page.waitForFunction(
        (x) => document.querySelector("#rg-inspect").textContent.includes(x),
        marker,
        { timeout: 3000, polling: 55 },
      );
      row.peerUpdateMs = Date.now() - start;
      assert.ok(row.peerUpdateMs <= 3000);
      const c = await boot("A", "restart" + i);
      row.restarted = snapshot(c);
      tree(c);
      assert.ok(
        !fs.existsSync(path.join(a.root, ".harness/dev/run", a.generation)),
        "stale image after recovery",
      );
      assert.ok(c.startMs <= 30000);
      assert.notEqual(c.pid, a.pid);
      assert.notEqual((c.nonce = await nonce(c)), a.nonce);
      const restoreStart = Date.now();
      row.loadMs = await selectFolder(c, testRoot);
      row.exceeded3s = row.loadMs > 3000 || row.registrationStartMs > 3000;
      if (c.delayed) row.at3s = c.delayed;
      row.restoreWithDialogMs = Date.now() - restoreStart;
      row.leftoverAfterOpen = fs
        .readdirSync(testRoot, { withFileTypes: true })
        .filter((x) => x.isFile() && !x.name.endsWith(".md")).length;
      const retry = validate(testRoot);
      row.afterRestart = retry.counts;
      assert.equal(retry.ids.size + retry.counts.recoverable, n);
      for (const [name, id] of afterKill.ids) assert.equal(retry.ids.get(name), id);
      row.preservedIds = afterKill.ids.size;
      row.nodeCount = await c.page.locator("[data-list]").count();
      assert.equal(row.nodeCount, retry.ids.size);
      const firstId = afterKill.ids.values().next().value;
      await c.page.locator('[data-list="' + firstId + '"]').click();
      await c.page.locator('.rg-active[data-el="' + firstId + '"]').waitFor();
      const v = await state(c);
      row.restoredSelection = v.active === firstId;
      assert.ok(row.restoredSelection);
      row.recoveryWarning = v.warn;
      if (retry.counts.backupDirs > 0) assert.equal(v.warn, true);
      row.peerAfter = await assertPeer(b, prior);
      row.restartExit = await end(c);
      if (i <= 2) {
        row.personal = await interruptPersonal(dir, i === 1 ? "before" : "after");
        await assertPeer(b, prior);
      }
      row.siblingExit = await end(b);
      note("interrupt", i, row.forced.elapsed + "ms", row.afterKill, "reopened", row.afterRestart);
    });
  for (const item of meta.checks) {
    if (
      item.exceeded3s ||
      item.leftoverFiles.length ||
      item.leftoverAfterOpen ||
      item.afterRestart.backupDirs > item.afterRestart.backups
    ) {
      item.status = "FAIL";
      item.failure = item.exceeded3s ? "reload exceeded 3s" : "temporary registration artifacts remain";
    }
  }
}
