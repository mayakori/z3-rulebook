"use strict";
const assert = require("node:assert/strict");

function profiles(web, alive) {
  const verified = [];
  for (const proc of web) {
    if (!proc.profile) {
      // WMI can lose CommandLine while a short-lived renderer exits.
      // Never discard an explicit mismatch or a live, unverified PID.
      assert.ok(
        proc.readable === false && !alive(proc.pid),
        "unverified WebView2 profile for PID " + proc.pid,
      );
    } else if (alive(proc.pid)) {
      verified.push(proc);
    }
  }
  assert.ok(verified.length, "no live WebView2 profile");
  return verified;
}

function currentImage(images, alive) {
  const live = images.filter((p) => p.HasExited !== true || alive(p.Id));
  assert.ok(live.length <= 1, "duplicate dev process " + live.map((p) => p.Id).join(","));
  return live[0] ?? null;
}

function left(start, budget, now = Date.now()) {
  const remainder = start + budget - now;
  assert.ok(remainder > 0, "no startup time remaining");
  return remainder;
}

// Only evaluate this after all process handles for the original server are signaled.
async function serverRelease(original, read) {
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
  assert.match(original, uuid, "missing initial Rulegraph server identity");
  let current;
  try {
    current = await read();
  } catch (error) {
    if (error.cause?.code === "ECONNREFUSED") return "closed";
    throw error;
  }
  assert.match(current, uuid, "unidentified listener on the released port");
  assert.notEqual(current, original, "original dev server is still responding");
  return "reused";
}

async function releaseEvidence(remaining, stopAt, original, read, now = Date.now) {
  // The original Vite host is among the tracked processes. A subsequent
  // listener can take time to answer even though that host already exited.
  const sampled = now();
  const elapsed = sampled - stopAt;
  if (remaining.length) return { elapsed, server: "unverified", serverCheckMs: 0 };
  const server = await serverRelease(original, read);
  return { elapsed, server, serverCheckMs: now() - sampled };
}

function remoteDriveCount(mask, type) {
  if (!mask) return null;
  let count = 0;
  for (let i = 0; i < 26; i++) {
    if (!(mask & (1 << i))) continue;
    const kind = type(String.fromCharCode(65 + i) + ":\\");
    if (kind === 4) count++; // DRIVE_REMOTE
    else if (![2, 3, 5, 6].includes(kind)) return null;
  }
  return count;
}

function spawnInstalled(spawn, exe, cwd, env) {
  // Process lifetimes are checked by Win32 handles and the desktop job. A
  // vanished window must not keep the automation event loop alive on error.
  const child = spawn(exe, [], { cwd, env, windowsHide: true, stdio: "ignore" });
  child.unref();
  return child;
}

async function withInstalledHosts(run, closeWindow, closeHandle) {
  const tracked = [], failures = [];
  try {
    await run(tracked);
  } catch (error) {
    failures.push(error);
  }
  // A failed owner check must stop that WM_CLOSE, not prevent CDP disconnect
  // or cleanup of the other hosts. Preserve the scenario's original failure.
  for (const host of tracked) {
    try {
      if (host.browser?.isConnected()) await host.browser.close();
    } catch (error) {
      failures.push(error);
    }
    try {
      closeWindow(host);
    } catch (error) {
      failures.push(error);
    } finally {
      try {
        closeHandle(host.processHandle);
      } catch (error) {
        failures.push(error);
      }
    }
  }
  if (failures.length === 1) throw failures[0];
  if (failures.length) throw new AggregateError(failures, failures.map((e) => e.message).join(" / "));
}

module.exports = { profiles, currentImage, left, serverRelease, releaseEvidence, remoteDriveCount, spawnInstalled, withInstalledHosts };
