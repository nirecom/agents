---
name: pm-spawn
description: Start a new PM session in the background under a PM name. Usage — /pm-spawn <name> [#A …] [theme], on one line
user-invocable: true
disable-model-invocation: true
---

Relay the result of a PM session start.
The UserPromptSubmit hook starts the session; never start one yourself.

## Procedure

### PMSP-1 — Read the hook result

Read the `[pm-spawn]` context in this prompt.
When it is absent, tell the user that no PM session was started, and stop.

### PMSP-2 — Report

Report the result to the user in CONV_LANG, with every command, path and ID exactly as given.
On a refusal, give the reason and its way out.

## Rules

- Never run `pm-spawn` or `claude --bg`; ask the user to type `/pm-spawn` again when a retry is needed.
- Never act as the new PM in this session.
