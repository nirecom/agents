---
name: migrate-pm-ids
description: Run this PC's one-time PM id migration (pm.tag → pm.id) through pm-state migrate-ids, asking before any residue is excluded.
user-invocable: true
---

<!-- --- BEGIN temporary: pm.tag -> pm.id migration added 2026-12-04 --- -->
<!-- deletion-condition: every PC running PM sessions prints DONE=1 from `node "$AGENTS_MAIN_ROOT/bin/pm-state" migration-status` and no session running pre-migration code remains -->

Migrates this PC's PM state from the PM tag to the PM id once, so no one types the command by hand.
The judgment is per PC, not per repo; the hook's automatic migration stays as the fallback.

## Inputs

- `ROOT`: passed by `/migrate`; the judgment ignores it.
- `--no-push`: accepted and ignored; nothing is committed.
- `--dry-run`: run `node "$AGENTS_MAIN_ROOT/bin/pm-state" migration-status` only, report its lines and end.

## Procedure

MPI-1. Run `node "$AGENTS_MAIN_ROOT/skills/migrate-pm-ids/scripts/needs.js" --root "<ROOT>"`; exit 0 means this PC is migrated — report done and end.
MPI-2. Run `node "$AGENTS_MAIN_ROOT/bin/pm-state" migrate-ids` as one standalone call and branch on its `MIGRATE_IDS` line:
   - `MIGRATE_IDS=done`: run `node "$AGENTS_MAIN_ROOT/bin/pm-state" migration-status`, report its `DONE` line and end as success.
   - `MIGRATE_IDS=residue`: show every `RESIDUE_ITEM` line as is, then go to MPI-3.
   - `MIGRATE_IDS=busy`: record nothing; report that another holder has the PM lock and the next `/migrate` runs it again, then end as a failure without retrying.
   - `MIGRATE_IDS=refused`: report `REASON` and `NEXT` as is and end as a failure.
MPI-3. Ask through AskUserQuestion (`metadata.source=migrate-pm-ids.residue-approve`) with two choices; its question says a pm-state residue cannot be excluded:
   - "Approve and exclude": run `node "$AGENTS_MAIN_ROOT/bin/pm-state" migrate-ids --approve-residue <RESIDUE_DIGEST>` after that approval, then branch on its `MIGRATE_IDS` line as in MPI-2.
   - "Skip this time": record nothing and end as a failure.

A failure ends this skill non-zero for the `/migrate` hub's "On failure".

## Rules

- Never add `--approve-residue` without the MPI-3 approval.
- Run `"$AGENTS_MAIN_ROOT/bin/pm-state"`, never a worktree-relative copy: worktree code refuses to migrate the live state.
- Record nothing on busy, skip or refused, so the next `/migrate` asks again.

<!-- --- END temporary: pm.tag -> pm.id migration --- -->
