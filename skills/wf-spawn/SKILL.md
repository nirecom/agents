---
name: wf-spawn
description: Start a new workflow session in the background for one or more issues, within the host's session limit. Usage — /wf-spawn [--local-llm] <#A …>
user-invocable: true
---

Start one background workflow session for the given issues.

## Procedure

### WFSP-1 — Start

When no issue is given, ask the user for the issues; never guess them.
Run `node "$AGENTS_MAIN_ROOT/bin/wf-spawn" [--local-llm] <issues>` once, with a Bash timeout of 120000 ms.
Pass `--local-llm` only when the user asked for the local LLM.

### WFSP-2 — Report

Report the result to the user in CONV_LANG, with every command, path and ID exactly as printed.
On a refusal, give the reason and its way out.

## Rules

- Never rerun after a refusal or an unconfirmed launch until the user says so.
- Never start a session with `claude --bg`; use `wf-spawn` only.
- Never work on the given issues in this session.
