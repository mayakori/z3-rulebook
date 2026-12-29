"use strict";
const assert = require("node:assert/strict");

// Win32_Process.ParentProcessId may refer to a new owner after PID reuse.
// Compare UTC creation ticks on every edge, before opening any wait handles.
module.exports = function ownedProcesses(candidates, launcher) {
  const byPid = new Map(candidates.map((p) => [p.pid, p]));
  assert.equal(byPid.size, candidates.length, "ambiguous process snapshot");
  assert.ok(byPid.has(launcher), "missing test launcher");
  const created = (p) => {
    assert.match(p.created, /^[1-9]\d*$/, "missing process creation time");
    return BigInt(p.created);
  };
  const owned = new Set([launcher]);
  for (const pid of owned) {
    const start = created(byPid.get(pid));
    for (const child of candidates) {
      if (child.parent === pid && created(child) >= start) owned.add(child.pid);
    }
  }
  return candidates.filter((p) => owned.has(p.pid));
};
