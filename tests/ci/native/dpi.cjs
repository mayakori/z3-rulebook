"use strict";
const assert = require("node:assert/strict");
const path = require("node:path");
const { single } = require("./windows.cjs");
const { base, fixture, selectFolder, wait, note } = require("./native.cjs");
const ffi = require(path.join(base, "A/tests/frontend/node_modules/koffi"));
const user = ffi.load("user32.dll");
const dpi = user.func("uint32 __stdcall GetDpiForWindow(void*)");
const rect = user.func("int __stdcall GetWindowRect(void*,void*)");
const client = user.func("int __stdcall GetClientRect(void*,void*)");
const monitor = user.func("void* __stdcall MonitorFromWindow(void*,uint32)");
const info = user.func("int __stdcall GetMonitorInfoW(void*,void*)");
const move = user.func("int __stdcall SetWindowPos(void*,void*,int,int,int,int,uint32)");
const monitorCallback = ffi.proto("int __stdcall MonitorCallback(void*,void*,void*,intptr_t)");
const enumerate = user.func("int __stdcall EnumDisplayMonitors(void*, void*, MonitorCallback*, intptr_t)");
function monitors() {
  const result = [];
  const ok = enumerate(
    null,
    null,
    (handle) => {
      const m = Buffer.alloc(40);
      m.writeUInt32LE(m.length);
      if (!info(handle, m)) return 0;
      result.push(coords(m, 20));
      return 1;
    },
    0,
  );
  assert.ok(ok && result.length > 0, "display inventory");
  return result;
}
function coords(buf, offset = 0) {
  return [0, 4, 8, 12].map((i) => buf.readInt32LE(offset + i));
}
function screen(s) {
  global.checkDesktop("dpi", s.handle, s.pid);
  const outer = Buffer.alloc(16),
    inner = Buffer.alloc(16),
    m = Buffer.alloc(40);
  m.writeUInt32LE(m.length);
  assert.ok(rect(s.handle, outer) && client(s.handle, inner) && info(monitor(s.handle, 2), m));
  return { dpi: dpi(s.handle), outer: coords(outer), inner: coords(inner), work: coords(m, 20) };
}
async function zoom(p) {
  return p.evaluate(() => ({
    factor: devicePixelRatio,
    ratio: new DOMMatrix(document.querySelector("#rg-world").style.transform).a,
    value: Number(localStorage.getItem("rulegraph.preview.appZoom.v1") || 100),
  }));
}
async function scale(p, app, graph) {
  const before = await zoom(p);
  await p.locator("[data-camera=reset]").click();
  const diff = app - before.value;
  for (let i = 0; i < Math.abs(diff); i += 10) await p.keyboard.press(diff > 0 ? "Control+=" : "Control+-");
  await wait("app zoom " + app, async () => (await zoom(p)).value === app);
  if (app === 50 || app === 200) await p.keyboard.press(app === 50 ? "Control+-" : "Control+=");
  if (graph === 1.1) {
    await p.locator("#rg-board").hover();
    await p.mouse.wheel(0, -120);
  } else if (graph !== 1) {
    const direction = graph > 1 ? "in" : "out";
    const count = graph > 1 ? 11 : 27;
    await p.evaluate(
      ({ direction, count }) => {
        const button = document.querySelector("[data-camera=" + direction + "]");
        for (let i = 0; i < count; i++) button.click();
      },
      { direction, count },
    );
  }
  await wait("graph zoom " + graph, async () => Math.abs((await zoom(p)).ratio - graph) < 1e-6);
  const actual = await zoom(p);
  assert.equal(actual.value, app);
  return actual;
}
// A WebView2 zoom response can precede the board's ResizeObserver. Do not
// reuse coordinates measured before a selection change or during relayout.
async function stableNode(p) {
  let previous;
  return wait(
    "stable and hittable node t",
    async () => {
      const hit = await p.evaluate(() => {
        const node = document.querySelector('[data-el="t"]');
        if (!node) return null;
        const { left, top, width, height } = node.getBoundingClientRect();
        const x = Math.round(left + width / 2),
          y = Math.round(top + height / 2);
        if (document.elementFromPoint(x, y)?.closest("[data-el]") !== node) return null;
        return { x: left, y: top, width, height };
      });
      const stable = hit && JSON.stringify(previous) === JSON.stringify(hit);
      previous = hit;
      return stable && hit;
    },
    3000,
    50,
  );
}

