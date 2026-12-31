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

Write the `[pm-session]` lines of this prompt verbatim to a file; without any, tell the user the PM session was not started and stop.
Run `node "$AGENTS_MAIN_ROOT/skills/pm-init/scripts/pm-init-driver.js" --at start --session <session-id> --input <file>`.
Follow what each call prints, in order.

### PMI-4 — Issue sequence table

Build one table per group of issues whose start order constrains each other, with waves in order.
Put in each wave the issues that can start together, each with its reason, `blocked_by` and same-file `conflicts`.
Change the order on your own judgment.
When the user asks for another order, check its feasibility: apply it when feasible, give the reason when not.
Write the table only with `node "$AGENTS_MAIN_ROOT/bin/pm-state" set-sequence --session <session-id> --file <json>`.
Read `bin/lib/pm-state/sequence.js` for the payload shape.
On a refusal, run the driver with `--at sequence --session <session-id> --input <file with its output>`.

Show the saved order to the user in this sequence:

- Run `## Start check` of `skills/_shared/pm-supervisor-duties/start-and-delivery-check.md` for the issues that can start now.
- Settle every question to the user and finish every other report first.
- Run `node "$AGENTS_MAIN_ROOT/bin/pm-dashboard"` last and follow the instruction line it prints; never write or edit the table yourself.
- When it prints no table, tell the user its `REASON=` or stderr instead.
- Use the sequence that `bin/pm-state` prints only for your own checks; never show it to the user.

## Rules

- When the user asks about a refused `/pm-init`, give the reason and the exit the refusal names, with the other PM's name on an overlap.
- Never copy a ListAgents ref into a title; the hook names the session.
- A meta issue in the assigned list covers every sub-issue below it, at any depth; never list them one by one.
- Migrate a PM run by hand by having the user type `/pm-init <name> #A …` in that session, e.g. `/pm-init PM-infra #2728 #708`.
- Change the assigned list only through the user's `/pm-add` and `/pm-remove`.

[temporary: #3205 PM id migration; delete with `hooks/lib/temporary-migrations/pm-id-split/`] When a name refusal's exit is `migrate-ids` and it reports `MIGRATE_IDS=residue`:

- Run the driver with `--at residue --session <session-id> --input <file with that output>`.
- Its question goes through AskUserQuestion (`metadata.source=pm-state.migrate-ids-exclude`).
