---
name: issue-close-migrated
description: Close an issue as status:migrated or status:cancelled with --reason "not planned".
user-invocable: false
---

**Usage:**
- `/issue-close-migrated <N> --type migrated --into <M>` — issue N merged into M
- `/issue-close-migrated <N> --type cancelled` — issue N cancelled

`--into <M>` is required for `migrated` and prohibited for `cancelled`.

## Procedure

1. Read `rules/github-issues.md`.
2. Run `bash "$AGENTS_MAIN_ROOT/skills/issue-close-migrated/scripts/pre-flight.sh" "<N>" "<TYPE>" "<M>"` (omit `"<M>"` for `cancelled`).
   On exit 3, restart this procedure with a sub-issue its stderr points to as `<M>`.
   On any other non-zero exit, report its stderr and stop without closing.
3. Run `bash "$AGENTS_MAIN_ROOT/bin/github-issues/close-not-planned.sh" --type "<TYPE>" "<N>"`.
   For `migrated`, write `--into <M>` before `"<N>"` yourself, never through a shell conditional.

## Rules

- Never run `gh issue close` directly.
- Never close with `--reason completed`.
