---
name: pm-rename
description: Rename the PM name of this PM session (the issue-title hook writes it); the PM id does not change. Usage — /pm-rename <new name>
user-invocable: true
disable-model-invocation: true
---

Never write the PM state; only the UserPromptSubmit hook does.

## Procedure

### PMN-1 — Read the hook result

Read the hook's `[pm-session] op=rename` context in this prompt.
`renamed_from=` is the old PM name.
Without a `[pm-session]` context, tell the user nothing was renamed and stop.

### PMN-2 — Report

Report the old and new PM names to the user in CONV_LANG.
State that the PM id is unchanged and the old PM name is free for another PM.
Report the session name apart from the PM name:

- The PM rename has succeeded even when the session name does not change.
- The session name normally takes the new PM name in this prompt.
- When the hook could not read the home repo or write its record, the session name changes on the next prompt where it can.
- A name the user gave the session stays; to return to automatic naming, `/rename` it with the output of `bin/session-name --kind pm`.
- Report the title change per rules/session-title.md.

When the hook warns that the new name equals the form of a PM id, pass the warning on: that PM is reached with `pm:<its id>`.

## Rules

[temporary: #3205 PM id migration; delete with `hooks/lib/temporary-migrations/pm-id-split/`] When a refusal's exit is `node bin/pm-state migrate-ids` and it reports `MIGRATE_IDS=residue`:

- Write that output to a file.
- Run `node "$AGENTS_MAIN_ROOT/skills/pm-rename/scripts/pm-rename-driver.js" --at residue --session <session-id> --input <file>`.
- Follow what each call prints, in order; its question goes through AskUserQuestion (`metadata.source=pm-state.migrate-ids-exclude`).
