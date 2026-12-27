---
name: migrate-tracker
description: Sync the target repo's labels and create/link its issue board (GitHub Projects v2 or a GitLab issue board), then record migrate.tracker in .agents.json.
user-invocable: true
---

## Pre-flight

- Read `rules/github-issues.md`.
- `AGENTS_MAIN_ROOT` must be set.
- GitHub: `gh` needs the `project` scope.
  - If absent, tell the user to run `gh auth refresh -s project` and stop.
- GitLab (`HOST=gitlab`): `glab` must be authenticated.
- `HOST=unknown`: end as a success with a notice.
- For self-managed GitLab, that notice tells the user to set `GITLAB_HOSTNAME` in the agents `.env` or the target repo's `.env.local` and rerun.

## Procedure

`run-issue-setup.sh` is `$AGENTS_MAIN_ROOT/skills/migrate-tracker/scripts/run-issue-setup.sh`.
Add `--root "<ROOT>"` to every call whenever `ROOT` is set.

MT-1. Resolve the target.
Called from `/migrate`: take `ROOT` / `HOST` as given and ask nothing.
Otherwise AskUserQuestion (`metadata.source=migrate-tracker.target-select`):
- `current`: `ROOT` = `git rev-parse --show-toplevel` of the CWD; `TARGET_REPO` from its origin.
- `other`: ask for `OWNER/REPO` and its local checkout path, or "no local checkout" (`ROOT` stays unset).
- GitLab also takes `GROUP/.../PROJECT`, which needs the local checkout.
- When `ROOT` is set, run `node "$AGENTS_MAIN_ROOT/skills/migrate-tracker/scripts/needs.js" --root "<ROOT>"`.
  - Exit 0 means already done — run MT-1a, then end.

MT-1a. Already done: run `run-issue-setup.sh --step repair --repo "$TARGET_REPO" --root "<ROOT>"`, then run MT-1b and end.
- Show the repair's stderr either way.
  - A non-zero exit is a failure, any other a success.

MT-1b. Retired pm field: run `run-issue-setup.sh --step delete-deprecated --repo "$TARGET_REPO" --root "<ROOT>"`.
- On `DEPRECATED_FIELD=`, AskUserQuestion (`metadata.source=migrate-tracker.field-delete`) whether to delete or keep it, even when a keep is already recorded.
- `delete`: rerun the step with `--apply`.
- `keep`: rerun the step with `--keep`.

MT-2. Sync labels without asking: run `run-issue-setup.sh --step labels --repo "$TARGET_REPO"`.

MT-3. Check the board: run `run-issue-setup.sh --step check-project --repo "$TARGET_REPO"`.
- rc=0 present, rc=1 absent or incomplete.

MT-4. When the board is absent or incomplete, AskUserQuestion (`metadata.source=migrate-tracker.board-create`):
- `create`: run `run-issue-setup.sh --step ensure-project --repo "$TARGET_REPO"`.
  - On a non-zero exit, show its stderr and end without MT-5.
- `skip`: tell the user a manual link is required.
  - End without MT-5.

MT-5. When `ROOT` is set, run MT-1a's repair call and MT-1b, then `run-issue-setup.sh --step record-done --repo "$TARGET_REPO" --root "<ROOT>"` (plus `--no-push` when given).
- When repair or MT-1b exits non-zero, end here without recording done.
- When record-done exits non-zero, show its stderr.
  - After a commit or push failure, `.agents.json` changes or a local commit may remain.

MT-6. Report the outcome.
After a skip, a failed create or "no local checkout", say it is not done and the next `/migrate` will ask again.

## Dry run

- With `--dry-run`, pass `--dry-run` to every `run-issue-setup.sh` call.
- With `--dry-run`, run MT-4 without AskUserQuestion: an absent board runs the ensure-project call. <!-- askuser-none -->
- With `--dry-run`, run MT-1b without AskUserQuestion: its plan line is the whole step. <!-- askuser-none -->
- Report the plan lines as what a real run would do.
