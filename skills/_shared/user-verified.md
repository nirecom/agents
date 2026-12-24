# User Verification — Shared Protocol

`<<WORKFLOW_USER_VERIFIED: reason>>` is the **final** approval from the user before
releasing the work (merge or direct push). Emit it exactly once, at the moment the user is
asked "is this ready to ship?".

## Who emits

`/get-release-approval` is the only emitter. It runs as the `user_verification` step, after `/commit-push` opened the PR (pull_request path) and before `/merge-to-main`.
Never emit it from any other skill or step — on the pull_request path the user approves the merge of a specific PR, so the PR must exist first.

## Preflight — risk-category gate (#833)

Run `bash "$AGENTS_MAIN_ROOT/skills/get-release-approval/scripts/preflight.sh" --session "<session-id>"` once as one standalone call.
It first resolves TL4 readiness with the sanctioned reader `confirm-off RUN_TL4 off` and prints the verdict as `RUN_TL4=`.
It then runs `bin/check-verification-gate.sh` and prints its exit as `GATE_RC=` followed by the classifier's `CATEGORY:` lines (`CATEGORY: <token>\tQUESTION: <text>`).
It ends with `PREFLIGHT=` and `PREFLIGHT_REASON=` for the PR mergeability check.
A bug-fix session also prints `PREFLIGHT_NOTE=` with its reproduction result; write the text after it where "Protocol" or "Web-merge channel" says.

### RUN_TL4 gate (precedes all modes)

- `OFF` (RUN_TL4 off — the default; unset counts as off) → TL4 verification is not enabled; do not raise any `AskUserQuestion`; log each `CATEGORY:` line to `WORKTREE_NOTES.md ## Unverified Categories` with the annotation `skipped: RUN_TL4=off (TL4 verification not enabled)`; then proceed to Protocol, skipping the Interactive / Non-interactive / Failure branches below. <!-- askuser-none -->
- In this off path, if `GATE_RC` is 2 or 3 (classifier failed): still raise no `AskUserQuestion`; emit one stderr warning and skip the category trace; then proceed to Protocol. No ask can ever occur when RUN_TL4=off. <!-- askuser-none -->
- `ON` (RUN_TL4 on) → run the preflight branches below unchanged.
- `ERROR` (config read failed) → fail-safe to the on path; run the preflight branches below unchanged; never silence the gate on an ambiguous read.

### Interactive mode (default)

Count matched categories:
- **Zero matches** → no risk category. Skip the gate; proceed to Protocol.
- **One match** → single-choice AskUserQuestion (`metadata.source=user-verified.tl4-single`) using the `QUESTION:` text. Options: `Yes — verified` / `No — skip verification this time`. `Yes`: proceed. `No`: proceed but log the unverified category to `WORKTREE_NOTES.md ## Unverified Categories`.
- **Multiple matches** → single multi-select AskUserQuestion (`metadata.source=user-verified.tl4-multi`) with one option per category (label = `QUESTION:` text), plus `Skip all — proceed without verification`. Selected categories are verified. Unselected categories are logged to `WORKTREE_NOTES.md ## Unverified Categories`. Emission proceeds regardless.

### Non-interactive mode

When `$CI` or `$CLAUDE_NON_INTERACTIVE` is set:
- Skip AskUserQuestion. <!-- askuser-none -->
- Emit one stderr warning per matched category: `WARNING: verification-gate category <token> not interactively confirmed (non-interactive mode).`
- Log each matched category to `WORKTREE_NOTES.md ## Unverified Categories`.
- Proceed with sentinel emission.

### Web-merge channel

`PREFLIGHT=web_merge_*` (pull_request + `AUTO_MERGE_PR=off`) → raise no `AskUserQuestion` in any mode and never emit the sentinel; log matched categories as in Non-interactive mode. <!-- askuser-none -->
The human's merge on the web is the only approval; `/get-release-approval` owns the wait.
In the reply that starts the wait, write the PR URL and then the text after `PREFLIGHT_NOTE=` verbatim on its own line, outside any code fence.

### Failure mode

`GATE_RC=3` → fail-safe. In interactive mode ask "Verification gate could not run — proceed anyway?" (Yes/No). In non-interactive mode: log warning, proceed.

This gate runs after `check-unstaged-tracked.sh` and before the `WORKFLOW_USER_VERIFIED` sentinel. The two guards are orthogonal.

## Protocol

**Present the PR first:** run `node "$AGENTS_MAIN_ROOT/bin/pr-link" --session "<session-id>"` as one standalone call.
Write its `pr: <url> (#<N> <sha7>)` line verbatim as the last line of your reply and end the turn there.
When the preflight printed `PREFLIGHT_NOTE=`, write the text after it verbatim on its own line right before the `pr:` line.
When it prints no `pr:` line, follow the guidance it prints; write neither the line nor the PR URL, and do not echo the sentinel.
When the Stop hook's continue does not come, wait for the user's reply, then write the line again and end the turn.
Echo the sentinel only after that continue (under `WORKFLOW_OFF`, after the user's reply), as its own Bash call:

    echo "<<WORKFLOW_USER_VERIFIED: {reason}>>"

The `: <reason>` is mandatory — describe what the user is approving; `/get-release-approval` GA-3 owns its format.
Set the Bash `description` to the same sentence, PR URL included, so the permission dialog shows it.

`hooks/confirm-checkpoint.js` denies the echo when the local HEAD and the PR head differ, or the PR head changed after it was shown: push or pull, then present again with `bin/pr-link`.
It also denies with `reproduction-unreadable` when a bug fix has no result to show: follow the exits the denial names.
On a match it surfaces the dialog context itself; do not pre-print its staged files or `pr=` line in chat.

**User answers the dialog**

- **Allow** → proceed to the next step (`/merge-to-main`).
- **Deny** → answer the user's comment and end the turn. Do not echo until the `Stop` hook asks for it.

## Notes

- Detection is on `tool_input.command` matching the sentinel form. Sentinel strings in
  stdout (cat/grep output) do not trigger the hook.
- Unverified categories are persisted to WORKTREE_NOTES.md ## Unverified Categories so /worktree-end can show them in the final summary.
- When `RUN_TL4=off` the preflight raises no ask and matched categories are logged with the `skipped: RUN_TL4=off` annotation; on classifier error the log is skipped and only a stderr warning is emitted.
