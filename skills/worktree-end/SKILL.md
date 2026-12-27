---
name: worktree-end
description: Inventory gitignored state and clean up a git worktree after the delivery is complete
user-invocable: false
---

## Procedure

Read `rules/github-issues.md` and `rules/coding.md` before WE-4.
Read `rules/mid-workflow-findings.md` before WE-6.

### Precondition — delivery settled or workflow aborted
Run `node "$AGENTS_MAIN_ROOT/bin/workflow/next-step" --session "<session-id>"` and branch on its `REASON=`.
- `REASON=cleanup` → continue.
- `REASON=workflow-aborted-cleanup` → take the Abort branch below.
- `REASON=workflow-aborted` → stop, clean nothing, and tell the user the worktree and branch belong to the session-downstream.
- Any other → stop and follow its `ACTION`; never merge or push from this skill.

### Abort branch — REASON=workflow-aborted-cleanup
Follow `$AGENTS_MAIN_ROOT/skills/worktree-end/scripts/abort-branch.md` in place of the steps below.

### WE-1 — Resolve <PLANS_DIR>
Follow `skills/_shared/resolve-plans-dir.md`.

### WE-2 — Pre-flight
- Run `node "$AGENTS_MAIN_ROOT/bin/detect-forge-type" --repo-dir . --field type`.
- Run `glab --version` for `gitlab`, `gh --version` otherwise.
  - If not found, abort with installation guidance.
- Abort unless `git rev-parse --git-common-dir` differs from `git rev-parse --git-dir` (linked worktree).

### WE-3 — Unstaged tracked-file check
Skip when a WORKFLOW_OFF or WORKTREE_OFF session marker is active.
Run `bash "$AGENTS_MAIN_ROOT/bin/check-unstaged-tracked.sh" "$WORKTREE_PATH"`.
- rc=0 → continue.
- rc=1 → display stdout and abort.
  - Offer `git add`, `git stash push -u`, or `<<WORKFLOW_ENFORCE_WORKFLOW_OFF: {reason}>>` to bypass.
- rc=2/3 → surface stderr and abort.

### WE-4 — PR number resolution
Run `node "$AGENTS_MAIN_ROOT/bin/workflow/pr-state"`.
Read `PR_STATE=` and take `<PR_NUMBER>` from `PR_NUMBER=`.
- `PR_STATE=NONE` → bootstrap delivery: set `BOOTSTRAP_MODE=1` and `BOOTSTRAP_COMMIT_SHA` from `git rev-parse HEAD` for WE-8.
- `PR_STATE=UNKNOWN` (lookup failed) → stop and surface its stderr; never treat it as bootstrap.
- Never push or create a PR here.

### WE-5 — Gitignored state inventory
Run `node "$AGENTS_MAIN_ROOT/skills/worktree-end/scripts/resolve-dir-expand.js"` once and pass its output to both passes as `dir_expand`.
Dispatch the `worktree-backup` worker twice per `skills/_shared/worker-dispatch.md`.
Dispatch both with payload `worktree_path`, `branch`, `docker_check: true`, `dir_expand`, `artifact_dir`, `mode`.
Use payload sequence suffix `-1` for Pass 1 and `-2` for Pass 2.
Serial by dependency (SC-S): both passes write the same backup directory.
Start Pass 2 only after Pass 1 returns (`skills/_shared/subagent-concurrency.md`).

**Pass 1 — `mode: "dry_run"`**: `status: failed` → stop.
- Otherwise proceed to Pass 2, even when the file count is 0.

**Pass 2 — `mode: "execute"`**:
- `status: failed` → stop.
- `status: partial` → warn and continue.
- `status: copied` → set `BACKUP_MANIFEST_PATH` from `artifact_path`.
- Summary contains `NOT preserved` → before the cleanup cascade, warn the user of data loss and prompt manual rescue.

### WE-6 — Last-chance findings
Append any outstanding BugsFound / RelatedTasks / NextTasks to `<worktree>/WORKTREE_NOTES.md` per `rules/mid-workflow-findings.md`.
Never append after this step: later findings are excluded from the Final Report.

### WE-7 — Promote WORKTREE_NOTES entries to issues
Run the pass in `skills/_shared/notes-promotion.md` whatever the notes contain; no later step can reach them.
Resolve the path with `node "$AGENTS_MAIN_ROOT/bin/worktree-notes-triage.js" resolve --caller worktree-end --worktree "$WORKTREE_PATH"`, then follow NP-1..NP-11.
Exclude `## History Notes` and `## Changelog Notes`.
Continue to WE-8 in every outcome.

### WE-8 — Env collection + JSON persist
Resolve `SID` by the command below.
When empty, use `$CLAUDE_CODE_SESSION_ID`.
- `awk '/^Session-ID:/{sub(/^Session-ID:[[:space:]]*/,""); sub(/\r/,""); print; exit}' "$WORKTREE_PATH/WORKTREE_NOTES.md"`

Run as **one Bash call**, with `BOOTSTRAP_MODE` and `BOOTSTRAP_COMMIT_SHA` exported on a bootstrap delivery:
- `bash "$AGENTS_MAIN_ROOT/skills/worktree-end/scripts/capture-env.sh" "<worktree>" "<owner>/<repo>" "<backup-dir>" "$SID"`
- `<backup-dir>` = `<main-worktree-root>/.worktree-backup/<branch>/`

On a non-zero exit, stop and skip WE-9 onward: removing the worktree without a notes backup loses the notes.
Run `node "$AGENTS_MAIN_ROOT/bin/supervisor-write-alert" --session-id "$SID" --set-alert-eligible-phase post_final_report_window`.

### WE-9 — Switch CWD to main worktree
Stay in the linked worktree until this step.
Resolve the main root from the worktree's `.git` file, then run `cd "<main-worktree-root>"` as its own Bash call.

### WE-9a — Release the session worktree binding
Only after the WE-9 `cd`, call the native `ExitWorktree` tool per `skills/_shared/worktree-transition.md`.
Skip silently when it is unavailable.

### WE-11..WE-18 — Cleanup cascade
Run only after the settled delivery and inventory.
Read `rules/ops.md` before the first destructive step and pass every deletion through its recovery-options-first decision path.
Read `$AGENTS_MAIN_ROOT/skills/worktree-end/scripts/cleanup-cascade.md` and issue each of its commands separately, WE-10b through WE-18a.
If WE-11 is blocked (CWD lock / busy), follow WE-12.
- Never emit an escape-hatch sentinel (WORKTREE_OFF / WORKFLOW_OFF) to unblock it.

## Rules
- Take no destructive step on wait, abort or error paths, except the Abort branch.
- Never merge, push, or emit the release-approval sentinel here — `/get-release-approval` and `/merge-to-main` own them.
- Never run `git worktree remove --force`.
- Run `git branch -D` only in WE-15, with the inline `WORKTREE_END_SKILL=1` env prefix.
- Clean an orphan directory with `hooks/cleanup-orphan-dir.js`, never `rm -rf`.
- Keep secret values out of the backup manifest.
- On fallback or step degradation, run the command below.
  - `node "$AGENTS_MAIN_ROOT/bin/supervisor-report" --categories workflow --severity warning --detail "<describe fallback>" --reporter worktree-end`
