---
name: pm-init
description: Start a PM session under a PM name with assigned issues and a theme, then open the consultation or the issue sequence table. Usage — /pm-init <name> [#A …] [theme]
user-invocable: true
disable-model-invocation: true
---

Oversee workflow sessions issue by issue.
Implement nothing and run no workflow in a PM session.
Never write the PM state directly; the UserPromptSubmit hook records the name, the issues and the theme.

## Procedure

### PMI-1 — Read the hook result

Read the `[pm-session] op=init` context in this prompt.
Its `issues=` line is the assigned list.
When the user asks about a refused `/pm-init`, give the reason and the exit the refusal names, with the other PM's name on an overlap.
When no `[pm-session]` context is present, tell the user the PM session was not started and stop.

### PMI-2 — Report

Report to the user in CONV_LANG the PM name, the PM id, the assigned list, and any unread mailbox count.
When the hook warns that the PM name has the form of a PM id, tell the user to reach this PM with `pm:<its id>`.
With `reason=unstated`, only when the user's last message plainly states the reason, run `node "$AGENTS_MAIN_ROOT/bin/pm-state" set-reason --text "<reason>"` once; never guess a reason.
Never copy a ListAgents ref into a title; the hook names the session.
Only when that name does not show on screen, ask the user to `/rename` to the output of `node "$AGENTS_MAIN_ROOT/bin/session-name" --kind pm`.
- On exit 1 show its stderr.

### PMI-3 — Decide the issues (empty list only)

When `issues=(none)`, consult the user on the theme to decide the issues.
Have the user add them with `/pm-add #N …`; never type it on the user's behalf.

### PMI-4 — Issue sequence table

Build one table per group of issues whose start order constrains each other, with waves in order.
Put in each wave the issues that can start together, each with its reason, `blocked_by` and same-file `conflicts`.
Change the order on your own judgment.
When the user asks for another order, check its feasibility: apply it when feasible, give the reason when not.
Write the table only with `node "$AGENTS_MAIN_ROOT/bin/pm-state" set-sequence --session "$CLAUDE_CODE_SESSION_ID" --file <json>`.
Read `bin/lib/pm-state/sequence.js` for the payload shape.
On a refusal that names `gh auth status`, report it and retry after the user fixes the forge access.

Show the saved order to the user in this sequence:

- Run `## Start check` of `skills/_shared/pm-supervisor-duties/start-and-delivery-check.md` for the issues that can start now.
- Settle every question to the user and finish every other report first.
- Run `node "$AGENTS_MAIN_ROOT/bin/pm-dashboard"` last and follow the instruction line it prints; never write or edit the table yourself.
- When it prints no table, tell the user its `REASON=` or stderr instead.
- Use the sequence that `bin/pm-state` prints only for your own checks; never show it to the user.

## Rules

- A meta issue in the assigned list covers every sub-issue below it, at any depth; never list them one by one.
- Migrate a PM run by hand by having the user type `/pm-init <name> #A …` in that session, e.g. `/pm-init PM-infra #2728 #708`.
- Change the assigned list only through the user's `/pm-add` and `/pm-remove`.

[temporary: #3205 PM id migration; delete with `hooks/lib/temporary-migrations/pm-id-split/`] When a name refusal's exit is `migrate-ids` and it reports `MIGRATE_IDS=residue`:

- Show the user the `RESIDUE_ITEM=` list with what each loses.
- Ask with AskUserQuestion (`metadata.source=pm-state.migrate-ids-exclude`) whether to exclude them.
- Only on the user's explicit approval, rerun `node "$AGENTS_MAIN_ROOT/bin/pm-state" migrate-ids --approve-residue <RESIDUE_DIGEST>`.
- Never exclude a residue of kind pm-state: the user fixes or removes that PM state first.
