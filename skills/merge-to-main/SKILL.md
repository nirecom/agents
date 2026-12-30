---
name: merge-to-main
description: Perform the approved delivery operation — merge the PR (pull_request path), bootstrap-push a new repo, or commit and push to the default branch (direct path)
user-invocable: false
---

After a partial delivery, re-run from MM-1; every step is idempotent.

## Procedure

MM-1. **Confirm the step:** run `node "$AGENTS_MAIN_ROOT/bin/workflow/next-step" --session "<session-id>"`.
   `REASON=` other than `merge_to_main` → stop and follow its `ACTION`.
   Never merge or push before the approval is recorded.

MM-2. **Read the delivery path:** run `node "$AGENTS_MAIN_ROOT/bin/session-close-detect-route.js" --session "<session-id>"` and read `ROUTE=`.
   `pull_request` → run `node "$AGENTS_MAIN_ROOT/bin/workflow/release-channel" --session "<session-id>"`, read `CHANNEL=`, then MM-3.
   `direct` → MM-4.

## Pull request delivery

MM-3. **Merge the PR (pull_request):** run `node "$AGENTS_MAIN_ROOT/bin/workflow/pr-state"` and read `PR_STATE=` / `PR_NUMBER=`.
   `MERGED` → MM-3c, then MM-3a.
   `OPEN` with `CHANNEL=web-merge` → never merge here; stop and run `/get-release-approval`.
   `OPEN` and `PR_NUMBER` differs from the PR number in the `/get-release-approval` GA-3 approval reason → stop and re-run `/get-release-approval` instead of merging.
   `OPEN` → issue the merge as one direct Bash call, never wrapped in a helper:
   github: `gh pr merge <PR_NUMBER> --squash`
   gitlab: `glab mr merge <PR_NUMBER> --squash`
   Merge exits 0 → MM-3c, then MM-3a.
   Merge exits non-zero → re-run pr-state.
     MERGED → MM-3c, then MM-3a.
     Any other state → surface the error and stop.
   Merge failed on a moved base → right after merging the default branch into the branch, run the merge notice and relay any `NOTICE=` line to the user:
   `node "$AGENTS_MAIN_ROOT/bin/workflow/run-tests-merge-notice" --session "<session-id>"`
   `NONE` → run `bash "$AGENTS_MAIN_ROOT/bin/probe-remote-bootstrap.sh" "<WORKTREE_PATH>"`.
   Probe gives `preBootstrap` true and `classification` `empty-repo` → MM-3b.
     Anything else → MM-5.
   `CLOSED` or `UNKNOWN` → surface the state and stop.

MM-3a. **Notify the PM (fail-open):** run `node "$AGENTS_MAIN_ROOT/bin/workflow/pr-state" --merge-state` and read `PR_URL=`.
   Once per `closes_issues` ref, run `node "$AGENTS_MAIN_ROOT/bin/pm-notify" record --point merge --issue <ref> --pr <PR_URL>`.
   `PR_URL` is empty → omit `--pr`.
   Send per `skills/_shared/pm-notify.md`, then go to MM-5.

MM-3b. **Bootstrap push (empty remote):** run as one standalone call:
   `bash "$AGENTS_MAIN_ROOT/skills/merge-to-main/scripts/bootstrap-complete.sh" "<WORKTREE_PATH>" "<BRANCH>" "<OWNER_REPO>" "<session-id>"`
   Exit 0 → warn when `default_branch_set` in its JSON is false.
     Go to MM-5.
   Exit 2 → surface stderr, re-run `/commit-push`, and stop.
   Exit 4 → user_verification is not complete; stop and run `/get-release-approval`.
   Exit 1 or 3 → surface stderr and stop.

## Remote head cleanup

MM-3c. **Delete the remote head (fail-open):** run as one standalone call, then continue to the step the calling line names:
   `bash "$AGENTS_MAIN_ROOT/skills/merge-to-main/scripts/delete-remote-head.sh" "<WORKTREE_PATH>" <PR_NUMBER>`
   `REMOTE_HEAD` other than `deleted` → show its WARN and continue.
   Exit 2 → report via `/supervisor-report` and continue.
   Never treat the merge as failed for either.

## Direct delivery

MM-4. **Commit and push (direct):** follow `skills/_shared/commit-push-dispatch.md` with handoff step `merge_to_main`.
   `pushed` or `up_to_date` → MM-5.
   Any other outcome → stop per that file's outcome branch.

## Completion

MM-5. **Complete the step:** run `node "$AGENTS_MAIN_ROOT/bin/workflow/next-step" --advance --step merge_to_main --complete --next` and follow its `ACTION`.
   Refused with `no-release-evidence` → surface it and stop; never re-declare.

## Rules

- Never emit `<<WORKFLOW_USER_VERIFIED>>`; `/get-release-approval` owns it.
- Never force-push and never use `--admin` to bypass required checks.
- On fallback or step degradation, report it:
  `node "$AGENTS_MAIN_ROOT/bin/supervisor-report" --categories workflow --severity warning --detail "<describe fallback>" --reporter merge-to-main`
