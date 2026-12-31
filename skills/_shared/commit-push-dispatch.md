# Commit-Push Dispatch — Shared Procedure

`<STEP>` is `push_branch` for `/commit-push`, `merge_to_main` for `/merge-to-main`.

## Stage

Stage each file you intend to commit explicitly with `git add`.
Exclude the `settings.json` `model` and `effort` fields.

## Dispatch

From the worktree root, run `node "$AGENTS_MAIN_ROOT/bin/procedure-steps" commit-push-dispatch --at start --session <session-id> --result <STEP>`.
Under `--wip` or a WORKFLOW_OFF / WORKTREE_OFF session marker, and only then, add `--input <file>` holding `{"wip": true}`.
Follow each printed `NEXT_HINT` until it says the procedure ends.

- It runs `bin/check-unstaged-tracked.sh` (skipped as WIP), and WIP becomes `wip_mode: true`.
- It dispatches the `commit-push` worker per `skills/_shared/worker-dispatch.md` WD-CP.

Payload keys (optional ones: `payloadSpec` in `hooks/lib/worker-dispatch-registry.js`): `commit_message`, `branch`, `worktree_path`, `session_id`.
Write `commit_message` and the PR text yourself.

## Outcomes

The CLI records each outcome per `skills/_shared/handoff-record.md` and prints what to do next.

On `branch_mismatch` or `this_pr_open`: record blocked.
On `staging_incomplete` or `staging_check_failed`: record blocked.
On `commit_timeout` or `gate_blocked`: record blocked.
On `push_failed` or `conflict`: record blocked.
On `bootstrap_pending` (no remote default branch, nothing pushed): record blocked; the caller's own step decides what follows.
On `pushed` or `up_to_date`: record landed.
On `pr_created` or `pr_reused`: record landed.
