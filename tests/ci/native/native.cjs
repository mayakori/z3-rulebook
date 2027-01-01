"use strict";
const testEnvironment = require("./environment.cjs");
const ownedProcesses = require("./ownership.cjs");
const { waitForView } = require("./webview.cjs");
const { currentImage, left } = require("./lifetime.cjs");
const fs = require("node:fs"),
  path = require("node:path"),
  net = require("node:net");
const assert = require("node:assert/strict");
const { spawn, execFileSync } = require("node:child_process");
const { setTimeout: delay } = require("node:timers/promises");
const { chromium } = require(path.resolve("A/tests/frontend/node_modules/playwright-core"));
const { createHash, randomUUID } = require("node:crypto");
const base = process.cwd();
if (process.platform !== "win32" || !path.basename(base).startsWith("win-dev-"))
  throw Error("Explicit --interactive and test checkout required");
if (typeof global.checkDesktop !== "function") throw Error("isolated desktop is required");
const kof = require(path.join(base, "A/tests/frontend/node_modules/koffi"));
const lib = kof.load("user32.dll");
const find = lib.func("void* __stdcall FindWindowExW(void*,void*,void*,void*)");
const getPid = lib.func("uint32 __stdcall GetWindowThreadProcessId(void*, _Out_ uint32*)");
const kernel = kof.load("kernel32.dll");
const openThread = kernel.func("void* __stdcall OpenThread(uint32, int, uint32)");
const waitThread = kernel.func("uint32 __stdcall WaitForSingleObject(void*, uint32)");
const closeThread = kernel.func("int __stdcall CloseHandle(void*)");
const getClass = lib.func("int __stdcall GetClassNameW(void*, void*, int)");
const getText = lib.func("int __stdcall GetWindowTextW(void*, void*, int)");
const ctrlId = lib.func("int __stdcall GetDlgCtrlID(void*)");
const isVisible = lib.func("int __stdcall IsWindowVisible(void*)");
const getAncestor = lib.func("void* __stdcall GetAncestor(void*, uint32)");
const isEnabled = lib.func("int __stdcall IsWindowEnabled(void*)");
const post = lib.func("int __stdcall PostMessageW(void*,uint32,uintptr_t,intptr_t)");
const setText = lib.func(
  "intptr_t __stdcall SendMessageTimeoutW(void*, uint32, uintptr_t, str16, uint32, uint32, void*)",
);
const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    if (e.code === "ESRCH") return false;
    throw e;
  }
};
function children(owner, parent = null, deep = false) {
  const items = [];
  let h = null;
  for (let n = 0; n < 4000; n++) {
    h = find(parent, h, null, null);
    if (!h) break;
    const pid = [0];
    getPid(h, pid);
    if (pid[0] !== owner) continue;
    const buf = Buffer.alloc(1024);
    const cls = buf.toString("utf16le", 0, getClass(h, buf, 512) * 2);
    const item = { h, id: ctrlId(h), cls, visible: !!isVisible(h), enabled: !!isEnabled(h) };
    if (!parent) item.title = buf.toString("utf16le", 0, getText(h, buf, 512) * 2);
    items.push(item);
    if (deep) items.push(...children(owner, h, true));
  }
  return items;
}
function fmt(h) {
  return String(kof.address(h));
}
// During a sibling rebuild a window encountered while enumerating the desktop
// can disappear before FindWindowExW advances from it. Inspect the exact
// top-level window bound at launch, without reopening or switching desktops.
function assertPeerWindow(s) {
  assert.ok(s.handle, "recorded peer handle missing");
  const hwnd = fmt(s.handle);
  global.checkDesktop("peer window", s.handle, s.pid, {tag:s.tag, hwnd});
  const root=getAncestor(s.handle,2); // GA_ROOT
  assert.ok(root,"peer top-level window missing");
  assert.equal(fmt(root),hwnd,"peer window is no longer top-level");
  assert.ok(isVisible(s.handle),"peer window is hidden");
  const buf=Buffer.alloc(1024);
  const length = getText(s.handle, buf, 512);
  assert.ok(length > 0 && length < 511, "peer title is absent or truncated");
  const title = buf.toString("utf16le", 0, length * 2);
  assert.ok(title.includes(s.tag),"peer task label changed");
  assert.equal(title,s.title,"peer native title changed");
}
const hash = (f) => createHash("sha256").update(fs.readFileSync(f)).digest("hex");
const stamp = () => new Date().toISOString();
async function wait(label, fn, ms = 3000, step = 60) {
  const start = Date.now();
  let last;
  while (Date.now() - start <= ms) {
    try {
      const val = await fn();
      if (val) return val;
    } catch (e) {
      last = e;
    }
    await delay(step);
  }
  throw Error(label + " after " + (Date.now() - start) + "ms " + (last?.message || ""));
}
function ps(code, fields = {}) {
  const raw = execFileSync(
    "powershell.exe",
    [
      "-NoLogo",
      "-NoProfile",
      "-NonInteractive",
      "-Command",
      "[Console]::OutputEncoding=[Text.Encoding]::UTF8;" + code,
    ],
    { env: { ...process.env, ...fields }, windowsHide: true, timeout: 10000, encoding: "utf8" },
  );
  return raw.trim();
}
function pidFor(s) {
  const data = ps(
    "Get-Process -Name 'rulegraph-preview' -ErrorAction SilentlyContinue | Where-Object { $_.Path -and $_.Path.StartsWith($env:RG_NATIVE_PATH, [StringComparison]::OrdinalIgnoreCase) } | Select-Object Id, Path, HasExited | ConvertTo-Json -Compress;exit 0",
    { RG_NATIVE_PATH: path.join(s.root, ".harness/dev/run") + path.sep },
  );
  if (!data) return null;
  const images = [].concat(JSON.parse(data));
  if (images.length > 1)
    note(
      "image snapshot",
      images.map((p) => [p.Id, p.HasExited, path.basename(path.dirname(p.Path))]),
    );
  const app = currentImage(images, alive);
  if (!app) return null;
  assert.equal(hash(app.Path), hash(s.exe), "running image must match this checkout");
  s.generation = path.basename(path.dirname(app.Path));
  return app.Id;
}
function processes(s) {
  const candidates = JSON.parse(
    ps(
      `$ErrorActionPreference = 'Stop'
      $all = Get-CimInstance Win32_Process
      $members = @([int]$env:RG_TEST_PARENT)
      do {
        $kids = @($all | Where-Object {
          $_.ParentProcessId -in $members -and $_.ProcessId -notin $members
        } | Select-Object -ExpandProperty ProcessId)
        $members += $kids
      } while ($kids.Count)
      $out = @($all | Where-Object { $_.ProcessId -in $members } | ForEach-Object {
        [pscustomobject]@{
          pid = $_.ProcessId
          name = $_.Name
          parent = $_.ParentProcessId
          created = $_.CreationDate.ToUniversalTime().Ticks.ToString()
          readable = [bool]$_.CommandLine
          profile = ($_.Name -eq 'msedgewebview2.exe' -and $_.CommandLine -and $_.CommandLine.Contains($env:RG_WEBVIEW))
        }
      })
      ConvertTo-Json -InputObject $out -Compress`,
      { RG_TEST_PARENT: String(s.proc.pid), RG_WEBVIEW: s.profile },
    ),
  );
  return ownedProcesses(candidates, s.proc.pid);
}
async function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const p = srv.address().port;
      srv.close(() => resolve(p));
    });
  });
}
async function urlText(url, headers) {
  const resp = await fetch(url, { headers, redirect: "error", signal: AbortSignal.timeout(1200) });
  if (!resp.ok) throw Error("HTTP " + resp.status);
  return resp.text();
}
const live = new Set();
function note(...info) {
  console.log(stamp(), ...info);
}
async function attach(s, previous, timeout = 30000) {
  const start = Date.now();
  const remaining = () => left(start, timeout);
  const cdpUrl = "http://127.0.0.1:" + s.cdp;
  const target = await waitForView(
    "WebView " + s.side,
    async () => {
      if (s.closed) throw Error("closed " + s.code);
      const items = JSON.parse(await urlText(cdpUrl + "/json/list"));
      return items.find((x) => x.url === s.url + "/workspace.html" && x.id !== previous);
    },
    timeout,
    120,
  );
  const appId = pidFor(s);
  assert.ok(appId, "app pid " + s.side);
  const visibility = await waitForView(
    "native window " + s.side,
    () => children(appId).find((w) => w.visible && w.title.includes(s.tag)),
    remaining(),
  );
  global.checkDesktop("Tauri", visibility.h, appId, { tag: s.tag, hwnd: fmt(visibility.h) });
  for (const frame of children(appId, visibility.h, true).filter((w) => /Chrome|WebView/i.test(w.cls))) {
    global.checkDesktop("WebView2 child", frame.h, appId, {
      tag: s.tag,
      hwnd: fmt(frame.h),
      cls: frame.cls,
    });
  }
  const browser = await chromium.connectOverCDP(cdpUrl, { timeout: remaining() });
  const page = await waitForView(
    "workspace",
    () =>
      browser
        .contexts()
        .flatMap((c) => c.pages())
        .find((p) => p.url() === s.url + "/workspace.html"),
    remaining(),
  );
  await page.locator("#choose:enabled").waitFor({ timeout: remaining() });
  await page.waitForFunction(
    (tag) =>
      window.__TAURI__?.core?.invoke &&
      window.__RULEGRAPH_DEV_SUFFIX__?.includes(tag) &&
      document.querySelector("#choose")?.onclick,
    s.tag,
    { timeout: remaining(), polling: 50 },
  );
  await page.waitForFunction(
    async () => {
      await document.fonts.ready;
      return true;
    },
    null,
    { timeout: remaining(), polling: 50 },
  );
  page.setDefaultTimeout(3000);
  if (!previous) assert.equal(visibility.title, s.tag, "native taskbar title");
  assert.equal(await page.title(), visibility.title, "WebView and native titles agree");
  global.checkDesktop("WebView2 content", visibility.h, appId, {
    tag: s.tag,
    cdp: true,
    version: browser.version(),
    title: await page.title(),
  });
  Object.assign(s, {
    page,
    browser,
    pid: appId,
    handle: visibility.h,
    title: visibility.title,
    target: target.id,
    loadTime: Date.now() - start,
  });
  note("ready", s.tag, s.pid, fmt(visibility.h), s.url, "after", s.loadTime, "ms");
  return s;
}
function snapshot(s) {
  return {
    label: s.tag,
    title: s.title,
    launcher: s.proc.pid,
    pid: s.pid,
    hwnd: fmt(s.handle),
    port: Number(new URL(s.url).port),
    generation: s.generation,
    appStartedMs: s.startMs,
    version: s.browser.version(),
    webview: s.side + "/.harness/dev/webview",
  };
}
async function boot(side, tag) {
  assert.ok(["A", "B"].includes(side));
  const root = path.join(base, side);
  const profile = path.join(root, ".harness/dev/webview");
  const exe = path.join(root, ".harness/dev/target/debug/rulegraph-preview.exe");
  const s = {
    side,
    root,
    profile,
    exe,
    tag: "D02-" + side + "-" + tag,
    cdp: await freePort(),
    closed: false,
    buf: "",
  };
  assert.equal(pidFor(s), null, "preexisting app at " + root);
  // Seed only these disposable profiles. DPI, zoom shortcuts and shared
  // preferences have their own initial scales (including a missing file).
  if (!/^(share$|win-dpi\d+$|win-f05\.keys\d+$)/.test(tag)) {
    const config = path.join(root, ".harness/dev/appdata/config");
    fs.mkdirSync(config, { recursive: true });
    assert.equal(fs.realpathSync(config), config);
    const file = path.join(config, "app-zoom");
    if (!fs.existsSync(file)) fs.writeFileSync(file, "200", { flag: "wx" });
  }
  const started = Date.now();
  // Stop the actual launcher in the interruption scenario. The .cmd wrapper
  // checks for parent exit every 500ms, after a short batch may have finished.
  const interruptible = side === "A" && tag.startsWith("kill");
  if (interruptible) s.barrier = fs.mkdtempSync(path.join(base, "paused-"));
  const proc = spawn(
    interruptible ? process.execPath : "cmd.exe",
    interruptible ? ["src-tauri/dev.mjs", s.tag] : ["/d", "/c", "src-tauri\\dev.cmd", s.tag],
    {
      cwd: root,
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
      env: {
        ...testEnvironment(process.env, path.join(base, "data"), s.barrier),
        CARGO_BUILD_JOBS: "5",
        WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS:
          "--remote-debugging-port=" +
          s.cdp +
          " --remote-debugging-address=127.0.0.1 --disable-background-timer-throttling --disable-renderer-backgrounding --disable-backgrounding-occluded-windows",
      },
    },
  );
  s.proc = proc;
  live.add(s);
  const read = (b) => {
    const line = b.toString("utf8").replace(/\u001b\[[0-9;]*m/g, "");
    s.buf = (s.buf + line).slice(-3000);
    const m = s.buf.match(/(http:\/\/127\.0\.0\.1:\d+)\/workspace.html/);
    if (m) s.url = m[1];
  };
  proc.stdout.on("data", read);
  proc.stderr.on("data", read);
  s.exit = new Promise((res) =>
    proc.once("exit", (code, signal) => {
      s.closed = true;
      s.code = code;
      s.signal = signal;
      res(code);
    }),
  );
  note("start", s.tag, proc.pid);
  try {
    await wait("dev url", () => s.url, left(started, 30000));
    await attach(s, null, left(started, 30000));
    s.startMs = Date.now() - started;
    return s;
  } catch (e) {
    note("startup diagnostic", s.buf.slice(-1300));
    throw e;
  }
}
function checkedDialog(s) {
  return children(s.pid).find(
    (w) => w.visible && w.cls === "#32770" && w.title === "Z3 Rulebook 데이터 폴더 열기",
  );
}
// Releasing the native picker and displaying the folder are separate clocks.
// Don't interrupt another shell operation while targeting an ID publication.
async function watchPicker(handle, submitted) {
  try {
    while (Date.now() - submitted <= 10000) {
      const state = waitThread(handle, 0);
      if (state === 0) return Date.now() - submitted;
      if (state !== 258) break;
      await delay(25);
    }
    return null;
  } finally {
    closeThread(handle);
  }
}

async function selectFolder(s, dir, inspect = false, waitForLoad = true) {
  assert.equal(pidFor(s), s.pid);
  assert.ok(dir.startsWith(path.join(base, "data") + path.sep));
  await s.page.locator("#choose").click({ noWaitAfter: true });
  const dialog = await wait("folder dialog", () => checkedDialog(s), 3500);
  global.checkDesktop("folder picker", dialog.h, s.pid, { tag: s.tag, hwnd: fmt(dialog.h) });
  const elements = await wait("folder edit", () => {
    const list = children(s.pid, dialog.h, true);
    return list.some((e) => e.cls === "Edit" && e.visible && e.enabled) ? list : false;
  });
  if (inspect)
    note(
      "dialog",
      elements
        .filter((el) => el.visible)
        .map((x) => x.cls + ":" + x.id)
        .join(" "),
    );
  const edit = elements.find(
    (el) => el.visible && el.enabled && el.cls === "Edit" && [1152, 1001].includes(el.id),
  );
  const confirm = elements.find((el) => el.cls === "Button" && el.id === 1 && el.visible);
  assert.ok(edit && confirm, "folder picker controls");
  global.checkDesktop("picker edit", edit.h, s.pid, { tag: s.tag });
  global.checkDesktop("picker confirm", confirm.h, s.pid, { tag: s.tag });
  const result = Buffer.alloc(8);
  assert.ok(setText(edit.h, 0xc, 0, dir, 2, 1500, result) && result.readUInt32LE(0), "folder text");
  await delay(55);
  const pid = [0];
  const threadId = getPid(dialog.h, pid);
  assert.equal(pid[0], s.pid);
  const picker = openThread(0x00100000, 0, threadId);
  assert.ok(picker, "picker thread handle");
  const submitted = Date.now();
  s.pickerRelease = watchPicker(picker, submitted);
  assert.ok(post(confirm.h, 0xf5, 0, 0), "select folder");
  if (!waitForLoad) return;
  await wait("folder accepted", () => !checkedDialog(s), 3000);
  const check = (name) =>
    !document.querySelector("#choose").disabled && document.querySelector("#folder").textContent === name;
  try {
    await s.page.waitForFunction(check, path.basename(dir), {
      timeout: Math.max(1, 3000 - (Date.now() - submitted)),
      polling: 35,
    });
  } catch (error) {
    s.delayed = await s.page.evaluate(() => ({
      busy: document.querySelector("#choose").disabled,
      status: document.querySelector("#status").textContent,
      folder: document.querySelector("#folder").textContent,
    }));
    note("3s exceeded; diagnostic observation only", s.delayed);
    await s.page.waitForFunction(check, path.basename(dir), { timeout: 12000, polling: 55 });
  }
  const elapsed = Date.now() - submitted;
  const released = await s.pickerRelease;
  note(s.tag, "folder display / picker release (ms)", elapsed, released);
  assert.ok(elapsed <= 3000, "folder update exceeded 3 seconds");
  assert.ok(released !== null && released <= 10000, "picker cleanup exceeded 10 seconds");
  return elapsed;
}
async function stop(s, kill = false, remaining, beforeClose) {
  if (!s || !live.has(s)) return;
  // Disconnect our CDP transport. The actual app must still be running.
  if (!beforeClose && s.browser?.isConnected()) await s.browser.close();
  if (!s.closed) {
    if (kill) {
      s.stopAt = Date.now();
      assert.ok(s.proc.kill("SIGKILL"));
    } else {
      const pid = pidFor(s);
      if (pid) {
        const dlg = checkedDialog({ pid });
        if (dlg) post(dlg.h, 0x10, 0, 0);
        await delay(80);
        const own = children(pid).find(
          (w) => (!s.handle || fmt(w.h) === fmt(s.handle)) && w.title.includes(s.tag) && w.visible,
        );
        if (own) {
          // The pending-edit case needs CDP up to the last keystroke. Resolve
          // the launcher PID and dialog first, outside its 300 ms interval.
          if (beforeClose) await beforeClose();
          global.checkDesktop("close", own.h, pid, { tag: s.tag });
          s.stopAt = Date.now();
          assert.ok(post(own.h, 0x10, 0, 0), "WM_CLOSE");
          if (beforeClose && s.browser?.isConnected()) await s.browser.close();
        }
      }
    }
  }
  try {
    await wait("launcher exit", () => s.closed, 10000, 55);
    if (s.pid) await wait("app exit", () => !alive(s.pid), 2000);
    if (!kill) assert.equal(s.code, 0, "exit status " + s.tag);
    note("stop", s.tag, kill ? "planned interruption" : s.code, Date.now() - s.stopAt);
    live.delete(s);
  } catch (error) {
    // Snapshot before cleanup can destroy the evidence of which process waited.
    if (remaining) note("stop failed", s.tag, {
      elapsed: Date.now() - s.stopAt,
      launcher: s.proc.pid,
      app: s.pid,
      launcherExited: s.closed,
      stillRunning: remaining(),
    });
    throw error;
  } finally {
    if (!s.closed) s.proc.kill("SIGKILL");
    if (s.browser?.isConnected()) await s.browser.close().catch(() => {});
  }
}
async function cleanup() {
  for (const s of [...live]) {
    try {
      await stop(s);
    } catch (e) {
      note("cleanup", e.message);
      if (!s.closed) s.proc.kill("SIGKILL");
    }
  }
}
async function checkWorkspaceSearch(page) {
  const nodes = page.locator("#rg-lib [data-list]");
  const before = await nodes.count();
  assert.equal(await page.locator("#find, #library input[type=search]").count(), 0);
  await page.keyboard.press("Control+f");
  const field = page.locator('#command-palette[data-mode="find"] #palette-query');
  await field.fill("증기");
  assert.equal(await field.inputValue(), "증기");
  assert.equal(await nodes.count(), before);
  await field.press("Escape");
  await page.locator("#command-palette:not([data-open])").waitFor({state:"attached"});
  assert.equal(await page.locator("#palette-query").inputValue(), "");
}
async function state(s) {
  return s.page.evaluate(() => ({
    folder: document.querySelector("#folder").textContent,
    summary: document.querySelector("#summary").textContent,
    zoom: window.devicePixelRatio,
    saved: localStorage.getItem("rulegraph.preview.appZoom.v1"),
    load: performance.timeOrigin,
    active: document.querySelector(".rg-active")?.dataset.el,
    warn: !document.querySelector("#warnings").hidden,
    nodes: [...document.querySelectorAll(".rg-vertex")].map((n) => [
      n.dataset.el,
      n.style.left,
      n.style.top,
    ]),
    camera: document.querySelector("#rg-world").style.transform,
    query: document.querySelector("#palette-query").value,
    folded: [...document.querySelectorAll('#rg-lib [data-group][aria-expanded="false"]')].map(el=>el.dataset.group),
  }));
}
function fixture(n, example = "발전 설비 예시") {
  const dir = path.join(base, "data", n);
  assert.ok(!fs.existsSync(dir));
  fs.cpSync(path.join(base, "B/docs/examples", example), dir, { recursive: true, errorOnExist: true });
  return dir;
}
module.exports = {
  base,
  assertPeerWindow,
  boot,
  attach,
  checkedDialog,
  post,
  watchPicker,
  openThread,
  getPid,
  children,
  cleanup,
  processes,
  stop,
  alive,
  wait,
  waitForView,
  ps,
  selectFolder,
  state,
  checkWorkspaceSearch,
  snapshot,
  note,
  fmt,
  hash,
  stamp,
  fixture,
  urlText,
  live,
};
