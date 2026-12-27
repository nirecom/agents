---
name: migrate-pm-ids
description: Run this PC's one-time PM id migration (pm.tag → pm.id) through pm-state migrate-ids, asking before any residue is excluded.
user-invocable: true
---

<!-- --- BEGIN temporary: pm.tag -> pm.id migration added 2026-12-04 --- -->
<!-- deletion-condition: every PC running PM sessions prints DONE=1 from `node "$AGENTS_MAIN_ROOT/bin/pm-state" migration-status` and no session running pre-migration code remains -->

## Inputs

- `ROOT`: passed by `/migrate`; the judgment is per PC and ignores it.
- `--no-push`: ignored.
- `--dry-run`: only run `node "$AGENTS_MAIN_ROOT/bin/pm-state" migration-status`, report its lines and end.

## Procedure

MPI-1. Run `node "$AGENTS_MAIN_ROOT/skills/migrate-pm-ids/scripts/needs.js" --root "<ROOT>"`.
   On exit 0 report "already migrated" and end.
MPI-2. Run `node "$AGENTS_MAIN_ROOT/bin/pm-state" migrate-ids` standalone and branch on its output:
   - `MIGRATE_IDS=done`: run `node "$AGENTS_MAIN_ROOT/bin/pm-state" migration-status`, report its `DONE` line and end as success.
   - `MIGRATE_IDS=residue`: show every `RESIDUE_ITEM` line as is, then go to MPI-3.
   - `MIGRATE_IDS=busy`: report that another holder has the PM lock and the next `/migrate` runs it again.
     - End as a failure without retrying.
   - `MIGRATE_IDS=refused`: report `REASON` and `NEXT` as is and end as a failure.
MPI-3. Ask through AskUserQuestion (`metadata.source=migrate-pm-ids.residue-approve`), saying that a pm-state residue cannot be excluded:
   - "Approve and exclude": run `node "$AGENTS_MAIN_ROOT/bin/pm-state" migrate-ids --approve-residue <RESIDUE_DIGEST>`, then branch as in MPI-2.
   - "Skip this time": end as a failure.

A failure ends this skill non-zero.

## Rules

- Never add `--approve-residue` without the MPI-3 approval.
- Never run a worktree-relative `pm-state`.
- Record nothing on busy, skip or refused.

<!-- --- END temporary: pm.tag -> pm.id migration --- -->
