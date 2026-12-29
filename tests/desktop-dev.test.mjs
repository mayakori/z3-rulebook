// Run with node --test tests/desktop-dev.test.mjs. Never spawn cargo or a webview.
import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import test from "node:test";
import { lockWorktree, serve } from "../src-tauri/dev.mjs";

const root = resolve(import.meta.dirname, "..");

test("worktree isolation and full reload on JS, CSS and HTML saves", { timeout: 15000 }, async (t) => {
  const parent = resolve(root, ".harness");
  await mkdir(parent, { recursive: true });
  const work = await mkdtemp(resolve(parent, "dev-test-"));
  const src = resolve(work, "src");
  const otherWork = resolve(work, "second");
  const otherSrc = resolve(otherWork, "src");
  const base = JSON.parse(await readFile(resolve(root, "src-tauri/tauri.conf.json"), "utf8"));
  const csp = base.app.security.csp;
  const lock = await lockWorktree(work);
  const servers = [];
  let ws, peer;
  t.after(async () => {
    ws?.close();
    peer?.close();
    lock.close();
    await Promise.all(servers.map((s) => s.server.close()));
    await rm(work, { recursive: true, force: true });
  });
  await assert.rejects(lockWorktree(work), /WORKTREE_IN_USE/);
  await mkdir(src);
  await mkdir(otherSrc, { recursive: true });
  await writeFile(resolve(otherSrc, "app.js"), "");
  const files = ["app.js", "app.css", "workspace.html"];
  for (const file of files) await writeFile(resolve(src, file), "");
  servers.push(await serve(src, work, csp));
  servers.push(await serve(otherSrc, otherWork, csp));
  const [{ server, devUrl, config }, other] = servers;
  assert.notEqual(devUrl, other.devUrl);
  assert.notEqual(config.identifier, other.config.identifier);
  assert.notEqual(server.config.cacheDir, other.server.config.cacheDir);
  assert.equal(config.build.devUrl, devUrl);
  assert.equal(new URL(devUrl).hostname, "127.0.0.1");
  assert.equal(base.build.devUrl, undefined);
  const page = await fetch(devUrl + "/workspace.html");
  assert.equal(page.headers.get("content-security-policy"), config.app.security.devCsp);
  assert.match(await page.text(), /@vite\/client/);
  const socketUrl = devUrl.replace("http:", "ws:");
  assert.ok(config.app.security.devCsp.includes(socketUrl));
  assert.ok(!csp.includes(socketUrl));
  ws = new WebSocket(socketUrl + "/?token=" + server.config.webSocketToken, "vite-hmr");
  const [ready] = await once(ws, "message");
  assert.equal(JSON.parse(ready.data).type, "connected");
  const peerUrl = other.devUrl.replace("http:", "ws:");
  peer = new WebSocket(peerUrl + "/?token=" + other.server.config.webSocketToken, "vite-hmr");
  await once(peer, "message");
  const peerChanges = [];
  peer.addEventListener("message", (e) => peerChanges.push(JSON.parse(e.data).type));
  for (const file of files) {
    const next = once(ws, "message");
    await writeFile(resolve(src, file), "/* changed */");
    const [event] = await next;
    assert.deepEqual(JSON.parse(event.data), { type: "full-reload", path: "*" });
  }
  const next = once(peer, "message");
  await writeFile(resolve(otherSrc, "app.js"), "/* B */");
  await next;
  assert.deepEqual(peerChanges, ["full-reload"]);
});
