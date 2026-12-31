---
name: pm-remove
description: Remove issues from the assigned list of this PM session and report it; an empty list ends the PM session. Usage — /pm-remove #A … [reason]
user-invocable: true
disable-model-invocation: true
---

Never write the PM state directly; the UserPromptSubmit hook records the change.

## Procedure

Follow the assignment rules in `skills/_shared/pm-supervisor-duties.md` `## PM session`.

### PMR-1 — Read the hook result

Read the `[pm-session] op=remove` context in this prompt.
Its `issues=` line is the updated assigned list.
When no `[pm-session]` context is present, tell the user nothing was removed and stop.

### PMR-2 — Report

Report the PM name and the updated assigned list to the user in CONV_LANG.
With `reason=unstated`, only when the user's last message plainly states the reason, run `node "$AGENTS_MAIN_ROOT/bin/pm-state" set-reason --text "<reason>"` once; never guess a reason.
When `pm_archived=true`, tell the user that this PM is archived, its PM id is never reused, its PM name is free for another PM, and new work starts in a new session.

### PMR-3 — Issue sequence table (`pm_archived=false` only)

The hook has already dropped the removed issues from the table.
Run `node "$AGENTS_MAIN_ROOT/bin/pm-state" show --session "$CLAUDE_CODE_SESSION_ID"` for your own check.
Re-check any unverified row, save the table when it changed, and show it to the user per `skills/pm-init/SKILL.md` PMI-4.
