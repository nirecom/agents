# Cleanup cascade — why each command is there

`worktree-end-driver.js` prints the commands; `worktree-end-driver/cascade.js` owns their order from WE-13 on.

- WE-10b / WE-18a — the cleanup-active marker brackets the removal, so that the supervisor OFF-block message fits a real cleanup.
- WE-10c — the CodeGraph daemon holds the index DB open; on Windows that lock makes WE-11 fail with EPERM.
- WE-11 / WE-12 — the removal is tried once; `cleanup-orphan-dir.js` then takes a leftover only when its gitlink proves it unregistered (#2875).
- WE-14 — the task directory is the parent of the removed worktree; "not empty" is forced only after the WE-5 inventory (#322).
- WE-15 — a squash merge makes a commit that `branch -d` does not recognise, hence `-D`.
  - The inline `WORKTREE_END_SKILL=1` is the authorization token of `enforce-worktree.js`; it also allows the `stash push` / `stash pop` of WE-16.
- WE-17 — the `doc-append` worker is the single writer of `docs/history.md` and `CHANGELOG.md` (#690), once per repository with a merged PR.
  - It writes through the GitHub API, and its per-PR markers prevent duplicates on a retry.
  - Manual recovery: `bash "$AGENTS_MAIN_ROOT/bin/compose-doc-append-entry" --notes <path> --branch <b> --pr <N> --closes-issues-count <K>`.
- WE-17a — clears the session's `refs/agents-review/` refs (`docs/architecture/claude-code/review-baseline.md`).
