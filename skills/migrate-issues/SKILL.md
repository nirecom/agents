---
name: migrate-issues
description: Migrate a repo from docs/history.md + docs/todo.md to GitHub or GitLab issues with canary gates, then record migrate.issues in .agents.json.
user-invocable: true
---

Always run `--dry-run` first.

## Irreversibility hard rule

- Every canary stage is irreversible: issue numbers can never be reused, freed, or reassigned.
- Run each stage as its own process: never chain stages, pipe `yes` into the orchestrator, or run two stages in one command.
- `AskUserQuestion` is the only gate between stages: never invoke `orchestrate.sh` inside a pipeline that supplies stdin. <!-- askuser-none -->

## Pre-flight

- GitHub: confirm with `gh auth status` that the `project` scope is active.
- GitLab (`HOST=gitlab`): run `glab auth status`.
- `AGENTS_MAIN_ROOT` must be set.

## Procedure

MI-1. Get the target path.
   - Called from `/migrate`: use its `ROOT` as `REPO_PATH` and skip the confirmation.
   - Otherwise ask the user.
   - Accept only a path the user explicitly designates as the target; never infer it from one mentioned as documentation, reference, or context.
   - Resolve `REPO_PATH` to an absolute path, then **AskUserQuestion** (`metadata.source=migrate-issues.target-confirm`):
     - Question: "Migration target = `<abs path>` — correct? (confirm this is NOT the agents repo itself)"
     - "Yes, proceed with this path" → continue
     - "No, re-enter the correct path" → repeat MI-1
   - Run `node "$AGENTS_MAIN_ROOT/skills/migrate-issues/scripts/needs.js" --root "<REPO_PATH>"`.
     - Exit 0 means already migrated — report done and end.

MI-2. Preview and capture the snapshot.
   - Run `bash "$AGENTS_MAIN_ROOT/skills/migrate-issues/scripts/preview-and-capture.sh" "<REPO_PATH>"` as one standalone call.
   - Read its stdout `export NAME=value` lines and substitute the values literally wherever a step below names them.
   - The names: `MIGRATE_ACK_UP_TO_ISSUE_N`, `MIGRATE_ACK_SELF_COUNT_AT_ACK`, `MIGRATE_SELF_REPO_DETECTED`.
   - `MIGRATE_SELF_REPO_DETECTED=0` → MI-3
   - `MIGRATE_SELF_REPO_DETECTED=1` → **AskUserQuestion** (`metadata.source=migrate-issues.self-migration`):
     - Question: "WARNING: target (`<REPO_PATH>`) is the agents repo itself. Proceed ONLY for an intentional agents-repo Phase 3 self-migration."
     - "Proceed as agents-repo Phase 3" → MI-3
     - "Abort and fix the path" → stop the skill

MI-3. Dry-run review gate. Called with `--dry-run`:
   - Report the MI-2 preview and end.
   - Never enter MI-4.
   Otherwise **AskUserQuestion** (`metadata.source=migrate-issues.dry-run-gate`): "Dry-run reviewed — proceed to History canary 1, or abort?"
   - If an existing-issues WARNING was shown, add: migrated issues permanently lose the "early issue numbers = history chronology" invariant.
   - "proceed" → MI-4
   - "abort" → stop the skill

### Live stages (MI-4 … MI-10)

Run each stage as its own command, `<ACK> <BASE> <stage args>`:
- `<ACK>` = `MIGRATE_ACK_EXISTING_ISSUES=1 MIGRATE_ACK_UP_TO_ISSUE_N="$MIGRATE_ACK_UP_TO_ISSUE_N" MIGRATE_ACK_SELF_COUNT_AT_ACK="$MIGRATE_ACK_SELF_COUNT_AT_ACK"`
- `<BASE>` = `bash "$AGENTS_MAIN_ROOT/bin/github-issues/migration/orchestrate.sh" "$REPO_PATH"`

**Gate** (where the table says "gate"): once the issues appear at the printed URL, **AskUserQuestion** (`metadata.source=migrate-issues.stage-gate`) "proceed / abort".
- "proceed" → run the next stage.
- "abort" → stop the skill; continue later per Resume.

| Step | Stage | `<stage args>` | After stage |
|------|-------|----------------|-------------|
| MI-4 | History canary 1 | `--from-step 1 --stage canary-1` | gate → MI-5 |
| MI-5 | History canary 2 | `--from-step 2 --stage canary-2` | gate → MI-6 |
| MI-6 | History full | `--from-step 2 --stage full` | → MI-7 (no gate) |
| MI-7 | Todo canary 1 | `--from-step 3 --stage canary-1` | gate → MI-8 |
| MI-8 | Todo canary 2 | `--from-step 3 --stage canary-2` | gate → MI-9 |
| MI-9 | Todo full | `--from-step 3 --stage full` | → MI-10 (no gate) |
| MI-10 | Steps 4–6 | `--from-step 4` (no `--stage`) | done; commits and pushes to `origin` |

On the agents repo (Phase 3): Step 2 skipped (idempotency), Steps 3–6 run.

## Resume (after failure or abort at stage N)

In a new session, re-run MI-2 for a fresh dry run and snapshot, then stage N's command with the new values.

## When archive files need explicit ordering

If `docs/history/` filenames sort in the wrong chronological order, pass the order with `--history-files`: comma-separated, relative to `docs/history/`.
Include the current `docs/history.md` as `../history.md`.
Example: `orchestrate.sh "$REPO_PATH" --dry-run --history-files "legacy.md,2026.md,../history.md"`.
