# GameRules_Project

**게임 데이터 작성 요청을 받으면 [AI용 데이터 작성 안내](docs/ai-data-guide.md)를 가장 먼저 읽는다.** Rulegraph 또는 Z3 Rulebook에서 쓸 데이터를 만들거나, 기획서·표를 변환하거나, 노드·명제·설명을 수정하는 작업에 적용한다. 예시를 복사하거나 파일을 만들기 전에 이 안내와 대상 폴더의 기존 ID를 확인한다. CLI로만 접근할 수 있으면 `gamerules help data --json`의 `markdown`을 읽는다.

## Project development

- Read `harness.toml` and the task contract, if supplied. Confirm the scope and acceptance criteria. Preserve unrelated changes.
- Before implementing features or fixes, write or extend unit tests, register them in `tests/ci/cases.toml`, and confirm the expected failure.
- Run full CI only after the user approves the implementation.
- For CI and other long checks in Codex, use [one blocking `functions.exec` cell](tests/ci/wait.mjs) including its first line. Wait inside the cell, then read the final result. If the cell yields, resume it with one long wait. Do not poll status or logs.
- Run project harness commands through `uv run --locked harness` from the project root. Run `uv run --locked harness verify` after edits. Report failed checks and any unverified criteria. Never weaken a check to finish a task.
- The Z3 demos intentionally include failures. Preserve exit codes 0 for pass, 1 for a counterexample or conflict, and 2 for an unknown solver result. Check the evidence as well as the exit code.
- Keep routine verification windowless. The harness runs Python/Z3, Ruff, Rust with Tauri MockRuntime, and Vitest with jsdom and mockIPC. Set up frontend test dependencies with `npm.cmd --prefix tests/frontend ci --ignore-scripts` when needed. Keep build outputs under `.harness/`.
- On Windows, `.\tests\background.ps1` runs the harness in a hidden process and reports a per-run result path. Read the completed JSON before declaring success. Use `-Wait` for a blocking check with the harness exit code.
- Keep the user's desktop free of test windows. All real-app automation runs on a new, inactive Win32 Desktop through the project runner. Never switch the input desktop, inject global input or fall back to the user's desktop. If isolation is unavailable, report BLOCKED. Run `uv run --locked python -m tests.ci.run` for CI including the three native worktree cases. Keep normal harness verification windowless. Only an explicitly requested visual demo may appear on the user's desktop.
- Keep credentials, raw prompts and model transcripts out of artifacts. Use a separate read-only review session for high-risk changes.
- Before finishing or archiving, update the primary checkout’s [progress records](docs/desktop-system.md#개발-진척도-관리) (`TODO`, `DONE`, `TIMELINE`).

## Merging into local `main`

- Every session and worktree must use `git jenkins-merge <branch>` from a clean `main` worktree for every merge into local `main`, including fast-forwards.
- Commit changes on a work branch. Never use plain `git merge`, direct commits, or other commands to update `main`. Never disable the hook or supply an approval manually.
- If the command or Jenkins is unavailable, CI fails or is blocked, or a conflict occurs, leave `main` unchanged. Resolve the issue on the work branch or restore Jenkins, then retry `git jenkins-merge <branch>`. See [D09](docs/D09.md).
