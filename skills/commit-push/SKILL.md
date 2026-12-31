---
name: commit-push
description: Commit and push the branch, then create or reuse a PR (no merge)
---

## Pre-commit check

- Tests missing, or the commit hook blocks on them → run `/write-tests`, then resume; never write tests in this conversation.
- Documentation missing, or the commit hook blocks on it → run `/update-docs`, then resume.

## Procedure

Read `rules/github-issues.md` before CP-1.
Read `rules/coding.md` before CP-2.

From the worktree root, run `node "$AGENTS_MAIN_ROOT/skills/commit-push/scripts/commit-push-driver.js" --at start --session <session-id>`.
Under `--wip` (fixup and intermediate commits) add `--result wip`.
Follow what each call prints until it hands over to the next step.

Other files name its parts by these ids:

- CP-1: stage the files; CP-1b: contact the assigned PM per `skills/_shared/pm-pre-pr-contact.md`.
- CP-2: dispatch the `commit-push` worker per `skills/_shared/commit-push-dispatch.md`.

## Rules

- If push fails, report the error — do not force-push.
- Never merge — the merge belongs to `/merge-to-main` after `/get-release-approval`.
- Never emit `<<WORKFLOW_USER_VERIFIED>>`; `/get-release-approval` owns it.
- Never use `git branch -D` or `--no-verify`.
- On fallback or step degradation (push retry, PR reuse), report it:
  `node "$AGENTS_MAIN_ROOT/bin/supervisor-report" --categories workflow --severity warning --detail "<describe fallback>" --reporter commit-push`
