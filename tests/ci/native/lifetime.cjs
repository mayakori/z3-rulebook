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

module.exports = { profiles, currentImage, left };
