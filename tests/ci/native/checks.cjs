"use strict";
const {
  base,
  boot,
  attach,
  assertPeerWindow,
  children,
  cleanup,
  processes,
  stop,
  alive,
  wait,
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
} = require("./native.cjs");
const fs = require("node:fs"),
  path = require("node:path");
const { setTimeout: delay } = require("node:timers/promises");
const assert = require("node:assert/strict");
const { profiles, releaseEvidence } = require("./lifetime.cjs");
const { checkWebview } = require("./webview.cjs");
const { execFileSync } = require("node:child_process");
const ffi = require(path.join(base, "A/tests/frontend/node_modules/koffi"));
const kernel = ffi.load("kernel32.dll");
const openProc = kernel.func("void* __stdcall OpenProcess(uint32,int,uint32)");
const waitProc = kernel.func("uint32 __stdcall WaitForSingleObject(void*,uint32)");
const closeHandle = kernel.func("int __stdcall CloseHandle(void*)");
const { randomUUID } = require("node:crypto");
const run = String(Date.now());
const meta = {
  run,
  started: stamp(),
  os: require("node:os").release(),
  node: process.version,
  playwright: require(path.resolve("A/tests/frontend/node_modules/playwright-core/package.json")).version,
  checks: [],
  cleanup: [],
};
const git = (side, ...args) => {
  const invoke = (cmd) =>
    execFileSync("git", cmd, {
      cwd: path.join(base, side),
      encoding: "utf8",
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
    }).trim();
  if (args[0] === "status")
    return invoke(["diff", "--name-only", "HEAD"]) + invoke(["ls-files", "--others", "--exclude-standard"]);
  return invoke(args);
};

