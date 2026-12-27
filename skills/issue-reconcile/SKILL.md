---
name: issue-reconcile
description: Backfill docs/history.md for issues closed outside /issue-close-stage + /issue-close-finalize (web UI, mobile, another shell). Best-effort scan + interactive confirmation.
user-invocable: false
---

## Pre-flight

- `AGENTS_MAIN_ROOT` must be set.
- Read `rules/github-issues.md`.

## IRC-1: pre-resolve

- `<OWNER_REPO>`: the stdout of `gh repo view --json owner,name --jq '.owner.login + "/" + .name'`, run standalone.
- `<HISTORY_MD_PATH>`: absolute path to `docs/history.md`.
- `<HISTORY_DIR_PATH>`: absolute path to `docs/history/`.

## IRC-2: scan via worker

Dispatch the `issue-reconcile` worker per `skills/_shared/worker-dispatch.md`.
Payload: `owner_repo`, `history_md_path`, `history_dir_path`, `artifact_dir` (the `PLANS_DIR` from WD-1), `limit` (omit for the default 1000).

- `status: failed`: stop and report.
- Summary says the scan reached `limit`: re-dispatch with a higher `limit`.
  - Never act on the partial result.
- `status: complete`: feed the JSONL artifact's `classification: needs-reconcile` issues to IRC-3.

## IRC-3: prompt and append

For each issue, show the user:
- Issue number, title, closedAt
- Classification (sentinel-only / unappended)
- The Background/Changes (or Cause/Fix) the entry would carry

Ask whether to **append**, **skip**, or **stop**.

On "append", run one standalone call per issue: `bash "$AGENTS_MAIN_ROOT/skills/issue-reconcile/scripts/append-one.sh" "<NUM>"`.

After each successful append, post the sentinel: `ISSUE_CLOSE_SKILL=1 gh issue comment "$NUM" --body "<!-- issue-close-sentinel: appended -->"`.

## IRC-3b: batch backfill

When more than a handful of issues are pending, append them in one batch instead of per issue:

- Create a linked worktree and write the issue numbers to a file, one per line.
- Run `bash "$AGENTS_MAIN_ROOT/skills/issue-reconcile/scripts/backfill-batch.sh" --repo-dir <worktree> --numbers-file <path>`.
- Commit and PR the result as one change.
- Post the IRC-3 sentinel for each issue listed in `<worktree>/.backfill-appended.txt`.

## IRC-4: optional persistence

Record the reconcile timestamp in `<git-common-dir>/info/issue-reconcile.last`, `<git-common-dir>` being the output of `git rev-parse --git-common-dir`.

## End

Report the counts scanned, appended and skipped, and the path to any warnings.
