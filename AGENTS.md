# GameRules_Project

- Read `harness.toml` and the task contract, if supplied. Confirm the scope and acceptance criteria. Preserve unrelated changes.
- Run project harness commands through `uv run --locked harness` from the project root. Run `uv run --locked harness verify` after edits. Report failed checks and any unverified criteria. Never weaken a check to finish a task.
- The Z3 demos intentionally include failures. Preserve exit codes 0 for pass, 1 for a counterexample or conflict, and 2 for an unknown solver result. Check the evidence as well as the exit code.
- Keep routine verification windowless. The harness runs Python/Z3, Ruff, Rust with Tauri MockRuntime, and Vitest with jsdom and mockIPC. Set up frontend test dependencies with `npm.cmd --prefix tests/frontend ci --ignore-scripts` when needed. Keep build outputs under `.harness/`.
- On Windows, `.\tests\background.ps1` runs the harness in a hidden process and reports a per-run result path. Read the completed JSON before declaring success. Use `-Wait` for a blocking check with the harness exit code.
- Keep the user's desktop free of test windows. Do not launch Rulegraph, a headed browser, native UI automation or comparison demos for routine verification. Use a separate interactive runner for native E2E, or run it on this desktop only on an explicit request. Report which native behaviors were not tested.
- Keep credentials, raw prompts and model transcripts out of artifacts. Use a separate read-only review session for high-risk changes.
