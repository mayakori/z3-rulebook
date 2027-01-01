// @exec: {"yield_time_ms": 4500000}
// Paste this whole cell into Codex functions.exec at the worktree root.
// For a different long-running check, change only cmd and, if needed, workdir.
let result = await tools.exec_command({
  cmd: "uv run --locked python -m tests.ci.run",
  yield_time_ms: 30000,
  max_output_tokens: 2000,
});
let output = "";
for (;;) {
  output += result.output;
  // Keep the CI evidence path at the start and the final diagnostics at the end.
  if (output.length > 4000) output = output.slice(0, 1000) + "\n…\n" + output.slice(-2950);
  if (result.session_id == null) break;
  result = await tools.write_stdin({
    session_id: result.session_id,
    chars: "",
    yield_time_ms: 300000,
    max_output_tokens: 2000,
  });
}
text({ exit_code: result.exit_code, output });
