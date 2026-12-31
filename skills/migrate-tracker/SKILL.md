---
name: migrate-tracker
description: Sync the target repo's labels and create/link its issue board (GitHub Projects v2 or a GitLab issue board), then record migrate.tracker in .agents.json.
user-invocable: true
---

## Procedure

Read `rules/github-issues.md`.

Write a JSON input to a scratchpad file:

- Called from `/migrate`: `{"from": "migrate", "root": "<ROOT>", "host": "<HOST>"}`.
- With `--no-push` add `"no_push": true`; with `--dry-run` add `"dry_run": true`.

Run `node "$AGENTS_MAIN_ROOT/skills/migrate-tracker/scripts/migrate-tracker-driver.js" --at start --session <session-id> --input <that file>`.
Without any of these values, leave `--input` out.
Follow what each call prints until it says `done` or the last printed step is finished.

Other files name one of its parts by id:

- MT-1b: the retired pm field, deleted or kept as the user answers.
