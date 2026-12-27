---
name: update-progress
description: Rewrite this session's session-progress.md now (Current state plus unrecorded facts) and show its path. Use before a hand-over or when the user asks.
user-invocable: true
---

## Procedure

### UP-1 — Ensure the file

Run `node "$AGENTS_MAIN_ROOT"/bin/progress-file ensure --session $CLAUDE_CODE_SESSION_ID --reason update-progress`.
It prints the path.

On a non-zero exit, report its one-line error to the user and stop.

### UP-2 — Update

Read the file, then rewrite `Current state` and add unrecorded facts per `rules/progress-update.md`, with the Edit tool only.

### UP-3 — Report

Show the user the path in one line, and nothing else.

## Rules

- Main conversation only: do not delegate it to a subagent.
- Emit no workflow step sentinels.
