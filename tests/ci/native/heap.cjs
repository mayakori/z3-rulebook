"use strict";
const assert = require("node:assert/strict");
const path = require("node:path");
const { setTimeout: delay } = require("node:timers/promises");
const { startPair, scenario, check, meta, pairDone, selectNode } = require("./checks.cjs");
const { openReader, closeReader, pages, readers } = require("./windows.cjs");
const { base, fixture, note, selectFolder, snapshot, alive } = require("./native.cjs");
const ffi = require(path.join(base, "A/tests/frontend/node_modules/koffi"));
const kernel = ffi.load("kernel32.dll");
const open = kernel.func("void* __stdcall OpenProcess(uint32,int,uint32)");
const close = kernel.func("int __stdcall CloseHandle(void*)");
const counters = kernel.func("int __stdcall K32GetProcessMemoryInfo(void*, void*, uint32)");
const handles = kernel.func("int __stdcall GetProcessHandleCount(void*, _Out_ uint32*)");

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
      const owned = [a, b].map((s) => open(0x0410, 0, s.pid));
      try {
        assert.ok(owned.every(Boolean));
        row.metric = "Tauri host PrivateUsage (bytes)";
        row.warmup = 0;
        row.blocks = [];
        const cycle = async () => {
          const r = await openReader(a);
          const closeMs = await closeReader(a, r);
          // Control B runs the same folder watcher and WebView, without the reader.
          await delay(100);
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
        for (let round = 0; round < 2; round++) {
          const blocks = round === 0 ? row.blocks : (row.additional = []);
          for (let section = 0; section < 5; section++) {
            const block = [];
            for (let n = 0; n < 10; n++) block.push(await cycle());
            blocks.push(block);
            note(
              "heap block",
              round,
              section,
              block.map((s) => s.app),
              block.map((s) => s.control),
            );
          }
          const median = (key) =>
            blocks.map((block) => {
              const values = block.map((item) => item[key]).sort((a, b) => a - b);
              return (values[4] + values[5]) / 2;
            });
          const app = median("app"),
            control = median("control");
          const delta = app.map((v, i) => v - control[i]);
          const increasing = (m) => m[0] < m[2] && m[2] < m[4];
          const stable = (m) => new Set(m.slice(2)).size === 1;
          if ((increasing(app) && increasing(delta)) || (stable(app) && stable(delta))) break;
        }
      } finally {
        for (const h of owned) if (h) close(h);
      }
      await pairDone(a, b);
    });
  },
  1,
);
