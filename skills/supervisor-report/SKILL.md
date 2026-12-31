---
name: supervisor-report
description: Record an EM Supervisor observation (trouble sign, incident, or neutral note) for the current session.
user-invocable: false
---

## Procedure

Write `{"categories", "severity", "detail", "reporter"}`, each a string, to a JSON file.
Take the comma-separated `categories` and the `severity` from the tables below, and the skill or agent name as `reporter`.
Run `node "$AGENTS_MAIN_ROOT/skills/supervisor-report/scripts/supervisor-report-driver.js" --at record --session <session-id> --input <file>`.
On any `ACTION` but `done`, put the observation and `REASON` in your turn output.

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
