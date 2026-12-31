---
name: sweep
description: Periodic maintenance sweep hub. Dispatches to /sweep-worktrees, /sweep-branches, /sweep-plans, /sweep-tests, /sweep-shell-snapshots, /sweep-issues.
user-invocable: true
model: sonnet
---

A flagless run deletes.
`--apply` is its synonym and `--dry-run` previews.

## Procedure

SW-1. Invoke `/sweep-worktrees`.
SW-2. Invoke `/sweep-branches`.
   When its stdout has `WORKTREE-LOCKED:` lines, write them verbatim to a file and run the command below.
   `node "$AGENTS_MAIN_ROOT/skills/sweep/scripts/sweep-driver.js" --at start --session <session-id> --input <file>`
SW-3. Invoke `/sweep-plans`.
SW-4. Invoke `/sweep-tests`.
SW-5. Invoke `/sweep-shell-snapshots`.
SW-6. Invoke `/sweep-issues` last.

## Rules

- Continue the chain when a sub-skill or the SW-2 command fails.
- Forward `--light`, `--survey-only`, `--deep-count N`, and `--store-dir DIR` to `/sweep-issues` only.
- Forward every other user flag, `--dry-run` included, verbatim to each sub-skill, except the two below.
- Never pass `--force` to a sub-skill.
- Never add or forward `--include-plan-and-user-requested`.
  - It is for a direct `/sweep-plans` run only.
