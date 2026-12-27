---
name: migrate
description: Repo migration hub. Runs whichever of /migrate-tracker, /migrate-issues, /migrate-tests and /migrate-pm-ids (per PC) the target repo or this PC still needs, judged by bin/migrate-needs.
user-invocable: true
---

## Inputs

- `ROOT`: the target repo's checkout root (default: `git rev-parse --show-toplevel` of the CWD).
- Pass `ROOT`, the `HOST` from MG-1, and any given `--no-push` / `--dry-run` verbatim to every sub-skill.

## Procedure

A non-zero exit in any step goes to "On failure".

MG-1. Read: run `node "$AGENTS_MAIN_ROOT/bin/migrate-needs" --root "<ROOT>"` as one standalone call.
   Keep `NEEDED`, `HOST` and `MALFORMED` from its stdout.
   When `MALFORMED=1`, ask once through AskUserQuestion (`metadata.source=migrate.reset-malformed`) before MG-2:
   - "Reset (recommended)": run `node "$AGENTS_MAIN_ROOT/bin/repo-settings" --root "<ROOT>" --reset-malformed` as one standalone call, then re-run MG-1.
   - Its description says the original is kept as `.agents.json.malformed`.
   - "Skip for this session": write nothing, print `MIGRATE_RESULT=skipped` and end.
   - With `--dry-run`, ask and reset nothing: report that it would run `--reset-malformed`, then go on to MG-2.

MG-2. Run: when `NEEDED` is empty, go to MG-3 asking nothing.
   Otherwise ask through AskUserQuestion (`metadata.source=migrate.run-needed`):
   - "Run now (recommended)": invoke each skill in `NEEDED` in its order, then go to MG-3.
     - At the first failure, stop and go to "On failure".
   - "Skip for this session": write no state, print `MIGRATE_RESULT=skipped` and end.
   The skip choice's description names what stays broken until the migration runs:
   - Silently failing: clarify_intent's label step, the WIP record, Projects v2 registration of an in-progress issue, session close's board update.
   - Blocked: tests, because run_tests refuses a repo with no valid tests section.
   <!-- --- BEGIN temporary: pm.tag -> pm.id migration added 2026-12-04 --- -->
   <!-- deletion-condition: every PC running PM sessions prints DONE=1 from `node "$AGENTS_MAIN_ROOT/bin/pm-state" migration-status` and no session running pre-migration code remains -->
   `migrate-pm-ids` is judged per PC, not per repo.
   Busy or a skipped residue is a failure.
   <!-- --- END temporary: pm.tag -> pm.id migration --- -->

MG-3. Settle: run `bash "$AGENTS_MAIN_ROOT/skills/migrate/scripts/settle.sh" "<ROOT>"` (plus `--no-push` / `--dry-run` when given).
   Print its `MIGRATE_RESULT` line as is; ask nothing.

## On failure

Show the failing output, then ask through AskUserQuestion (`metadata.source=migrate.on-failure`):
- "Skip for this session": print `MIGRATE_RESULT=skipped`; its description names the MG-2 impacts.
- "Stop": print `MIGRATE_RESULT=failed`.

## Rules

- Never record a skip as done.
- Print exactly one `MIGRATE_RESULT` line per run (`ok`, `skipped` or `failed`); `/workflow-init` reads it.
- Manual recovery commands: `docs/ops/migration-from-todo.md`.
