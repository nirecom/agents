# Commit-Push Dispatch — Shared Procedure

`<STEP>` is `push_branch` for `/commit-push`, `merge_to_main` for `/merge-to-main`.

## Stage

Stage each file you intend to commit explicitly with `git add`.
Exclude the `settings.json` `model` and `effort` fields.
Run `bash "$AGENTS_MAIN_ROOT/bin/check-unstaged-tracked.sh"` from the worktree root.
rc=1 → `git add` the files it prints, `git stash push -u -- <file>`, or pass `--wip` (`git -c workflow.wip=1 commit`).
rc=2/3 → surface stderr and abort.
Under a WORKFLOW_OFF or WORKTREE_OFF session marker, skip this check.

## Dispatch

Dispatch to the `commit-push` worker per `skills/_shared/worker-dispatch.md` WD-CP.
Run the non-blocking pre-check first: `bash "$AGENTS_MAIN_ROOT/bin/check-sibling-uncommitted.sh"`.
Resolve `PLANS_DIR` and `ENFORCE_WORKTREE` before dispatching.
Payload keys (optional ones: `payloadSpec` in `hooks/lib/worker-dispatch-registry.js`): `commit_message`, `branch`, `worktree_path`, `session_id`.
Set `artifact_dir` to `PLANS_DIR` and `worktree_path` to `git rev-parse --show-toplevel`.
Set `wip_mode: true` whenever `--wip` or a WORKFLOW_OFF / WORKTREE_OFF session marker applies, and only then.
Never write the run_tests completion note in `pr_body_template`; the worker appends it.
Pass `closes_issues` as the `hooks/lib/parse-closes-issues.js` records verbatim (`{number, repo?}` objects), never as bare numbers.

## Outcomes

Record per `skills/_shared/handoff-record.md` with `handoff-append`: blocked → `--class D --step <STEP> --key commit-push:blocked`; landed → `--class E --step <STEP> --key commit-push:pushed`.
On `branch_mismatch`: record blocked, re-derive `branch` from `git rev-parse --abbrev-ref HEAD` in that worktree, and re-run; never re-dispatch the same value.
On `staging_incomplete` or `staging_check_failed`: surface summary + artifact_path, record blocked, and stop.
On `commit_timeout`: surface summary + artifact_path, record blocked, and stop.
After a `commit_timeout`, never assume nothing was committed: report the HEAD and index.lock state the summary gives.
Never delete index.lock yourself.
On `gate_blocked`: surface the summary verbatim, record blocked, complete the workflow step it names, and re-run the caller; never retry by another route.
On `push_failed` or `conflict`: surface summary + artifact_path, record blocked, and stop.
On `this_pr_open`: surface the summary verbatim, record blocked, and stop without completing `<STEP>`.
On `bootstrap_pending` (no remote default branch, nothing pushed): record blocked; the caller's own step decides what follows.
On `pushed` (no PR): report the branch and record landed.
On `pr_created` or `pr_reused`: take the PR number from the summary, never write the PR URL in the reply, and record landed.
On `up_to_date` (nothing to commit or push): report it as success and record landed.
