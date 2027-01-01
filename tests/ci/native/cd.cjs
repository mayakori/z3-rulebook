"use strict";
// Only entry.cjs can supply the private desktop guard. No CDP or input injection.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { spawn, spawnSync } = require("node:child_process");
const { randomUUID } = require("node:crypto");
const { performance } = require("node:perf_hooks");
const { base, children, post, wait } = require("./native.cjs");
const read = p => JSON.parse(fs.readFileSync(p, "utf8"));

async function smoke(row) {
  const { folder, portable, restore } = read(path.join(base, "run.json"));
  const env = { ...process.env };
  for (const key of Object.keys(env)) {
    if (/^(LOCALAPPDATA$|RULEGRAPH_|WEBVIEW2_)/i.test(key)) delete env[key];
  }
  env.LOCALAPPDATA = fs.mkdtempSync(path.join(base, "profile-"));
  if (!portable) env.WEBVIEW2_USER_DATA_FOLDER = fs.mkdtempSync(path.join(base, "webview-"));
  const data = path.join(base, "예제 (A & B)");
  const profile = path.join(portable ? path.join(folder, "Data") : env.LOCALAPPDATA, "GameRules");
  const start = performance.now();
  const app = spawn(path.join(folder, "rulegraph-preview.exe"),
    restore ? [] : ["--open-folder", data], { cwd: folder, env, stdio: "ignore" });
  const exited = new Promise(resolve => app.once("exit", resolve));
  const dir = path.join(env.LOCALAPPDATA, "GameRules", "control-v2");
  const meta = await wait("session ready", () => fs.readdirSync(dir)
    .filter(f => f.endsWith(".json")).map(f => read(path.join(dir, f)))
    .find(m => m.pid === app.pid), 30000);
  assert.equal(meta.meta.mode, "prod");
  const main = await wait("main window", () => children(app.pid)
    .find(w => w.visible && w.enabled && /Rulegraph|Z3 Rulebook/.test(w.title)), 3000);
  global.checkDesktop("Tauri", main.h, app.pid);
  const view = await wait("WebView2", () => children(app.pid, main.h, true)
    .find(w => /Chrome|WebView/i.test(w.cls)), 3000);
  global.checkDesktop("WebView2 child", view.h, app.pid);
  const { sessionId } = meta;
  const result = spawnSync(path.join(folder, "gamerules.exe"), ["call", "--stdin"], {
    env, cwd: folder, windowsHide: true, encoding: "utf8", timeout: 10000,
    input: JSON.stringify({ v: 2, command: "app.state", requestId: randomUUID(), sessionId, args: {} }) + "\n"
  });
  assert.equal(result.status, 0);
  const state = JSON.parse(result.stdout);
  assert.equal(state.sessionId, sessionId);
  assert.ok(state.result.project);
  const saved = read(path.join(profile, "sessions.json")).open.find(x => x.key === sessionId);
  assert.equal(fs.realpathSync.native(saved.folder.path), fs.realpathSync.native(data));
  if (portable) assert.ok(fs.readdirSync(path.join(folder, "Data", "WebView2")).length);
  row.readyMs = performance.now() - start;
  const closing = performance.now();
  global.checkDesktop("close", main.h, app.pid);
  assert.ok(post(main.h, 0x10, 0, 0));
  await wait("normal exit", () => app.exitCode !== null, 10000, 20);
  assert.equal(await exited, 0);
  row.closeMs = performance.now() - closing;
  assert.ok(!fs.existsSync(path.join(profile, sessionId + ".running")));
  row.status = "PASS";
}
const row = { status: "FAIL" };
smoke(row).catch(err => {
  console.log(err.stack?.slice(0, 800));
  process.exitCode = 1;
}).finally(() => {
  fs.writeFileSync(path.join(global.runFolder, "smoke.json"), JSON.stringify(row));
  if (row.status !== "PASS") process.exit(1);
});
