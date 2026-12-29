"use strict";
// Invoked only by desktop.run through entry.cjs in the private desktop job.
const assert = require("node:assert/strict");
const fs = require("node:fs"), path = require("node:path");
const { spawn } = require("node:child_process");
const { setTimeout: delay } = require("node:timers/promises");
const { randomUUID } = require("node:crypto");
const { scenario, check, startPair, end, replaceFile } = require("./checks.cjs");
const { base, alive, children, checkedDialog, fixture, fmt, note, post, selectFolder, wait } = require("./native.cjs");
const { chromium } = require(path.resolve("A/tests/frontend/node_modules/playwright-core"));
const ffi = require(path.resolve("A/tests/frontend/node_modules/koffi"));
const user = ffi.load("user32.dll"), kernel = ffi.load("kernel32.dll");
const setText = user.func("intptr_t __stdcall SendMessageTimeoutW(void*,uint32,uintptr_t,str16,uint32,uint32,void*)");
const isIconic = user.func("int __stdcall IsIconic(void*)");
const threadOf = user.func("uint32 __stdcall GetWindowThreadProcessId(void*,void*)");
const guiInfo = user.func("int __stdcall GetGUIThreadInfo(uint32,void*)");
const rootOf = user.func("uintptr_t __stdcall GetAncestor(uintptr_t,uint32)");
const open = kernel.func("void* __stdcall OpenProcess(uint32,int,uint32)");
const image = kernel.func("int __stdcall QueryFullProcessImageNameW(void*,uint32,void*,_Inout_ uint32*)");
const terminate = kernel.func("int __stdcall TerminateProcess(void*,uint32)");
const waitForExit = kernel.func("uint32 __stdcall WaitForSingleObject(void*,uint32)");
const close = kernel.func("int __stdcall CloseHandle(void*)");
const exe = path.join(base, "installed.exe");
const read = (file) => JSON.parse(fs.readFileSync(file, "utf8"));
const data = path.join(base, "data");
const envFor = require("./environment.cjs");

// GUITHREADINFO on the runner's required 64-bit platform. Query only the
// verified target HWND's thread, never the user's foreground thread.
function activation(s) {
  const thread = threadOf(s.handle, null);
  const info = Buffer.alloc(72);
  info.writeUInt32LE(info.length);
  assert.ok(thread && guiInfo(thread, info));
  const focus = info.readBigUInt64LE(16);
  const root = focus && rootOf(focus, 2);
  return {
    targetHwnd: fmt(s.handle),
    activeHwnd: String(info.readBigUInt64LE(8)),
    focusRoot: root ? String(root) : null,
  };
}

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

async function gone(...sessions) {
  // Observe the original kernel process, not a later holder of the same PID.
  // Both the process and its lock must be released in the same budget.
  await wait("installed processes and locks released", () => sessions.every((s) => {
    if (waitForExit(s.processHandle, 0) !== 0) return false;
    fs.closeSync(fs.openSync(path.join(s.dir, "profile.lock"), "r+"));
    return true;
  }), 10000);
  for (const s of sessions) {
    if (s.browser.isConnected()) await s.browser.close();
  }
}

async function closeOne(s) {
  verify(s);
  assert.ok(post(s.handle, 0x10, 0, 0));
  await gone(s);
}

