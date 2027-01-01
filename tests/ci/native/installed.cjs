"use strict";
// Invoked only by desktop.run through entry.cjs in the private desktop job.
const assert = require("node:assert/strict");
const fs = require("node:fs"), path = require("node:path");
const { spawn } = require("node:child_process");
const { setTimeout: delay } = require("node:timers/promises");
const { randomUUID } = require("node:crypto");
const { scenario, check, startPair, end, replaceFile, selectNode } = require("./checks.cjs");
const { base, alive, children, checkedDialog, fixture, fmt, note, post, ps, selectFolder, state, wait, waitForView } = require("./native.cjs");
const { chromium } = require(path.resolve("A/tests/frontend/node_modules/playwright-core"));
const ffi = require(path.resolve("A/tests/frontend/node_modules/koffi"));
const user = ffi.load("user32.dll"), kernel = ffi.load("kernel32.dll");
const dpi = user.func("uint32 __stdcall GetDpiForWindow(void*)");
const setText = user.func("intptr_t __stdcall SendMessageTimeoutW(void*,uint32,uintptr_t,str16,uint32,uint32,void*)");
const open = kernel.func("void* __stdcall OpenProcess(uint32,int,uint32)");
const image = kernel.func("int __stdcall QueryFullProcessImageNameW(void*,uint32,void*,_Inout_ uint32*)");
const terminate = kernel.func("int __stdcall TerminateProcess(void*,uint32)");
const waitForExit = kernel.func("uint32 __stdcall WaitForSingleObject(void*,uint32)");
const close = kernel.func("int __stdcall CloseHandle(void*)");
const exe = path.join(base, "installed.exe");
const read = (file) => JSON.parse(fs.readFileSync(file, "utf8"));
const data = path.join(base, "data");
const envFor = require("./environment.cjs");
const { withInstalledHosts, spawnInstalled } = require("./lifetime.cjs");
const { ownedPages } = require("./webview.cjs");
const openSettings = require("./settings.cjs");

function verify(s, kill = false) {
  global.checkDesktop("Tauri", s.handle, s.pid, { hwnd: fmt(s.handle) });
  const h = open(0x1000 | (kill ? 1 : 0), 0, s.pid);
  assert.ok(h);
  try {
    const buf = Buffer.alloc(65536), size = [32768];
    assert.ok(image(h, 0, buf, size));
    assert.equal(buf.toString("utf16le", 0, 2 * size[0]), exe);
    if (kill) assert.ok(terminate(h, 3));
  } finally {
    close(h);
  }
}

async function pick(s, button, folder) {
  verify(s);
  await s.page.locator(button).click();
  const dlg = await wait("installed folder picker", () => checkedDialog(s), 5000);
  global.checkDesktop("folder picker", dlg.h, s.pid, { hwnd: fmt(dlg.h) });
  const controls = await wait("picker controls", () => {
    const items = children(s.pid, dlg.h, true).filter((w) => w.visible && w.enabled);
    const edit = items.find((w) => w.cls === "Edit" && [1152, 1001].includes(w.id));
    const ok = items.find((w) => w.cls === "Button" && w.id === (folder ? 1 : 2));
    return ok && edit && { ok, edit };
  });
  if (folder) {
    assert.ok(folder === data || path.dirname(folder) === data);
    global.checkDesktop("picker edit", controls.edit.h, s.pid);
    const out = Buffer.alloc(8);
    assert.ok(setText(controls.edit.h, 0xc, 0, folder, 2, 1500, out) && out.readUInt32LE(0));
    await delay(60);
  }
  global.checkDesktop("picker button", controls.ok.h, s.pid);
  assert.ok(post(controls.ok.h, 0xf5, 0, 0));
  await wait("picker closed", () => !checkedDialog(s), 5000);
}

async function gone(s, force = false) {
  verify(s, force);
  if (!force) assert.ok(post(s.handle, 0x10, 0, 0));
  await wait("installed process exited", () => waitForExit(s.processHandle, 0) === 0, 10000);
  if (s.browser?.isConnected()) await s.browser.close();
}

async function observe(pid, tracked) {
  const main = await waitForView("Rulegraph HWND", () =>
    children(pid).find((w) => w.visible && w.title.includes("Rulegraph")), 30000);
  const s = { pid, handle: main.h };
  verify(s);
  s.processHandle = open(0x00100000, 0, pid);
  assert.ok(s.processHandle);
  tracked.push(s);
  const frames = children(pid, main.h, true).filter((w) => /Chrome|WebView/i.test(w.cls));
  for (const w of frames) global.checkDesktop("WebView2 child", w.h, pid, { hwnd: fmt(w.h) });
  return s;
}

