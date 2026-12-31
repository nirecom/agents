---
name: worktree-start
description: Set up a git worktree for a parallel-session task and copy required gitignored state
user-invocable: false
---

**Personal config:** `WORKTREE_BASE_DIR` (e.g. `D:\src\worktrees`) is one base for every repo; unset, each repo uses its own `<repo>/.claude/worktrees`.

## Procedure

Read `rules/branch.md` and `rules/worktree.md` before WS-1.
Read `rules/ops.md` before removing any directory or worktree a path collision tempts you to remove.

- WS-1: run this in the target repository, and follow what each call prints: `node "$AGENTS_MAIN_ROOT/skills/worktree-start/scripts/worktree-start-driver.js" --at fit --session <session-id>`
  - Pass `--headless <label>` instead of `--session` when no workflow session hosts this run.
  - Pass both when a subagent or fork runs it and cannot reach the user.
  - Run the printed `git worktree add` alone, unchanged; `enforce-worktree.js` allows no other form.
- WS-7: the `worktree-copy` worker runs per `skills/_shared/worker-dispatch.md`.
  - Payload: `worktree_path`, `branch`, `artifact_dir`, `session_id`; the driver publishes it.
  - Pass its result to the driver: `status: complete`, `status: partial` or `status: failed`.
  - The driver follows the `GATE_ACTION` of `skills/_shared/confirm-plan.md` CPA-3; `--headless` skips the gate.
  - On its `ask`, call AskUserQuestion with `metadata.source=worktree-start.copy-complete` or `metadata.source=worktree-start.copy-partial`.
- WS-8: call the native `EnterWorktree` tool with the printed `WORKTREE_PATH`, per `skills/_shared/worktree-transition.md`.
  - When the tool does not exist, tell the user to start a new session inside the worktree path, and stop.
  - Then report the worktree path, the branch, which gitignored state was copied, and whether the session entered the worktree.

## Rules

- Never write to `.env` files directly.
- Never copy production secrets (`.env.production`, cloud credentials, deploy keys) to a worktree.
- Never choose a task name or branch type yourself, and never ask the user for one: `scripts/derive-worktree-name.sh` owns both.
- Never write `WORKTREE_NOTES.md` or `.git/info/exclude` by hand; `bin/worktree-write-notes.js` owns them, and `/worktree-end` reads the notes.
