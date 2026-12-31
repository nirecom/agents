---
name: issue-reconcile
description: Backfill docs/history.md for issues closed outside /issue-close-stage + /issue-close-finalize (web UI, mobile, another shell). Best-effort scan + interactive confirmation.
user-invocable: false
---

Read `rules/github-issues.md`.

## IRC-1: start

From the target repository, run `node "$AGENTS_MAIN_ROOT/skills/issue-reconcile/scripts/issue-reconcile-driver.js" --at start --session <session-id>`.
Follow what each call prints until it says `done` or the last printed step is finished.

## IRC-2: scan

The scan is the `issue-reconcile` worker, dispatched per `skills/_shared/worker-dispatch.md`.

## IRC-3: answers

- Only the user answers append, skip or stop.
- Write the sentinel comment only for an issue whose entry was appended.
