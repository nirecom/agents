---
name: pm-rename
description: Rename the PM name of this PM session — the issue-title hook checks the new name and rewrites it in the PM state; the PM id does not change; this skill reports the result. Usage — /pm-rename <new name>
user-invocable: true
disable-model-invocation: true
---

The UserPromptSubmit hook is the only writer of the PM state; this skill never writes it.

## Procedure

### PMN-1 — Read the hook result

Read the `[pm-session] op=rename` context the hook added to this prompt; its `renamed_from=` line is the old PM name.
When the hook refused the prompt (not a PM session, an ended one, an older generation, a name in use by another unfinished PM on this PC, or a name an unfinished id migration still guards), this skill does not run; the user sees the refusal reason.
When no `[pm-session]` context is present, tell the user nothing was renamed and stop.

### PMN-2 — Report

Report the old and the new PM name to the user in CONV_LANG.
State that the PM id is unchanged, that the old PM name is free for another PM, and that the session name is unchanged until the user renames it.
When the hook warns that the new name equals the form of a PM id, pass the warning on: that PM is reached with `pm:<its id>`.

## Rules

- [temporary: #3205 PM id migration; delete with `hooks/lib/temporary-migrations/pm-id-split/`] When the refusal's exit is `node bin/pm-state migrate-ids` and it reports `MIGRATE_IDS=residue`, show the user the `RESIDUE_ITEM=` list with what each loses, and ask with AskUserQuestion (`metadata.source=pm-state.migrate-ids-exclude`) whether to exclude them; rerun it with `--approve-residue <RESIDUE_DIGEST>` only on the user's explicit approval. A residue of kind pm-state cannot be excluded: the user fixes or removes that PM state first.
