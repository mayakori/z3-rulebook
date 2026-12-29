"use strict";
const assert = require("node:assert/strict");
const path = require("node:path");
const { setTimeout: delay } = require("node:timers/promises");
const { startPair, scenario, check, meta, end, selectNode } = require("./checks.cjs");
const { openReader, closeReader, pages, readers } = require("./windows.cjs");
const { base, fixture, note, selectFolder, snapshot, alive, urlText, wait } = require("./native.cjs");
const { pathToFileURL } = require("node:url");
const ffi = require(path.join(base, "A/tests/frontend/node_modules/koffi"));
const kernel = ffi.load("kernel32.dll");
const open = kernel.func("void* __stdcall OpenProcess(uint32,int,uint32)");
const close = kernel.func("int __stdcall CloseHandle(void*)");
const counters = kernel.func("int __stdcall K32GetProcessMemoryInfo(void*, void*, uint32)");
const handles = kernel.func("int __stdcall GetProcessHandleCount(void*, _Out_ uint32*)");

const openPath = kernel.func("void* __stdcall CreateFileW(str16,uint32,uint32,void*,uint32,uint32,void*)");

function checkUnlocked(file) {
  // GENERIC_READ, no sharing, OPEN_EXISTING, FILE_FLAG_BACKUP_SEMANTICS.
  const h = openPath(file, 0x80000000, 0, null, 3, 0x02000000, null);
  assert.ok(
    h && BigInt.asIntN(64, ffi.address(h)) !== -1n,
    "exclusive read failed: " + path.basename(file),
  );
  assert.ok(close(h), "exclusive probe handle");
}

// Observe only new timers in this test's main WebView, after its own subscriptions start.
function observeTimers() {
  const pending = new Set();
  const schedule = window.setTimeout,
    repeat = window.setInterval;
  const cancel = window.clearTimeout,
    stop = window.clearInterval;
  window.setInterval = function (...args) {
    const id = repeat.apply(window, args);
    pending.add(id);
    return id;
  };
  window.setTimeout = function (fn, ...args) {
    if (typeof fn !== "function") return schedule.call(window, fn, ...args);
    const id = schedule.call(
      window,
      function (...values) {
        pending.delete(id);
        return fn.apply(window, values);
      },
      ...args,
    );
    pending.add(id);
    return id;
  };
  window.clearInterval = (id) => {
    pending.delete(id);
    return stop.call(window, id);
  };
  window.clearTimeout = (id) => {
    pending.delete(id);
    return cancel.call(window, id);
  };
  return () => pending.size;
}

const listenerCounts = require("./listeners.cjs");

function sample(handle) {
  // PROCESS_MEMORY_COUNTERS_EX on the 64-bit runner. Measure committed private
  // bytes of the same native host throughout, independently of its child count.
  const buf = Buffer.alloc(80);
  buf.writeUInt32LE(buf.length);
  assert.ok(counters(handle, buf, buf.length));
  const count = [0];
  assert.ok(handles(handle, count));
  return { bytes: Number(buf.readBigUInt64LE(72)), handles: count[0] };
}

scenario(
  "WIN.HEAP",
  async () => {
    await check("WIN.HEAP", 1, async (row) => {
      const [a, b] = await startPair("memory");
      meta.windows = [snapshot(a), snapshot(b)];
      const folder = fixture("메모리-" + meta.run);
      for (const app of [a, b]) {
        await selectFolder(app, folder);
        await selectNode(app);
      }
      const release = (row.release = {
        readersClosed: 0,
        targetsGone: 0,
        watchedFolders: 0,
        hostsExited: 0,
        locksReacquired: 0,
        pathsUnlocked: 0,
        probeHandlesClosed: 0,
      });
      for (const app of [a, b]) {
        const active = await app.page.evaluate(
          async () =>
            (
              await window.__TAURI__.core.invoke("refresh_folder", {
                project: "",
                revision: 0,
                force: false,
              })
            ).watching,
        );
        assert.equal(active, true, "folder watcher was not started");
        release.watchedFolders++;
      }
      const cdp = await a.page.context().newCDPSession(a.page);
      const baseline = await listenerCounts(cdp);
      const pending = await a.page.evaluateHandle(observeTimers);
      const targets = async () => JSON.parse(await urlText("http://127.0.0.1:" + a.cdp + "/json/list"));
      const owned = [a, b].map((s) => open(0x0410, 0, s.pid));
      try {
        assert.ok(owned.every(Boolean));
        row.metric = "Tauri host PrivateUsage (bytes)";
        row.warmup = 0;
        row.blocks = [];
        const cycle = async () => {
          const r = await openReader(a);
          const ids = (await targets()).filter((t) => t.url === a.url + "/article.html");
          assert.equal(ids.length, 1, "expected one reader context");
          const closeMs = await closeReader(a, r);
          release.readersClosed++;
          const deadline = Date.now() + 10000 - closeMs;
          await wait(
            "reader execution target",
            async () => !(await targets()).some((t) => t.id === ids[0].id),
            Math.max(1, deadline - Date.now()),
            25,
          );
          assert.ok(Date.now() <= deadline, "reader target still present at deadline");
          release.targetsGone++;
          // Give the host and the matched control the same quiet interval after teardown.
          await delay(250);
          assert.ok(alive(a.pid) && alive(b.pid));
          const retained = readers(a).length + pages(a).length + readers(b).length + pages(b).length;
          assert.equal(retained, 0, "reader resource still present");
          const [app, control] = owned.map(sample);
          return {
            app: app.bytes,
            control: control.bytes,
            appHandles: app.handles,
            controlHandles: control.handles,
            retained,
            openMs: r.elapsed,
            closeMs,
          };
        };
        for (let i = 0; i < 10; i++) {
          await cycle();
          row.warmup++;
        }
        for (let section = 0; section < 5; section++) {
          const block = [];
          for (let n = 0; n < 10; n++) block.push(await cycle());
          row.blocks.push(block);
          note(
            "heap block",
            section,
            block.map((s) => s.app),
            block.map((s) => s.control),
          );
        }
        await wait(
          "main timers released",
          async () => (await pending.evaluate((read) => read())) === 0,
          10000,
        );
        release.mainTimersRemaining = await pending.evaluate((read) => read());
        const after = await listenerCounts(cdp);
        release.mainListenersRemaining = Object.entries(after).reduce(
          (n, [key, count]) => n + Math.max(0, count - (baseline[key] || 0)),
          0,
        );
        assert.equal(release.mainTimersRemaining, 0);
        assert.equal(release.mainListenersRemaining, 0);
      } finally {
        for (const h of owned) if (h && close(h)) release.probeHandlesClosed++;
        await pending.dispose();
        await cdp.detach();
      }
      assert.equal(release.probeHandlesClosed, 2);
      const exited = [];
      for (const app of [a, b]) {
        exited.push(await end(app));
        assert.ok(!alive(app.pid), "host still running");
        release.hostsExited++;
      }
      release.childrenRemaining = exited.reduce((n, e) => n + e.remaining, 0);
      const { lockWorktree } = await import(pathToFileURL(path.join(base, "A/src-tauri/dev.mjs")).href);
      for (const s of [a, b]) {
        const lock = await lockWorktree(path.join(s.root, ".harness/dev"));
        await new Promise((resolve, reject) => lock.close((err) => (err ? reject(err) : resolve())));
        release.locksReacquired++;
      }
      for (const file of [folder, path.join(folder, "명제/출력 상한.md")]) {
        checkUnlocked(file);
        release.pathsUnlocked++;
      }
    });
  },
  1,
);
