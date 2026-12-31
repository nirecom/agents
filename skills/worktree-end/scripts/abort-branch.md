# Abort branch — the cleanup after `/workflow-abort-accepted`

`worktree-end-driver.js` prints it on `REASON=workflow-aborted-cleanup`. Design: `docs/architecture/claude-code/workflow-abort.md`.
Nothing was delivered, so every step that needs a PR or a merge is skipped, and every safety step is kept.

Skipped:
- pr-state — `PR_STATE=NONE` would be misread as a bootstrap delivery.
- `capture-env.sh` — it needs a PR number and a merge SHA.
- The docs entry and the issue close — the change was not delivered.

Changed:
- `abort-branch.sh --session <sid>` replaces the uncommitted check and abandons the WIP marks this session holds; marks of another session are left with a warning.
- `abort-branch.sh --delete-branch` replaces `branch -D`; it keeps an unmerged branch.
- `next-step` ends with `ACTION=done` / `REASON=workflow-aborted`.