async function choose(s, folder) {
  await pick(s, "#choose", folder);
  await s.page.waitForFunction((name) => !document.querySelector("#choose").disabled &&
    document.querySelector("#folder").textContent === name, path.basename(folder), { timeout: 3000 });
  assert.equal(await s.page.evaluate(() => window.__RULEGRAPH_SESSION_ID__), s.id);
  // The installed profile is disposable. Update the command state as well
  // as WebView2, so subsequent readers receive the same 200% factor.
  await s.page.evaluate(async () => {
    const zoom = await import(new URL("app-zoom.js", location.href).href);
    await zoom.changeZoom(200);
  });
}

const pages = (browser) => browser.contexts().flatMap((c) => c.pages())
  .filter((p) => /^https?:\/\/tauri\.localhost\/workspace\.html$/.test(p.url()));
const sessionId = (page) => page.evaluate(() => window.__RULEGRAPH_SESSION_ID__);
const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;

async function liveZoom(a, b) {
  await Promise.all([a.page.keyboard.press("Control+0"),b.page.keyboard.press("Control+0")]);
  for (const app of [a,b]) {
    await app.page.waitForFunction(() => document.documentElement.style.getPropertyValue("--app-zoom") === "1");
    assert.equal(await app.page.evaluate(async () =>
      (await import(new URL("app-zoom.js", location.href).href)).currentZoom()), 100);
  }
  const initial = dpi(a.handle) / 96;
  const check = (page, percent) => page.waitForFunction(({initial,percent}) =>
    Math.abs(devicePixelRatio - initial * percent / 100) < 0.01 &&
    Math.abs(document.querySelector(".titlebar").getBoundingClientRect().height *
      devicePixelRatio / initial - 41 * percent / 100) < 1, {initial,percent}, {timeout:5000});
  await Promise.all([check(a.page,100),check(b.page,100)]);
  await a.page.locator("#rg-inspect-body [data-open=c]").click();
  const reader = await wait("installed reader", () => a.browser.contexts().flatMap(c=>c.pages())
    .find(p => p.url().endsWith("/article.html")));
  const win = await wait("installed reader HWND", () => children(a.pid).find(w=>w.title.includes("출력 상한")));
  global.checkDesktop("reader",win.h,a.pid);
  await reader.locator(".markdown").first().waitFor();
  for (let n=0;n<10;n++) await a.page.keyboard.press("Control+=");
  await check(a.page,200);
  const settings = await openSettings(a);
  for (const percent of [200,100,50]) {
    if (percent === 100) await reader.keyboard.press("Control+0");
    if (percent === 50) for (let n=0;n<5;n++) await a.page.keyboard.press("Control+-");
    await Promise.all([check(a.page,percent),check(reader,percent),check(settings.page,percent),check(b.page,100)]);
  }
  await a.page.keyboard.press("Control+0");
  await check(a.page,100);
  for (const p of [settings.page,reader]) {
    await Promise.all([p.waitForEvent("close"),p.locator(".titlebar [data-action=close]").click()]);
  }
  for (const app of [a,b]) {
    await app.page.evaluate(async () => (await import(new URL("app-zoom.js", location.href).href)).changeZoom(200));
    await check(app.page,200);
  }
}

