---
name: get-release-approval
description: Run the release preflight, then obtain the user release approval (the single issuer of WORKFLOW_USER_VERIFIED)
user-invocable: false
---

Only this skill emits `<<WORKFLOW_USER_VERIFIED: reason>>`.
Protocol: `skills/_shared/user-verified.md`.

## Procedure

GA-1. **Confirm the step:** run `node "$AGENTS_MAIN_ROOT/bin/workflow/next-step" --session "<session-id>"`.
   - `REASON=` `user_verification`, `web-merge-pending` or `web-merge-not-ready` → continue.
   - Any other → do not emit, follow its `ACTION`.
   - **PM review:** when `skills/_shared/pm-pre-pr-contact.md` PPC-1 finds an assigned PM, run its `## Review request` (user_verified) before GA-2, on the web-merge path too.
     - Continue only after the PM's OK, or after the user chooses the conventional audit, you run `WORKFLOW_CONVENTIONAL_AUDIT_CHOSEN`, and the user selects Allow in its permission dialog.

GA-2. **Preflight:** run `bash "$AGENTS_MAIN_ROOT/skills/get-release-approval/scripts/preflight.sh" --session "<session-id>"`.
   Handle `RUN_TL4=`, `GATE_RC=` and `CATEGORY:` per `skills/_shared/user-verified.md` "Preflight", then act on `PREFLIGHT=`:
   - `ok` → GA-3.
   - `merged_on_web` → GA-3 with a reason that says so.
   - `web_merge_*` → raise no `AskUserQuestion` and emit no sentinel; follow that file's "Web-merge channel". <!-- askuser-none -->
     - `web_merge_done` → GA-4.
     - `web_merge_pending` → GA-2b.
     - `web_merge_closed` or `web_merge_blocked` → show `PREFLIGHT_REASON` and stop.
   - `blocked` naming `bug-fix session` → "Reproduction gap" below.
   - Any other `blocked` → show `PREFLIGHT_REASON` and stop without the sentinel.

GA-3. **Emit the sentinel** per `skills/_shared/user-verified.md` "Protocol".
   On the direct path (no PR), skip the PR presentation.
   - pull_request reason: `<PR_URL> — approving merge to main`, or `<PR_URL> merged via web UI` for `merged_on_web`.
     - `<PR_URL>` is the full URL of the `pr:` line.
   - Direct reason: a one-line summary of what will be committed and pushed.

## Reproduction gap

- Write the reproduction steps to a scratchpad `.sh` that exits 0 when the bug no longer reproduces and non-zero when it does.
- Run `node "$AGENTS_MAIN_ROOT/bin/workflow/reproduction-evidence" run --session "<session-id>" --script <path>`, then rerun GA-2.
- On a non-zero exit, go back to the fix or take the waiver; never rewrite the script to make it pass.
- Waiver, when no reproduction is possible: ask `AskUserQuestion` (`metadata.source=reproduction-evidence.waive`) with the reason.
  - On Deny stop without the sentinel.
  - On approval run, as its own Bash call, `echo "<<WORKFLOW_REPRODUCTION_UNVERIFIED_ACCEPTED: <reason>>>"`.
  - Then run `node "$AGENTS_MAIN_ROOT/bin/workflow/reproduction-evidence" disclose --session "<session-id>"` and rerun GA-2.

## Web-merge wait

GA-2b. Run `bash "$AGENTS_MAIN_ROOT/skills/get-release-approval/scripts/wait-web-merge.sh" --session "<session-id>" --repo "<WORKTREE_PATH>"` with `run_in_background: true`.
   End the turn with the waiting reply of "Web-merge channel" (`PR_URL` first).
   On its completion notice, act on `WEB_MERGE=`:
   - `merged` → GA-4.
   - `closed` → say the PR was closed without merge and stop.
   - `error` → surface its stderr and stop.
   - `already-running` → end the turn.
   - `WEB_MERGE=timeout` → tell the human, in the conversation language, that polling ended and any message after the merge resumes the flow.
     End the turn.

## Completion

GA-4. **Notify the PM after a web merge (fail-open):** run `node "$AGENTS_MAIN_ROOT/bin/workflow/pr-state" --merge-state` and read `PR_URL=`.
   Once per `closes_issues` ref, run `node "$AGENTS_MAIN_ROOT/bin/pm-notify" record --point merge --issue <ref> --pr <PR_URL>`.
   `PR_URL` is empty → omit `--pr`.
   Send per `skills/_shared/pm-notify.md`.
   Then run `node "$AGENTS_MAIN_ROOT/bin/workflow/next-step" --session "<session-id>"` and follow its `ACTION`.

## Rules

- Emit the sentinel at most once per approval, only after `ok` or `merged_on_web`; after Deny, only when the `Stop` hook asks for it.
- Never merge, push, or commit here.
