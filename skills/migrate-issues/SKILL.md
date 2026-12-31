---
name: migrate-issues
description: Migrate a repo from docs/history.md + docs/todo.md to GitHub or GitLab issues with canary gates, then record migrate.issues in .agents.json.
user-invocable: true
---

## Irreversibility hard rule

- Every canary stage is irreversible: issue numbers can never be reused, freed, or reassigned.
- Run each stage as its own process: never chain stages, pipe `yes` into the orchestrator, or run two stages in one command.
- `AskUserQuestion` is the only gate between stages: never invoke `orchestrate.sh` inside a pipeline that supplies stdin. <!-- askuser-none -->

## Procedure

Take the target path from `/migrate`, or ask the user for it.
Accept only a path the user explicitly designates as the target; never infer it from one mentioned as documentation, reference, or context.

Write a JSON input to a scratchpad file:

- `{"root": "<absolute path>"}`; called from `/migrate`, add `"from": "migrate"` and `"host": "<HOST>"`.
- With `--dry-run` add `"dry_run": true`.

Run `node "$AGENTS_MAIN_ROOT/skills/migrate-issues/scripts/migrate-issues-driver.js" --at start --session <session-id> --input <that file>`.
Follow what each call prints until it says `done` or `stop`.

Other files name one of its parts by id:

- MI-2: the dry-run preview, with the confirmation when the target is the agents repo itself.

On the agents repo (Phase 3): Step 2 skipped (idempotency), Steps 3–6 run.

## Resume (after failure or abort at stage N)

In a new session, add `"resume": "<stage id>"` to the input; the stage ids are the ones the driver printed.

## When archive files need explicit ordering

If `docs/history/` filenames sort in the wrong chronological order, pass the order with `--history-files`: comma-separated, relative to `docs/history/`.
Include the current `docs/history.md` as `../history.md`.
Example: `orchestrate.sh "$REPO_PATH" --dry-run --history-files "legacy.md,2026.md,../history.md"`.