async function run(row, tracked) {
  const local = fs.mkdtempSync(path.join(base, "installed-data-"));
  const root = path.join(local, "GameRules");
  const history = path.join(root, "sessions.json");
  const registry = path.join(root, "control-v2");
  const env = envFor(process.env, data);
  for (const key of Object.keys(env))
    if (/^(LOCALAPPDATA|GAMERULES_DATA_DIR|RULEGRAPH_RESTORE_TICKET|WEBVIEW2_.*)$/i.test(key)) delete env[key];
  env.LOCALAPPDATA = local;
  env.WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS =
    "--remote-debugging-port=0 --remote-debugging-address=127.0.0.1 --disable-background-timer-throttling --disable-renderer-backgrounding";

  async function launch() {
    const started = Date.now();
    const profile = fs.mkdtempSync(path.join(local, "webview-"));
    const child = spawnInstalled(spawn, exe, base, { ...env, WEBVIEW2_USER_DATA_FOLDER: profile });
    global.checkDesktop("installed launcher", null, child.pid);
    const s = await observe(child.pid, tracked);
    const portFile = path.join(profile, "EBWebView", "DevToolsActivePort");
    const port = await waitForView("isolated WebView2 port", () => {
      const p = Number(fs.readFileSync(portFile, "utf8").split("\n")[0]);
      return Number.isInteger(p) && p > 0 && p <= 65535 && p;
    }, 6000);
    s.browser = await chromium.connectOverCDP("http://127.0.0.1:" + port, {timeout:5000});
    const [owner] = await waitForView("bundled workspace", () =>
      ownedPages(pages(s.browser), [s.pid], registry, sessionId), 8000);
    verify(s);
    s.page = owner.page;
    s.id = owner.id;
    s.page.setDefaultTimeout(3000);
    await s.page.waitForFunction(() => !!document.querySelector("#choose")?.onclick);
    assert.match(s.id, uuid);
    assert.equal(await s.page.locator("#file-menu, #new-session").count(), 0);
    assert.ok(Date.now() - started <= 30000);
    note("installed", s.pid, fmt(s.handle), s.id, Date.now() - started);
    return s;
  }

  const shared = fixture("공통-" + randomUUID());
  const other = fixture("전환-" + randomUUID(), "Z3 발전 효율");
  const markdown = path.join(shared, "요소", "증기터빈.md");
  const report = path.join(shared, ".gamerules", "verification.json");
  const source = fs.readFileSync(markdown, "utf8");
  const reportBefore = fs.readFileSync(report);
  const pair = [await launch(), await launch()];
  const [a,b] = pair;
  row.pids = pair.map((s) => s.pid);
  row.windows = pair.map((s) => fmt(s.handle));
  assert.notEqual(a.pid,b.pid);
  assert.notEqual(a.id,b.id);
  assert.notEqual(fmt(a.handle), fmt(b.handle));
  await pick(a, "#start", null);
  await a.page.locator("#start:enabled").waitFor();
  row.cancelled = Number(fs.existsSync(history)) + Number(fs.existsSync(path.join(root,"profiles")));
  assert.equal(row.cancelled,0);
  await Promise.all(pair.map((s) => choose(s, shared)));
  row.folders = await Promise.all(pair.map(async (s) => (await state(s)).folder));
  assert.deepEqual(row.folders, [path.basename(shared),path.basename(shared)]);
  assert.deepEqual(read(history).open.map((entry) => entry.key).sort(), [a.id,b.id].sort());
  assert.equal(new Set(read(history).open.map((entry) => entry.folder.path)).size,1);
  for (const s of pair) await selectNode(s);
  if (row.attempt === 1) await liveZoom(a,b);
  const aBefore = await state(a);
  const card = await b.page.locator("[data-el=t]").boundingBox();
  const x = card.x + card.width / 2, y = card.y + card.height / 2;
  await b.page.mouse.move(x,y);
  await b.page.mouse.down();
  await b.page.mouse.move(x+39,y+21,{steps:5});
  await b.page.mouse.up();
  await b.page.locator("#find").fill("증기");
  await b.page.locator("[data-camera=in]").click();
  const bBefore = await state(b);
  assert.notDeepEqual(aBefore.nodes, bBefore.nodes);
  assert.notEqual(aBefore.camera, bBefore.camera);
  assert.deepEqual(await state(a), aBefore);

  const marker = "F04-" + randomUUID();
  replaceFile(markdown,source.replace("증기를 공급받아",marker + " 증기를 공급받아"));
  row.externalChanges = await Promise.all(pair.map(async ({page}) => {
    await page.waitForFunction((value) => document.querySelector("#rg-inspect").textContent.includes(value),
      marker,{timeout:3000,polling:55});
    return true;
  }));
  replaceFile(report, JSON.stringify({v:2,state:"pending",runId:randomUUID()}));
  row.reportChanges = await Promise.all(pair.map(async ({page}) => {
    await page.waitForFunction(() => document.querySelector("#summary").textContent === "결과 갱신 대기",
      null, {timeout:3000,polling:55});
    return true;
  }));
  replaceFile(report,reportBefore);
  for (const s of pair)
    await s.page.waitForFunction(() => document.querySelector("#summary").textContent.includes("제약 위반"),
      null, {timeout:3000,polling:55});
  assert.deepEqual(await state(a),aBefore);
  assert.deepEqual(await state(b),bBefore);
  row.independentViews = true;
  await choose(a, other);
  assert.deepEqual(await state(b), bBefore);
  await choose(a, shared);
  row.folderSwitch = true;

  if (row.attempt === 1) {
    const [devA, devB] = await startPair("F04");
    await selectFolder(devA, shared);
    await selectFolder(devB, shared);
    row.concurrent = [a.pid,b.pid,devA.pid,devB.pid];
    assert.equal(new Set(row.concurrent).size,4);
    await end(devA,true);
    assert.ok(alive(devB.pid) && alive(a.pid) && alive(b.pid));
    await end(devB);
  }
  await gone(a,true);
  const after = "동료-" + randomUUID();
  replaceFile(markdown,source.replace("증기를 공급받아", after + " 증기를 공급받아"));
  await b.page.waitForFunction((value) => document.querySelector("#rg-inspect").textContent.includes(value),
    after,{timeout:3000,polling:55});
  assert.deepEqual(await state(b), bBefore);
  row.siblingUpdated = true;
  await gone(b,true);

  // The two restored hosts share this test launch's isolated browser data
  // directory. Verify both native owners, then both pages and session IDs.
  const restored = await launch();
  const child = await waitForView("restored process", () => {
    const raw = ps("Get-CimInstance Win32_Process -Filter ('ParentProcessId = ' + $env:RG_PARENT) | " +
      "Where-Object { $_.ExecutablePath -eq $env:RG_EXE } | Select-Object -ExpandProperty ProcessId",
      {RG_PARENT: String(restored.pid), RG_EXE: exe});
    return raw && Number(raw);
  }, 10000);
  const sibling = await observe(child, tracked);
  const restoredHosts = [restored, sibling];
  const owned = await waitForView("two restored windows", () => {
    const views = pages(restored.browser);
    return views.length === 2 && ownedPages(views, [restored.pid, sibling.pid], registry, sessionId);
  },10000);
  const tabs = owned.map(owner => owner.page);
  const ids = owned.map(owner => owner.id);
  assert.equal(ids[0], restored.id);
  row.restoredOwners = restoredHosts.map((host, i) => {
    verify(host);
    return {pid:host.pid, hwnd:fmt(host.handle), sessionId:ids[i]};
  });
  row.sessionIds = [a.id,b.id,...ids];
  for (const id of ids) assert.match(id,uuid);
  assert.equal(new Set(row.sessionIds).size,4);
  assert.deepEqual(read(history).open.map((r) => r.key).sort(), [...ids].sort());
  row.restored = await Promise.all(tabs.map(async (p) => {
    await p.locator("#work").waitFor({timeout:5000});
    return p.locator("#folder").textContent();
  }));
  assert.deepEqual(row.restored,row.folders);
  // Skipping startup focus must not make the additional window non-interactive.
  const search = tabs[1].locator("#find");
  await search.click({timeout:3000});
  await tabs[1].keyboard.press("x");
  assert.equal(await search.inputValue({timeout:3000}), "x");
  row.restoredChildInput = true;
  await gone(sibling);
  await gone(restored);
  assert.equal(read(history).open.length,0);
  const last = await launch();
  await last.page.locator("#work").waitFor();
  assert.equal((await state(last)).folder, path.basename(shared));
  await choose(last, other);
  await gone(last);
  fs.renameSync(other, other+"-moved");
  const missing = await launch();
  await missing.page.locator("#welcome").waitFor();
  assert.ok((await missing.page.locator("#status").textContent()).includes(path.basename(other)));
  assert.ok(!fs.existsSync(other));
  await choose(missing,shared);
  row.missing = true;
  await gone(missing);
  row.remaining = tracked.filter((s) => waitForExit(s.processHandle,0) !== 0).length;
  assert.equal(row.remaining,0);
}

scenario("installed", async () => {
  for (let n = 1; n <= 3; n++) await check("F04_NATIVE.SESSIONS", n, async (row) => {
    await withInstalledHosts(
      (tracked) => run(row, tracked),
      (s) => {
        const status = waitForExit(s.processHandle, 0);
        if (status === 0) return;
        assert.equal(status, 258, "installed process wait failed");
        verify(s);
        assert.ok(post(s.handle, 0x10, 0, 0), "installed WM_CLOSE");
      },
      (handle) => assert.ok(close(handle), "installed handle release"),
    );
  });
});
