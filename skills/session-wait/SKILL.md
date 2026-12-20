---
name: session-wait
description: Set or clear a workflow session's session wait state — the issue-title hook writes it; this skill reports the result. Usage — /session-wait [--session <sid>] <ref>… | /session-wait [--session <sid>] clear
user-invocable: true
disable-model-invocation: true
---

The UserPromptSubmit hook has already written the session wait state; this skill never writes it.

## Procedure

### SWT-1 — Report the hook result

Relay the hook's notice (`session wait state set: …` or `session wait state cleared: …`) to the user in CONV_LANG as written.
When the hook refused the prompt, this skill does not run; the user sees the refusal reason.
Never run `bin/pm-state wait` yourself to retry or complete the request.
Rules: `docs/architecture/claude-code/session-wait.md`.
