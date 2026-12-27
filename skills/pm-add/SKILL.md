---
name: pm-add
description: Add issues to the assigned list of this PM session and report the updated list. Usage — /pm-add #A … [reason]
user-invocable: true
disable-model-invocation: true
---

Never write the PM state directly; the UserPromptSubmit hook records the issues.

## Procedure

Follow the assignment rules in `skills/_shared/pm-supervisor-duties.md` `## PM session`.

### PMA-1 — Read the hook result

Read the `[pm-session] op=add` context in this prompt.
Its `issues=` line is the updated assigned list.
When the user asks about a refused `/pm-add`, give the reason and the exit the refusal names, with the other PM's name on an overlap.
When no `[pm-session]` context is present, tell the user nothing was added and stop.

### PMA-2 — Report

Report the PM name and the updated assigned list to the user in CONV_LANG.
With `reason=unstated`, only when the user's last message plainly states the reason, run `node "$AGENTS_MAIN_ROOT/bin/pm-state" set-reason --text "<reason>"` once; never guess a reason.

### PMA-3 — Issue sequence table

Place the added issues in the issue sequence table per `skills/pm-init/SKILL.md` PMI-4, and present the result to the user.
