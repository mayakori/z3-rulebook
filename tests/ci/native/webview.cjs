"use strict";

const fs = require("node:fs");
const path = require("node:path");
const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;

function checkWebview(dir) {
  const file = path.join(dir, "webview-error.json");
  if (!fs.existsSync(file)) return;
  const { pid, hresult } = JSON.parse(fs.readFileSync(file, "utf8"));
  const host = Number.isSafeInteger(pid) && pid > 0 ? pid : "unknown";
  const code = typeof hresult === "string" && /^0x[\da-f]{8}$/i.test(hresult)
    ? hresult : "unknown";
  throw Error(`WebView creation failed (PID ${host}, HRESULT ${code})`);
}

// A shared WebView2 profile exposes both windows through the same CDP port.
// Wait for the session registry, as page creation order can differ from PID order.
async function ownedPages(views, pids, dir, sessionId) {
  const byPid = new Map();
  for (const page of views) {
    const id = await sessionId(page);
    if (typeof id !== "string" || !uuid.test(id)) continue;
    const file = path.join(dir, id + ".json");
    if (!fs.existsSync(file)) continue;
    const owner = JSON.parse(fs.readFileSync(file, "utf8"));
    if (owner.sessionId !== id || byPid.has(owner.pid)) return;
    byPid.set(owner.pid, page);
  }
  if (pids.every(pid => byPid.has(pid))) return pids.map(pid => byPid.get(pid));
}

module.exports = { checkWebview, ownedPages };
