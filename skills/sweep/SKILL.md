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
   When its stdout has no `WORKTREE-LOCKED` line, skip SW-2a–SW-2d.
SW-2a. Run `echo "<<WORKFLOW_ENFORCE_WORKTREE_OFF: sweep hub — SW-2b/SW-2c worktree-remove/branch-delete fallback>>"`.
SW-2b. Run `bash "$AGENTS_MAIN_ROOT/bin/main-worktree-root"` as its own call.
   Use its stdout literally as `TARGET_MAIN_ROOT`.
   - On a non-zero exit, skip the removals, report "SW-2b stopped: main worktree not resolved", and go to SW-2d.
   - Per `WORKTREE-LOCKED: branch=X wt=<path>` line, run `git -C "<TARGET_MAIN_ROOT>" worktree remove --force "<path>"`.
   - Report each path whose removal fails, with git's stderr, and continue.
SW-2c. Retry `git branch -D` for the `branch=X` of each such line.
   Ignore failures.
SW-2d. Whatever the outcome, run `echo "<<WORKFLOW_ENFORCE_WORKTREE_ON: sweep hub — SW-2b/SW-2c fallback complete>>"`.
SW-3. Invoke `/sweep-plans`.
SW-4. Invoke `/sweep-tests`.
SW-5. Invoke `/sweep-shell-snapshots`.
SW-6. Invoke `/sweep-issues` last.

## Rules

- Continue the chain when a sub-skill fails.
- Forward `--light`, `--survey-only`, `--deep-count N`, and `--store-dir DIR` to `/sweep-issues` only.
- Forward every other user flag, `--dry-run` included, verbatim to each sub-skill, except the two below.
- Never pass `--force` to a sub-skill.
- Never add or forward `--include-plan-and-user-requested`.
  - It is for a direct `/sweep-plans` run only.
