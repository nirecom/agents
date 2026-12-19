---
name: merge-to-main
description: Perform the approved delivery operation — merge the PR (pull_request path), bootstrap-push a new repo, or commit and push to the default branch (direct path)
user-invocable: false
---

Perform the delivery operation the user approved in `/get-release-approval`, then complete the `merge_to_main` step.
Every step is idempotent: a re-run after a partial delivery resumes without repeating a landed operation.

## Procedure

MM-1. **Confirm the step:** run `node "$AGENTS_MAIN_ROOT/bin/workflow/next-step" --session "<session-id>"`.
   `REASON=` other than `merge_to_main` → stop and follow its `ACTION`; never merge or push before the approval is recorded.

MM-2. **Read the delivery path:** run `node "$AGENTS_MAIN_ROOT/bin/session-close-detect-route.js" --session "<session-id>"` and read `ROUTE=` (the recorded `delivery_path`).
   `pull_request` → run `node "$AGENTS_MAIN_ROOT/bin/workflow/release-channel" --session "<session-id>"` and read `CHANNEL=`, then MM-3.
   `direct` → MM-4.

## Pull request delivery

MM-3. **Merge the PR (pull_request):** run `node "$AGENTS_MAIN_ROOT/bin/workflow/pr-state"` and read `PR_STATE=` / `PR_NUMBER=`.
   `MERGED` → already delivered; run MM-3c, then go to MM-5.
   `OPEN` with release-channel `CHANNEL=web-merge` → the human merges on the web; never merge here — stop and run `/get-release-approval`.
   `OPEN` and `PR_NUMBER` differs from the PR number in the `/get-release-approval` GA-3 approval reason → stop and re-run `/get-release-approval` instead of merging.
   `OPEN` → issue the merge as one direct Bash call, never wrapped in a helper:
   github: `gh pr merge <PR_NUMBER> --squash`
   gitlab: `glab mr merge <PR_NUMBER> --squash`
   Merge exits 0 → MM-3c, then MM-3a.
   Merge exits non-zero → re-run pr-state; MERGED → MM-3c, then MM-3a; any other state → surface the error and stop.
   The merge failed because the base moved and the default branch was then merged into the branch → right after that merge, run `node "$AGENTS_MAIN_ROOT/bin/workflow/run-tests-merge-notice" --session "<session-id>"` and relay any `NOTICE=` line to the user.
   `NONE` → run `bash "$AGENTS_MAIN_ROOT/bin/probe-remote-bootstrap.sh" "<WORKTREE_PATH>"`; `preBootstrap` true with `classification` `empty-repo` (the `/commit-push` outcome was `bootstrap_pending`) → MM-3b; otherwise go to MM-5, which accepts an earlier bootstrap push and refuses when `/commit-push` never opened the PR.
   `CLOSED` or `UNKNOWN` → surface the state and stop.

MM-3a. **Notify the PM (fail-open):** run `node "$AGENTS_MAIN_ROOT/bin/pm-notify" record --point merge --issue <ref>` once per `closes_issues` ref, send per `skills/_shared/pm-notify.md`, then go to MM-5.

MM-3b. **Bootstrap push (empty remote):** run `bash "$AGENTS_MAIN_ROOT/skills/merge-to-main/scripts/bootstrap-complete.sh" "<WORKTREE_PATH>" "<BRANCH>" "<OWNER_REPO>" "<session-id>"` as one standalone call.
   Exit 0 → read `bootstrap_commit_sha`, `default_branch_set`, and `pushed_ref` from its JSON; warn when `default_branch_set` is false; go to MM-5.
   Exit 2 → the remote is no longer empty; surface stderr, re-run `/commit-push`, and stop.
   Exit 4 → user_verification is not complete; stop and run `/get-release-approval` (never emit USER_VERIFIED here).
   Exit 1 or 3 → surface stderr and stop.

## Remote head cleanup

MM-3c. **Delete the remote head (fail-open):** run `bash "$AGENTS_MAIN_ROOT/skills/merge-to-main/scripts/delete-remote-head.sh" "<WORKTREE_PATH>" <PR_NUMBER>` as one standalone call, then continue to the step the calling line names.
   `REMOTE_HEAD` other than `deleted` → show its WARN and continue; exit 2 → report via `/supervisor-report` and continue; either way, never treat the merge as failed.

## Direct delivery

MM-4. **Commit and push (direct):** follow `skills/_shared/commit-push-dispatch.md` with handoff step `merge_to_main`.
   `pushed` or `up_to_date` → MM-5.
   Any other outcome → stop per that file's outcome branch.

## Completion

MM-5. **Complete the step:** run `node "$AGENTS_MAIN_ROOT/bin/workflow/next-step" --advance --step merge_to_main --complete --next` and follow its `ACTION`.
   A refusal (`no-release-evidence`) means the delivery is not observable yet — surface it and stop; never re-declare.

## Rules

- Never emit `<<WORKFLOW_USER_VERIFIED>>` here — `/get-release-approval` owns it.
- Issue each merge command as a bare Bash call so the merge gate sees it.
- Never force-push and never use `--admin` to bypass required checks.
- On fallback or step degradation: `node "$AGENTS_MAIN_ROOT/bin/supervisor-report" --categories workflow --severity warning --detail "<describe fallback>" --reporter merge-to-main`.