async function run(row, tracked) {
  const local = fs.mkdtempSync(path.join(base, "installed-data-"));
  const root = path.join(local, "GameRules");
  const registry = () => read(path.join(root, "registry.json"));
  const launches = [];
  const env = envFor(process.env, data);
  for (const key of Object.keys(env))
    if (/^(LOCALAPPDATA|GAMERULES_DATA_DIR|RULEGRAPH_OPEN_PROFILE|WEBVIEW2_.*)$/i.test(key)) delete env[key];
  Object.assign(env, {
    LOCALAPPDATA: local,
    WEBVIEW2_USER_DATA_FOLDER: path.join(local, "unused"),
    WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: "--remote-debugging-port=0 --remote-debugging-address=127.0.0.1 --disable-background-timer-throttling --disable-renderer-backgrounding",
  });
  function launch() {
    const child = spawn(exe, [], { cwd: base, windowsHide: true, env, stdio: "ignore" });
    launches.push(child);
    global.checkDesktop("installed launcher", null, child.pid);
    return child;
  }
  async function attach(name) {
    const dir = await wait("registered " + (name || "start"), () => {
      const id = name && registry().profiles.find((p) => p.name === name)?.profileId;
      const d = name ? id && path.join(root, "profiles", id) : path.join(root, "start");
      return d && fs.existsSync(path.join(d, "owner.json")) && d;
    }, 30000);
    const s = await wait("installed HWND", () => {
      const owner = read(path.join(dir, "owner.json"));
      const main = children(owner.pid).find((w) => fmt(w.h) === String(owner.hwnd) && w.visible);
      return main && { ...owner, handle: main.h, dir };
    }, 10000);
    verify(s);
    s.processHandle = open(0x00100000, 0, s.pid);
    assert.ok(s.processHandle);
    tracked.push(s);
    const main = children(s.pid).find((w) => fmt(w.h) === fmt(s.handle));
    assert.equal(main.title, (name || "세션 열기") + " — Rulegraph");
    for (const w of children(s.pid, s.handle, true).filter((w) => /Chrome|WebView/i.test(w.cls))) {
      global.checkDesktop("WebView2 child", w.h, s.pid, { hwnd: fmt(w.h) });
    }
    const webview = path.join(dir, "webview");
    const portFile = path.join(webview, "EBWebView", "DevToolsActivePort");
    const port = await wait("private WebView2 debugging port " + name, () => {
      const p = Number(fs.readFileSync(portFile, "utf8").split("\n")[0]);
      return Number.isInteger(p) && p > 0 && p <= 65535 && p;
    }, 6000);
    const browser = await chromium.connectOverCDP("http://127.0.0.1:" + port, { timeout: 5000 });
    const page = await wait("bundled workspace", () => browser.contexts().flatMap((c) => c.pages())
      .find((p) => /^https?:\/\/tauri\.localhost\/workspace\.html$/.test(p.url())), 8000);
    page.setDefaultTimeout(5000);
    await page.locator(name ? "#work" : "#new-session").waitFor();
    assert.equal(await page.evaluate(() => window.__RULEGRAPH_INSTALLED__.role), name ? "session" : "start");
    if (name) {
      assert.equal(await page.locator("#folder").textContent(), name);
      assert.match(s.sessionId, /^[0-9a-f-]{36}$/);
      assert.notEqual(s.sessionId, path.basename(dir));
    } else assert.equal(s.sessionId, null);
    note("attached", s.pid, fmt(s.handle), name || "start", port);
    return { ...s, page, browser, webview: path.relative(root, webview).split(path.sep).join("/") };
  }
  async function recent(id) {
    launch();
    const start = await attach();
    await start.page.locator('[data-profile="' + id + '"]').click();
    await gone(start);
  }
  async function all(s, ...others) {
    await s.page.locator("#file-menu summary").click();
    await s.page.locator("#quit-all").click();
    await gone(s, ...others);
  }
  const folder = fixture("발전량-" + randomUUID());
  const nameA = path.basename(folder), nameB = "재료-" + randomUUID();
  launch();
  const first = await attach();
  await first.page.locator("#new-session").click();
  await first.page.locator("#session-name").fill(nameB);
  await pick(first, "#create-session", null);
  await first.page.locator("#cancel-session:enabled").click();
  row.cancelled = fs.readdirSync(path.join(root, "profiles")).length;
  assert.equal(row.cancelled, 0);
  assert.ok(!fs.existsSync(path.join(data, nameB)) && !fs.existsSync(path.join(root, "registry.json")));
  await pick(first, "#start", folder);
  await gone(first);
  const a = await attach(nameA);
  const extra = [launch(), launch()];
  const start = await attach();
  await wait("one chooser reused", () => extra.every((p) => p.pid === start.pid || p.exitCode === 0), 12000);
  row.startCount = extra.filter((p) => alive(p.pid)).length;
  assert.equal(row.startCount, 1);
  await start.page.locator("#new-session").click();
  await start.page.locator("#session-name").fill(nameB);
  await pick(start, "#create-session", data);
  await gone(start);
  const b = await attach(nameB);
  assert.equal(await b.page.locator("#count").textContent(), "0");
  const [idA, idB] = registry().profiles.map((p) => p.profileId);
  row.profileIds = [idA, idB];
  row.pids = [a.pid, b.pid];
  row.webviews = [a.webview, b.webview];
  assert.notEqual(a.pid, b.pid);
  assert.notEqual(idA, idB);
  assert.deepEqual(row.webviews, ["profiles/" + idA + "/webview", "profiles/" + idB + "/webview"]);
  assert.ok(!fs.existsSync(path.join(local, "unused")));
  verify(a);
  assert.ok(post(a.handle, 0x112, 0xf020, 0)); // SC_MINIMIZE, target verified above
  await wait("minimized A", () => isIconic(a.handle));
  await b.page.locator("#choose").click();
  const menu = await attach();
  await menu.page.locator('[data-profile="' + idA + '"]').click();
  await gone(menu);
  await wait("restored original A", () => !isIconic(a.handle));
  verify(a);
  assert.equal(read(path.join(a.dir, "owner.json")).sessionId, a.sessionId);
  assert.equal(registry().profiles.length, 2);
  Object.assign(row, activation(a));
  note("activation", row.targetHwnd, row.activeHwnd, row.focusRoot);
  row.activated = row.targetHwnd === row.activeHwnd && row.targetHwnd === row.focusRoot;

  if (row.attempt === 1) {
    const [devA, devB] = await startPair("F04");
    await selectFolder(devA, folder);
    await selectFolder(devB, folder);
    row.concurrent = [a.pid, b.pid, devA.pid, devB.pid];
    assert.equal(new Set(row.concurrent).size, 4);
    verify(a);
    verify(b);
    await end(devA, true);
    assert.ok(alive(devB.pid) && alive(a.pid) && alive(b.pid));
    await end(devB);
  }
  await a.page.locator("[data-list=t]").click();
  await a.page.locator("[data-el=t].rg-active").waitFor();
  verify(a, true);
  await gone(a);
  replaceFile(path.join(data, nameB, "전기.md"), "---\n종류: 노드\nID: elec\n이름: 전기\n---\n");
  await b.page.locator("[data-list=elec]").waitFor();
  row.siblingUpdated = true;
  await recent(idA);
  const next = await attach(nameA);
  row.sessionIds = [a.sessionId, b.sessionId, next.sessionId];
  assert.equal(new Set(row.sessionIds).size, 3);
  await next.page.locator("[data-list=t]").waitFor();
  await closeOne(b);
  await closeOne(next);
  row.sequential = registry().restore;
  assert.deepEqual(row.sequential, [idA]);

  launch();
  const single = await attach(nameA);
  assert.ok(!fs.existsSync(path.join(b.dir, "owner.json")));
  await recent(idB);
  const other = await attach(nameB);
  await other.page.locator("[data-list=elec]").waitFor();
  launch();
  const empty = await attach();
  await all(single, other, empty);
  row.together = registry().restore;
  assert.deepEqual(row.together, [idA, idB]);
  launch();
  const both = await Promise.all([attach(nameA), attach(nameB)]);
  await all(...both);
  fs.renameSync(path.join(data, nameB), path.join(data, nameB + "-moved"));
  launch();
  const good = await attach(nameA);
  const failed = await attach();
  const warning = await failed.page.locator("#restore-errors p").textContent();
  assert.ok(warning.includes(nameB) && warning.includes("폴더") && !warning.includes(nameA));
  assert.ok(!fs.existsSync(path.join(data, nameB)));
  row.missing = registry().profiles.filter((p) => warning.includes(p.name)).map((p) => p.profileId);
  assert.deepEqual(registry().restore, [idA]);
  await closeOne(failed);
  await closeOne(good);
  await wait("all launchers exited", () => launches.every((p) => p.exitCode === 0), 10000);
  row.observedProcesses = tracked.length;
  row.remaining = tracked.filter((s) => waitForExit(s.processHandle, 0) !== 0).length;
  assert.equal(row.remaining, 0);
}

scenario("installed", async () => {
  for (let n = 1; n <= 3; n++) await check("F04_NATIVE.SESSIONS", n, async (row) => {
    const tracked = [];
    try {
      await run(row, tracked);
    } finally {
      for (const s of tracked) {
        if (waitForExit(s.processHandle, 0) === 258) {
          verify(s);
          post(s.handle, 0x10, 0, 0);
        }
        close(s.processHandle);
      }
    }
  });
});
