---
name: worktree-end
description: Inventory gitignored state and clean up a git worktree after the delivery is complete
user-invocable: false
---

## Procedure

Read `rules/github-issues.md`, `rules/coding.md` and `rules/mid-workflow-findings.md` first.
Read `rules/ops.md` before the first deletion and pass every deletion through its recovery-options-first decision path.

Run this in the linked worktree, and follow what each call prints:
`node "$AGENTS_MAIN_ROOT/skills/worktree-end/scripts/worktree-end-driver.js" --at start --session <session-id>`

- After an abort (`REASON=workflow-aborted-cleanup`) the driver prints the reduced cleanup of `skills/worktree-end/scripts/abort-branch.md`.
- Issue each printed command separately.
- Stay in the linked worktree until the driver prints the `cd`.

### WE-5 — Gitignored state inventory
Dispatch the `worktree-backup` worker per `skills/_shared/worker-dispatch.md`: `mode: "dry_run"`, then, once it returned, `mode: "execute"`.
The driver publishes both with payload `worktree_path`, `branch`, `docker_check: true`, `dir_expand`, `artifact_dir`, `mode`.
Serial by dependency (SC-S): both passes write the same backup directory (`skills/_shared/subagent-concurrency.md`).
Pass each result to the driver, `status: copied`, `status: partial` or `status: failed` included.

### Before the removal
- WE-6: append the last findings; later ones are excluded from the Final Report.
- WE-7: run `skills/_shared/notes-promotion.md` whatever the notes contain; no later step can reach them.
  - Its callsite is `node "$AGENTS_MAIN_ROOT/bin/worktree-notes-triage.js" resolve --caller worktree-end --worktree "<worktree>"`.
- WE-9: after the printed `cd`, call the native `ExitWorktree` tool.

### Cleanup cascade
- WE-11: the removal of the worktree, tried once.
- WE-15: the deletion of the branch, only once git no longer lists the worktree.
- WE-17: the `doc-append` worker, per `skills/_shared/worker-dispatch.md`, writes `docs/history.md` and `CHANGELOG.md`.

## Rules
- Take no destructive step on wait, abort or error paths, except those the driver prints.
- Never merge, push, or emit the release-approval sentinel here — `/get-release-approval` and `/merge-to-main` own them.
- Never run `git worktree remove --force`.
- Never emit an escape-hatch sentinel (WORKTREE_OFF / WORKFLOW_OFF) to unblock the removal.
- Run `git branch -D` only as the driver prints it.
- Clean an orphan directory with `hooks/cleanup-orphan-dir.js`, never `rm -rf`.
- Keep secret values out of the backup manifest.
- On fallback or step degradation, run the command below.
  - `node "$AGENTS_MAIN_ROOT/bin/supervisor-report" --categories workflow --severity warning --detail "<describe fallback>" --reporter worktree-end`