function save() {
  fs.writeFileSync(path.join(global.runFolder, "observations.json"), JSON.stringify(meta, null, 2));
}
function replaceFile(file, data) {
  const tmp = file + "." + randomUUID() + ".tmp";
  fs.writeFileSync(tmp, data, { flag: "wx" });
  fs.renameSync(tmp, file);
}
async function check(name, iteration, fn) {
  const row = {
    case: /^(WIN|F04_NATIVE)\./.test(name) ? name : "WIN_DEV." + name,
    attempt: iteration,
    started: stamp(),
    status: "BLOCKED",
  };
  meta.checks.push(row);
  save();
  try {
    await fn(row);
    checkWebview(global.runFolder);
    row.status = "PASS";
    note(name, iteration, "PASS");
  } catch (e) {
    row.status = "FAIL";
    // Playwright can also fail outside our wait loop. Keep the runtime cause first.
    let reason = e.message;
    try {
      checkWebview(global.runFolder);
    } catch (cause) {
      if (!reason.includes(cause.message)) reason = cause.message + " / " + reason;
    }
    row.failure = reason.slice(0, 500);
    throw e;
  } finally {
    row.finished = stamp();
    save();
  }
}
function reset(side) {
  const root = path.join(base, side);
  const folder = path.join(root, ".harness", "dev");
  assert.equal(fs.realpathSync(folder), folder);
  assert.equal(git(side, "rev-parse", "HEAD"), meta.commit);
  assert.equal(
    ps(
      "Get-Process -Name 'rulegraph-preview' -ErrorAction SilentlyContinue | Where-Object { $_.Path -and $_.Path.StartsWith($env:RG_NATIVE_PATH) } | Select-Object -ExpandProperty Id;exit 0",
      { RG_NATIVE_PATH: folder + path.sep },
    ),
    "",
  );
  const archive = path.join(root, ".harness", "prior-" + randomUUID());
  fs.mkdirSync(archive);
  for (const relative of ["webview", "appdata", "tmp"]) {
    const dir = path.join(folder, relative);
    if (fs.existsSync(dir)) {
      assert.equal(fs.realpathSync(dir), dir);
      fs.renameSync(dir, path.join(archive, relative));
    }
  }
}
function tree(s) {
  const list = processes(s);
  assert.ok(list.some((x) => x.name === "node.exe"));
  assert.ok(list.some((x) => x.name === "cargo-tauri.exe"));
  assert.ok(list.some((x) => x.pid === s.pid && x.name === "rulegraph-preview.exe"));
  const observed = list.filter((x) => x.name === "msedgewebview2.exe");
  const web = profiles(observed, alive);
  global.checkDesktop("process tree", null, process.pid, {
    tag: s.tag,
    pids: list.map((p) => p.pid),
    webviewPids: web.map((w) => w.pid),
    exitedWhileReading: observed.filter((p)=>!p.profile).map((p)=>p.pid),
  });
  for (const browser of web) {
    const hwnd = children(browser.pid)[0];
    if (hwnd)
      global.checkDesktop("WebView2 HWND", hwnd.h, browser.pid, {
        tag: s.tag,
        hwnd: fmt(hwnd.h),
        cls: hwnd.cls,
      });
  }
  return list;
}
const nonce = (s) => urlText(s.url + "/__rulegraph_dev_ready", { Connection: "close" });
async function startPair(label) {
  for (const side of ["A", "B"]) reset(side);
  const started = await Promise.allSettled([boot("A", label), boot("B", label)]);
  for (const entry of started) if (entry.status === "rejected") throw entry.reason;
  const [a, b] = started.map((x) => x.value);
  for (const s of [a, b]) {
    assert.ok(s.startMs <= 30000, "initial launch 30s");
    s.nonce = await nonce(s);
    s.tree = tree(s);
    s.apphash = hash(s.exe);
    s.owned = await s.page.evaluate(() => performance.timeOrigin);
    s.procID = s.tree.find(
      (p) => p.name === "node.exe" && (p.pid === s.proc.pid || p.parent === s.proc.pid),
    ).pid;
  }
  assert.notEqual(a.pid, b.pid);
  assert.notEqual(a.nonce, b.nonce);
  assert.notEqual(a.url, b.url);
  assert.ok(a.tree.every((x) => !b.tree.some((y) => x.pid === y.pid)));
  return [a, b];
}
async function assertPeer(s, prior) {
  assert.equal(await nonce(s), s.nonce);
  assert.ok(alive(s.pid) && alive(s.proc.pid) && alive(s.procID));
  assertPeerWindow(s);
  assert.equal(await s.page.title(),s.title,"peer WebView title changed");
  assert.equal(hash(s.exe), s.apphash);
  const result = await state(s);
  assert.deepEqual(result, prior, "peer state");
  return result;
}
async function end(s, kill = false, tracked, beforeClose) {
  const original = s.nonce ?? (await nonce(s));
  const list = tracked || tree(s);
  const owned = list.map((p) => ({ ...p, handle: openProc(0x00100000, 0, p.pid) }));
  const remaining = () => owned.filter((p) => p.handle && waitProc(p.handle, 0) !== 0);
  const started = Date.now();
  try {
    assert.ok(owned.every((p) => p.handle || !alive(p.pid)));
    await stop(s, kill, () => remaining().map((p) => [p.pid, p.name]), beforeClose);
    assert.ok(s.stopAt >= started, "app must still be running when the action starts");
    while (remaining().length && Date.now() - s.stopAt < 10000) await delay(25);
    const stillRunning = remaining().map((p) => [p.pid, p.name]);
    const evidence = await releaseEvidence(stillRunning, s.stopAt, original, () => nonce(s));
    const release = {
      side: s.tag,
      plannedKill: kill,
      ...evidence,
      setupMs: s.stopAt - started,
      pids: list.map((p) => p.pid),
      webviews: list.filter((p) => p.name === "msedgewebview2.exe").length,
      serverClosed: evidence.server !== "unverified",
      remaining: stillRunning.length,
      stillRunning,
      processHandles: owned.filter((p) => p.handle).length,
    };
    meta.cleanup.push(release);
    save();
    assert.deepEqual(release.stillRunning, []);
    assert.ok(release.elapsed <= 10000);
    return release;
  } finally {
    for (const p of owned) if (p.handle) closeHandle(p.handle);
  }
}
async function pairDone(a, b) {
  await end(a);
  await end(b);
}
async function selectNode(s) {
  await s.page.locator("[data-list=t]").click();
  await s.page.locator("[data-el=t].rg-active").waitFor();
  assert.equal((await state(s)).summary, "Z3 · 제약 위반 1건");
}
async function changeLayout(s) {
  const p = s.page;
  const old = await state(s);
  const r = await p.locator("[data-el=t]").boundingBox();
  const cx = r.x + r.width / 2,
    cy = r.y + r.height / 2;
  await p.mouse.move(cx, cy);
  await p.mouse.down();
  await p.mouse.move(cx + 34, cy + 19, { steps: 6 });
  await p.mouse.up();
  await wait("drag", async () => JSON.stringify((await state(s)).nodes) !== JSON.stringify(old.nodes));
  await checkWorkspaceSearch(p);
  await p.locator("[data-camera=in]").click();
  await wait("camera zoom", async () => (await state(s)).camera !== old.camera);
}
async function openPair(a, b, folder) {
  await selectFolder(a, folder);
  await selectFolder(b, folder);
  await selectNode(a);
  await selectNode(b);
  await changeLayout(b);
  return state(b);
}
async function scenario(name, func, repetitions = 3) {
  meta.commit = git("A", "rev-parse", "HEAD");
  assert.equal(meta.commit, git("B", "rev-parse", "HEAD"));
  assert.equal(git("A", "status", "--porcelain"), "");
  assert.equal(git("B", "status", "--porcelain"), "");
  meta.scenario = name;

  try {
    await func();
    assert.equal(meta.checks.length, repetitions);
    assert.ok(meta.checks.every((x) => x.status === "PASS"));
    assert.equal(live.size, 0);
    assert.equal(git("A", "status", "--porcelain"), "");
    assert.equal(git("B", "status", "--porcelain"), "");
    meta.status = "PASS";
  } catch (err) {
    meta.status = "FAIL";
    note(err.stack?.slice(0, 900));
    for (const s of live) {
      note(s.tag, s.buf.slice(-450));
      if (s.page && !s.page.isClosed()) note(await state(s).catch(() => {}));
    }
    meta.failure = err.message.slice(0, 440);
    process.exitCode = 1;
  } finally {
    await cleanup();
    meta.finished = stamp();
    save();
  }
}
module.exports = {
  scenario,
  meta,
  run,
  check,
  startPair,
  reset,
  pairDone,
  end,
  openPair,
  tree,
  assertPeer,
  selectNode,
  replaceFile,
  nonce,
};
