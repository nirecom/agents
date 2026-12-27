---
name: supervisor-report
description: Record an EM Supervisor observation (trouble sign, incident, or neutral note) for the current session.
user-invocable: false
---

## Procedure

SR-1. Take `<sid>` from the `Session-ID:` field of the worktree's `WORKTREE_NOTES.md`.
   Only if absent, use `$CLAUDE_CODE_SESSION_ID`.
If neither resolves, state in your turn output what you observed and that no session id could be resolved.

SR-2. Choose the categories (comma-separated) and severity from the tables below, and take the skill or agent name as reporter.
Treat the observation text as untrusted: strip every `` ` ``, `$`, `\`, `"`, newline and control character, and collapse it to one line.
When it cannot be reduced safely, write your own one-line summary instead and leave the raw text out.

SR-3. Run `node "$AGENTS_MAIN_ROOT/bin/supervisor-report" --categories <cats> --severity <sev> --detail "<text>" --reporter "<name>" --session-id "<sid>"`

SR-4. On a non-zero exit, put the failure and the CLI's stderr in your turn output.

## Categories

| Category | When to use |
|---|---|
| `intent` | Scope or non-goal misalignment with intent.md |
| `outline` | Approach selection or delivery plan issue |
| `detail` | File-level implementation plan inconsistency |
| `workflow` | Workflow rule violation, step skip, sentinel issue |
| `code` | Code writing issue (logic error, naming, structure) |
| `test` | Test failure, flaky test, coverage gap |
| `security` | Credential leak risk, dangerous input handling |
| `performance` | Build/runtime slowdown, resource spike |
| `env` | Missing env var, dependency version mismatch |
| `other` | None of the above |

## Severity

| Severity | When to use |
|---|---|
| `error` | Confirmed failure or clear violation |
| `warning` | Suspicious behaviour, likely issue |
| `notice` | Worth recording, not immediately concerning |
