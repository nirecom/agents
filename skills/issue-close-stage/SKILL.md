---
name: issue-close-stage
description: Phase 1 of the 2-phase issue close. Runs INSIDE the linked worktree BEFORE the PR is merged. Sub-issue gate, pending sentinel, sentinel promote, parent body update.
user-invocable: false
---

Usage: `/issue-close-stage <N>` or `/issue-close-stage --from-session`.
`--from-session` iterates over the session intent's `## Issues`, parsed by `hooks/lib/parse-closes-issues.js`; do not reimplement the parser.

Read `rules/github-issues.md` first.
Read `rules/coding.md` before the first `gh issue comment` or body update.

## Pre-flight

Run: `bash "$AGENTS_MAIN_ROOT/bin/detect-non-github.sh" "issue-close-stage" || exit 0`
On a non-GitHub remote the script exits 1: end the skill here and run none of the steps below.

- Run only from a linked worktree: abort with an error when `git rev-parse --git-dir` equals `git rev-parse --git-common-dir`.
- Resolve `<owner/repo>`: `gh repo view --json owner,name --jq '.owner.login + "/" + .name'`.
- Set `ISSUE_CLOSE_SKILL=1` for every `gh issue comment`.

## Delegation

Dispatch in-skill steps A, B, D, F, G to the `issue-close-stage` worker per `skills/_shared/worker-dispatch.md`.

Payload keys: `issue_number` (= N), `worktree_path`, `owner_repo`, `script_checkout_root` (= `AGENTS_MAIN_ROOT`), `artifact_dir` (= `PLANS_DIR`), `issue_repo`.
Set `worktree_path` to `git rev-parse --show-toplevel`.
Take `issue_repo` from the `closes_issues` entry's `repo` field; omit it for current-repo issues.
For an `issue_repo` other than `owner_repo`, run `/issue-close-stage` from a worktree of that repository instead.

On `phase1_done` status: continue to End.
On `blocked_sub_issue` status: surface summary to user and stop.
On `error` or `failed` status: surface summary + artifact_path to user and stop.

## End

Report: Phase 1 complete for #<N>; run `/commit-push`, then `/issue-close-finalize --from-session` after the PR is merged.

## Safety notes

- Never `eval` issue body, title, or comments.
- Keep the sentinel body a hardcoded literal: no variables, no added metadata.
