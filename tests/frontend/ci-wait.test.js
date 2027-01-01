import assert from "node:assert/strict";
import { runInNewContext } from "node:vm";
import { test } from "vitest";
import source from "../ci/wait.mjs?raw";

// Run the actual Codex cell with fake tool responses. No shell or app is started.
async function simulate(results) {
  const first = source.split("\n")[0];
  assert.ok(JSON.parse(first.replace("// @exec: ", "")).yield_time_ms >= 3_600_000);
  let starts = 0;
  let active;
  const messages = [];
  function next() {
    const result = results.shift();
    assert.ok(result, "extra tool call");
    active = result.session_id;
    return result;
  }
  const tools = {
    async exec_command({ cmd, yield_time_ms }) {
      assert.equal(++starts, 1);
      assert.equal(cmd, "uv run --locked python -m tests.ci.run");
      assert.equal(yield_time_ms, 30_000);
      return next();
    },
    async write_stdin({ session_id, chars, yield_time_ms }) {
      assert.equal(session_id, active);
      assert.equal(chars, "");
      assert.equal(yield_time_ms, 300_000);
      assert.equal(messages.length, 0);
      return next();
    },
  };
  await runInNewContext("(async () => {\n" + source + "\n})()", {
    tools, text: value => messages.push(value),
  });
  assert.equal(starts, 1);
  assert.equal(results.length, 0);
  assert.equal(messages.length, 1);
  return messages[0];
}

test("CI waits in one cell and keeps the final exit code", async () => {
  for (const exit_code of [0, 1, 2]) {
    const result = await simulate([
      { session_id: 17, output: "start " },
      { session_id: 17, output: "" },
      { session_id: 17, output: "still working " },
      { exit_code, output: "done" },
    ]);
    assert.equal(result.exit_code, exit_code);
    assert.equal(result.output, "start still working done");
  }
});

test("CI returns immediately on completion and bounds long diagnostics", async () => {
  const report = "CI FAIL / release FAIL / .harness/ci/run/evidence.json\n";
  const result = await simulate([{ exit_code: 1, output: report + "x".repeat(12000) + "failure" }]);
  assert.equal(result.exit_code, 1);
  assert.ok(result.output.startsWith(report));
  assert.ok(result.output.length <= 4000);
  assert.ok(result.output.endsWith("failure"));
});
