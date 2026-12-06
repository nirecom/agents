---
name: pm-init
description: Start a PM session under a PM name — the issue-title hook checks the name and the issues, assigns the PM id, and records the PM name, the assigned issue list and the theme; this skill reports the result and opens the consultation or the issue sequence table. Usage — /pm-init <name> [#A …] [theme]
user-invocable: true
disable-model-invocation: true
---

A PM session oversees workflow sessions issue by issue and implements nothing itself.
The UserPromptSubmit hook is the only writer of the PM state; this skill never writes it.

## Procedure

### PMI-1 — Read the hook result

Read the `[pm-session] op=init` context the hook added to this prompt; its `issues=` line is the assigned list.
When the hook refused the prompt, this skill does not run; the user sees the refusal reason.
When the refusal is an overlap (an ancestor or a descendant of an issue another PM holds, or two issues of this command), or an issue whose scope cannot be checked, report the other PM's name, or the reason and its exit, to the user.
When the refusal is a PM name in use by an unfinished PM on this PC, or a name an unfinished id migration still guards, report the exit the refusal gives (a different name, or `node bin/pm-state migrate-ids`).
When no `[pm-session]` context is present, tell the user the PM session was not started and stop.

### PMI-2 — Report

Report the PM name, the PM id and the assigned list to the user in CONV_LANG.
When the hook warns that the PM name equals the form of a PM id, pass the warning on: a name that matches a PM id resolves to that PM, so the PM named so is reached with `pm:<its id>`.
When the context carries an unread mailbox count, report it to the user.
Run `node "$AGENTS_MAIN_ROOT/bin/pm-instructions" --timing session-start` and follow non-empty stdout; on a non-zero exit show its stderr line to the user.
With `reason=unstated`, run `node "$AGENTS_MAIN_ROOT/bin/pm-state" set-reason --text "<reason>"` once only when the user's last message states the reason plainly; never guess one.
The hook names the session; never copy a ListAgents ref into a title.
Only when the hook's name does not show on screen, ask the user to `/rename` the session with the output of `node "$AGENTS_MAIN_ROOT/bin/session-name" --kind pm` (same name as the hook, within 200 characters, suffix kept); on its exit 1 show its stderr line to the user.

### PMI-3 — Decide the issues (empty list only)

When `issues=(none)`, consult the user on the theme to decide the issues; the PM session continues with an empty list until then.
The user adds the decided issues with `/pm-add #N …`; never type it on the user's behalf.

### PMI-4 — Issue sequence table

Build the issue sequence table for the assigned scope: one table per group of issues whose start order constrains each other, waves in order, each wave the issues that can start together, each issue with its reason, `blocked_by` and same-file `conflicts`.
Change the order on your own judgment and present it to the user; when the user asks for another order, check its feasibility, apply it when feasible, and give the reason when not.
Write the table only with `node "$AGENTS_MAIN_ROOT/bin/pm-state" set-sequence --session "$CLAUDE_CODE_SESSION_ID" --file <json>`; the payload shape is in `bin/lib/pm-state/sequence.js`.
A refusal that names `gh auth status` means the scope could not be checked: report it and retry after the user fixes the forge access.

## Rules

- A meta issue in the assigned list covers every sub-issue below it, at any depth; never list them one by one.
- Migrate a PM run by hand by having the user type `/pm-init <name> #A …` in that session, e.g. `/pm-init PM-infra #2728 #708`.
- [temporary: #3205 PM id migration; delete with `hooks/lib/temporary-migrations/pm-id-split/`] When the reuse refusal's exit is `migrate-ids` and it reports `MIGRATE_IDS=residue`, show the user the `RESIDUE_ITEM=` list with what each loses, and ask with AskUserQuestion (`metadata.source=pm-state.migrate-ids-exclude`) whether to exclude them; rerun `node "$AGENTS_MAIN_ROOT/bin/pm-state" migrate-ids --approve-residue <RESIDUE_DIGEST>` only on the user's explicit approval. A residue of kind pm-state cannot be excluded: the user fixes or removes that PM state first.
- Change the assigned list only through the user's `/pm-add` and `/pm-remove`.
- A PM session runs no workflow and has no session-close; next-step answers `ACTION=paused REASON=pm-session`.