async function measure(s, app, graph, virtualScale) {
  const p = s.page;
  const nativeBefore = screen(s);
  const actual = await scale(p, app, graph);
  assert.ok(
    Math.abs(actual.factor - ((virtualScale ?? nativeBefore.dpi / 96) * app) / 100) < 0.01,
    JSON.stringify({ nativeBefore, app, graph, actual }),
  );
  const box = () => p.locator("[data-el=t]").boundingBox();
  await stableNode(p);
  const position = () =>
    p.evaluate(() => {
      const card = document.querySelector("[data-el=t]");
      return [parseFloat(card.style.left), parseFloat(card.style.top)];
    });
  const original = await position();
  const blank = await p.evaluate(() => {
    const canvas = document.querySelector("#rg-board");
    const r = canvas.getBoundingClientRect();
    for (let y = r.top + 8; y < r.bottom; y += 12)
      for (let x = r.left + 8; x < r.right; x += 12) {
        const el = document.elementFromPoint(x, y);
        if (el === canvas || el?.id === "rg-world") return [x, y];
      }
  });
  assert.ok(blank, "empty canvas");
  await p.mouse.click(...blank);
  const selected = () => p.evaluate(() => document.querySelector(".rg-active")?.dataset.el ?? null);
  const beforeClick = await selected();
  assert.equal(beforeClick, null);
  const initial = await stableNode(p);
  const x = Math.round(initial.x + initial.width / 2),
    y = Math.round(initial.y + initial.height / 2);
  const record = await p.evaluateHandle(() => {
    const board = document.querySelector("#rg-board");
    const log = { downTargets: [] };
    const handler = (ev) => {
      if (ev.type === "pointerdown")
        log.downTargets.push(ev.target.closest("[data-el]")?.dataset.el ?? null);
      log[ev.type] = [ev.clientX, ev.clientY];
      log.id = ev.pointerId;
    };
    for (const key of ["pointerdown", "pointermove"]) board.addEventListener(key, handler);
    return {
      read: () => ({ ...log, captured: board.hasPointerCapture(log.id) }),
      finish: () => {
        for (const key of ["pointerdown", "pointermove"]) board.removeEventListener(key, handler);
      },
    };
  });
  try {
    await p.mouse.move(x, y);
    await p.mouse.down();
    await p.mouse.move(x + 4, y);
    const short = await record.evaluate((r) => r.read());
    note("click", app, graph, virtualScale, initial, short);
    assert.deepEqual(short.downTargets, ["t"]);
    assert.ok(short.captured);
    const distance = (ev) => Math.hypot(...ev.pointermove.map((value, i) => value - ev.pointerdown[i]));
    const shortDistance = distance(short);
    assert.equal(shortDistance, 4);
    await p.mouse.up();
    const afterClick = await selected();
    assert.equal(afterClick, "t");
    assert.deepEqual(await position(), original);
    await p.mouse.move(x, y);
    await p.mouse.down();
    await p.mouse.move(x + 5, y);
    const edge = await record.evaluate((r) => r.read());
    note("drag", app, graph, virtualScale, edge);
    assert.deepEqual(edge.downTargets, ["t", "t"]);
    assert.ok(edge.captured);
    const threshold = distance(edge);
    assert.equal(threshold, 5);
    assert.notDeepEqual(await position(), original);
    await p.mouse.move(x + 24, y + 12);
    const observation = await record.evaluate((r) => r.read());
    assert.ok(observation.captured);
    const moved = await box();
    const delta = observation.pointermove.map((v, i) => v - observation.pointerdown[i]);
    const error = [moved.x - initial.x - delta[0], moved.y - initial.y - delta[1]];
    assert.ok(
      error.every((e) => Math.abs(e) <= 1),
      JSON.stringify({ app, graph, error, delta }),
    );
    await p.keyboard.press("Escape");
    const released = !(await record.evaluate((r) => r.read())).captured;
    assert.ok(released);
    await p.mouse.up();
    assert.deepEqual(await position(), original);
    const restored = await box();
    assert.ok(Math.abs(restored.x - initial.x) <= 1 && Math.abs(restored.y - initial.y) <= 1);
    const nativeAfter = screen(s);
    assert.equal(nativeBefore.dpi, nativeAfter.dpi);
    return {
      app,
      graph,
      dpi: nativeBefore.dpi,
      nativeBefore,
      nativeAfter,
      deviceScale: actual.factor,
      emulated: !!virtualScale,
      requestedScale: virtualScale ?? null,
      initial,
      moved,
      restored,
      threshold,
      shortDistance,
      beforeClick,
      afterClick,
      downTargets: edge.downTargets,
      delta,
      error,
      click: beforeClick === null && afterClick === "t",
      drag: threshold === 5,
      cancelled: true,
      captureReleased: released,
    };
  } finally {
    await record.evaluate((r) => r.finish());
    await record.dispose();
  }
}
single("DPI", async (s, row) => {
  const p = s.page;
  await selectFolder(s, fixture("배율-" + s.pid));
  await p.locator("[data-list=t]").click({ modifiers: ["Alt"] });
  assert.equal(await p.locator("[data-el]").count(), 1);
  row.scales = [];
  for (const [app, graph] of [
    [100, 1],
    [50, 1],
    [200, 1],
    [100, 0.04],
    [100, 3],
    [120, 1.1],
  ]) {
    const result = await measure(s, app, graph);
    note("scale", app, graph, result.dpi, result.error);
    row.scales.push(result);
  }
  await p.keyboard.press("Control+0");
  await wait("zoom reset", async () => (await zoom(p)).value === 100);
  const after = await zoom(p);
  row.resetPreservedGraph = Math.abs(after.ratio - 1.1) < 1e-6;
  assert.ok(row.resetPreservedGraph);
  row.workAreas = monitors();
  for (const work of row.workAreas) {
    const transferFrom = screen(s);
    if (JSON.stringify(transferFrom.work) === JSON.stringify(work)) continue;
    // Move only our verified inactive-desktop window. Never change system scale.
    global.checkDesktop("dpi transfer", s.handle, s.pid);
    assert.ok(move(s.handle, null, work[0] + 8, work[1] + 8, 0, 0, 0x15)); // NOSIZE | NOZORDER | NOACTIVATE
    await wait("monitor", () => JSON.stringify(screen(s).work) === JSON.stringify(work));
    await wait("monitor scale", async () => Math.abs((await zoom(p)).factor - screen(s).dpi / 96) < 0.01);
    const moved = await measure(s, 100, 1);
    moved.transferFrom = transferFrom;
    note("monitor", work, moved.dpi);
    row.scales.push(moved);
  }
  // Both emulations are required by CI. Only native transfers count for compatibility.
  const cdp = await p.context().newCDPSession(p);
  try {
    for (const factor of [1.5, 2]) {
      await cdp.send("Emulation.setDeviceMetricsOverride", {
        mobile: false,
        width: 0,
        height: 0,
        deviceScaleFactor: factor,
      });
      await wait("virtual scale", async () => Math.abs((await zoom(p)).factor - factor) < 0.01);
      row.scales.push(await measure(s, 100, 1, factor));
    }
  } finally {
    await cdp.send("Emulation.clearDeviceMetricsOverride");
    await cdp.detach();
  }
});
