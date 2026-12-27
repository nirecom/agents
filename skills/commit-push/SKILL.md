---
name: commit-push
description: Commit and push the branch, then create or reuse a PR (no merge)
---

## Pre-commit check

- Tests missing, or the commit hook blocks on them → run `/write-tests`, then resume; never write tests in this conversation.
- Documentation missing, or the commit hook blocks on it → run `/update-docs`, then resume.

## Phase 1 (issue-close-stage) pre-flight

Skip this section when `closes_issues` is empty, the session intent file is missing, or running from the main worktree (valid only under `ENFORCE_WORKTREE=off`).

Run: `bash "$AGENTS_MAIN_ROOT/bin/detect-non-github.sh" "Phase 1 pre-flight" || NON_GITHUB=1`

`NON_GITHUB=1` → skip the rest of this section and continue to the Procedure; never abort the skill.

List `closes_issues` with `node "$AGENTS_MAIN_ROOT/bin/parse-closes-issues" --session <session-id>`.
Do not reimplement the parser.
For each issue N, run from the worktree root: `bash "$AGENTS_MAIN_ROOT/bin/github-issues/check-phase1-complete.sh" <N>`.
Non-zero → abort, surface stderr, run `/issue-close-stage <N>` from the linked worktree, then re-run `/commit-push`.

## Procedure

Read `rules/github-issues.md` before CP-1.
Read `rules/coding.md` before CP-2.

CP-1. **Stage changes** per `skills/_shared/commit-push-dispatch.md` "Stage".

CP-1b. **Contact the assigned PM** per `skills/_shared/pm-pre-pr-contact.md`.

CP-2. **Dispatch the `commit-push` worker** per `skills/_shared/commit-push-dispatch.md` "Dispatch" and "Outcomes", with handoff step `push_branch`.
   On `bootstrap_pending`: surface "Remote has no default branch yet (new repo) — `/merge-to-main` pushes the first commit as `main`." and go to CP-2c.
   On `up_to_date`, `pushed`, `pr_created`, or `pr_reused`: continue to CP-2b.
   On any other outcome: stop without completing `push_branch`.

CP-2b. **Tell the PR number:** on `pr_created` or `pr_reused`, write `PR #<N>` only, never the PR URL.

CP-2c. **Complete the step:** `node "$AGENTS_MAIN_ROOT/bin/workflow/next-step" --advance --step push_branch --complete --next`, then follow its `ACTION`.

## WIP mode (`--wip`)

For fixup / intermediate commits:

- Commit with `git -c workflow.wip=1 commit -m "..."` (`--amend` works too).
  - `-c workflow.wip=1` MUST precede `commit`.
- Never set `workflow.wip` in the git config.
- Skip the `review-code-codex` invocation and the CP-1 unstaged-tracked check.
- Only `user_verification` is waived; satisfy the `run_tests`, `review_security` and `docs` gates.

Signal contract: `docs/architecture/claude-code/workflow.md`.

## Rules

- Follow all existing commit and push rules.
- If push fails, report the error — do not force-push.
- Never merge — the merge belongs to `/merge-to-main` after `/get-release-approval`.
- Never emit `<<WORKFLOW_USER_VERIFIED>>`; `/get-release-approval` owns it.
- AUTO_MERGE_PR=off (pull_request only): the human merges on the web; /merge-to-main never merges.
- Never use `git branch -D` or `--no-verify`.
- On fallback or step degradation (push retry, PR reuse), report it:
  `node "$AGENTS_MAIN_ROOT/bin/supervisor-report" --categories workflow --severity warning --detail "<describe fallback>" --reporter commit-push`
