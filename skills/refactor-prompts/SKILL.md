---
name: refactor-prompts
description: Scan rules/skills/agents for redundant hook-enumeration examples and auto-generate a cleanup PR.
context: fork
---

1. `/worktree-start --headless refactor-prompts`
2. Scan, then follow what each call of the driver prints, in order:
   Read `rules/shell-commands.md` before the first Bash command and before writing a file.
   Follow its Subagent Dispatch Prompts section as a dispatched subagent, including the `Command-form deviations` report.
   Run `node "$AGENTS_MAIN_ROOT/skills/refactor-prompts/scripts/refactor-prompts-driver.js" --at start --session <session-id>`; the driver runs `bin/refactor-prompts/index.sh` itself.
   Give the `refactor-prompts-judge` subagent the content of `SCAN_FILE` inline and the absolute path of `rules/prompt.md`.
3. `/worktree-end`

Rules:
- Never prompt the user mid-flow.
- Edit only what `EDITS_FILE` lists, and leave no comment at a deferred region.
