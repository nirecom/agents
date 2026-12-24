---
name: get-release-approval
description: Run the release preflight, then obtain the user release approval (the single issuer of WORKFLOW_USER_VERIFIED)
user-invocable: false
---

Obtain the user's final release approval for the `user_verification` step.
This skill is the only issuer of `<<WORKFLOW_USER_VERIFIED: reason>>`; protocol and preflight branches: `skills/_shared/user-verified.md`.

## Procedure

GA-1. **Confirm the step:** run `node "$AGENTS_MAIN_ROOT/bin/workflow/next-step" --session "<session-id>"`.
   `REASON=` `web-merge-pending` or `web-merge-not-ready` → continue to GA-2; its preflight decides the wait.
   Any other `REASON=` than `user_verification` → do not emit; follow its `ACTION` instead.

   **PM review** (part of GA-1): when `skills/_shared/pm-pre-pr-contact.md` PPC-1 finds an assigned PM, run its `## Review request` (user_verified) before GA-2, on the web-merge path too; continue only after the PM's OK, or after this sequence: the user chooses the conventional audit, you run `WORKFLOW_CONVENTIONAL_AUDIT_CHOSEN`, and the user selects Allow in the permission dialog that this run opens.

GA-2. **Preflight:** run `bash "$AGENTS_MAIN_ROOT/skills/get-release-approval/scripts/preflight.sh" --session "<session-id>"` as one standalone call.
   Handle `RUN_TL4=`, `GATE_RC=`, and the `CATEGORY:` lines per `skills/_shared/user-verified.md` "Preflight".
   `PREFLIGHT=web_merge_*` → raise no `AskUserQuestion`; follow that file's "Web-merge channel" (the web merge is the only approval). <!-- askuser-none -->
   `PREFLIGHT=blocked` with `PREFLIGHT_REASON` naming `bug-fix session` → the reproduction-gap handling below.
      - **Reproduction gap:** write the reproduction steps to a scratchpad `.sh` and run `node "$AGENTS_MAIN_ROOT/bin/workflow/reproduction-evidence" run --session "<session-id>" --script <path>`, then rerun GA-2.
         Write that script to exit 0 when the bug no longer reproduces and non-zero when it does.
         On a non-zero exit go back to the fix or take the waiver below; never rewrite the script to make it pass.
      - No reproduction possible → ask `AskUserQuestion` (`metadata.source=reproduction-evidence.waive`) with the reason; on approval run `echo "<<WORKFLOW_REPRODUCTION_UNVERIFIED_ACCEPTED: <reason>>>"` as its own Bash call, then `node "$AGENTS_MAIN_ROOT/bin/workflow/reproduction-evidence" disclose --session "<session-id>"`, then rerun GA-2; on Deny stop without the sentinel.
   Any other `PREFLIGHT=blocked` → show `PREFLIGHT_REASON` and its recovery (settle the THIS_PR_OPEN findings, rebase or update the branch, resolve conflicts, wait for CI or reviews, mark the PR ready), then stop without the sentinel.
   `PREFLIGHT=merged_on_web` → the PR was merged outside this session; continue to GA-3 with a reason that says so.
   `PREFLIGHT=ok` → continue to GA-3.
   `PREFLIGHT=web_merge_done` → the human merged on the web; no sentinel; go to GA-4.
   `PREFLIGHT=web_merge_closed` or `web_merge_blocked` → show `PREFLIGHT_REASON`, then stop without the sentinel.
   `PREFLIGHT=web_merge_pending` → no sentinel; go to GA-2b.
      - Its waiting reply shows `PR_URL` as the PR the human merges on the web.
      - The next line of that reply is the text after `PREFLIGHT_NOTE=`, verbatim, when the preflight printed one.

GA-3. **Present the PR, then emit the sentinel** per `skills/_shared/user-verified.md` "Protocol": end the turn on the `bin/pr-link` line, and echo the sentinel as its own Bash call when that Protocol allows it.
   On the direct path (no PR) skip the presentation and emit directly.
   Reason on the pull_request path: `<PR_URL> — approving merge to main` (or `<PR_URL> merged via web UI` for `merged_on_web`); `<PR_URL>` is the full URL of the `pr:` line, never the number alone.
   Reason on the direct path: a one-line summary of what will be committed and pushed.
   Deny → answer the user's comment and end the turn; do not echo until the `Stop` hook asks for it.

## Web-merge wait

GA-2b. **Wait for the web merge:** run `bash "$AGENTS_MAIN_ROOT/skills/get-release-approval/scripts/wait-web-merge.sh" --session "<session-id>" --repo "<WORKTREE_PATH>"` with `run_in_background: true`, then end the turn with the waiting reply of `PREFLIGHT=web_merge_pending`.
   On its completion notice read `WEB_MERGE=`: `merged` → GA-4; `closed` → say the PR was closed without merge and stop; `error` → surface its stderr and stop; `already-running` → end the turn (a poller already waits).
   `WEB_MERGE=timeout` → tell the human, in the conversation language, that polling has ended and that any message sent after the merge resumes the flow, then end the turn.

## Completion

GA-4. **Continue:** after a web merge, run `node "$AGENTS_MAIN_ROOT/bin/pm-notify" record --point merge --issue <ref>` once per `closes_issues` ref and send per `skills/_shared/pm-notify.md` (fail-open); then run `node "$AGENTS_MAIN_ROOT/bin/workflow/next-step" --session "<session-id>"` and follow its `ACTION`.

## Rules

- Emit the sentinel at most once per approval, and never before the preflight returns `ok` or `merged_on_web`.
- Never merge, push, or commit here — `/merge-to-main` performs the delivery operation.
- Never emit on a blocked preflight or while waiting for CI; after Deny, emit only when the `Stop` hook asks for it.
- Never emit on the web-merge channel (`web_merge_*`): the human's merge on the web is the approval.
