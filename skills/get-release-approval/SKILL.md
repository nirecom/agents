---
name: get-release-approval
description: Run the release preflight, then obtain the user release approval (the single issuer of WORKFLOW_USER_VERIFIED)
user-invocable: false
---

Only this skill emits `<<WORKFLOW_USER_VERIFIED: reason>>`.
Protocol: `skills/_shared/user-verified.md`.

## Procedure

Run `node "$AGENTS_MAIN_ROOT/skills/get-release-approval/scripts/get-release-approval-driver.js" --at start --session <session-id>`.
Follow what each call prints until it hands over to the next step.
It goes on only when the current step is `user_verification`, or the wait is `web-merge-pending` or `web-merge-not-ready`.

Other files name its parts by these ids:

GA-1. **PM review**, before the preflight and on the web-merge path too.

GA-3. **The sentinel reason:**
   - pull_request: `<PR_URL> — approving merge to main`, or `<PR_URL> merged via web UI` after a merge on the web.
   - Direct path (no PR): a one-line summary of what will be committed and pushed.

GA-4. **After a web merge:** notify the PM (fail-open), then follow `next-step`.

## Web-merge wait

- web_merge_pending: start `wait-web-merge.sh` with `run_in_background: true`; raise no `AskUserQuestion` and emit no sentinel. <!-- askuser-none -->
- web_merge_done → GA-4; web_merge_closed or web_merge_blocked → show the reason and stop.
- `WEB_MERGE=timeout` → tell the human, in the conversation language, that polling ended and any message after the merge resumes the flow.

## Rules

- Emit the sentinel at most once per approval; after Deny, only when the `Stop` hook asks for it.
- Emit `<<WORKFLOW_REPRODUCTION_UNVERIFIED_ACCEPTED: reason>>` only after the user approved the printed waiver question.
- Never merge, push, or commit here.
