---
paths:
  - ".on-demand-only/never-match"
---
<!-- injection: on-demand-only - auto-injection disabled; the owning skill Reads it explicitly. -->

# Worktree Operations

- Start a worktree with `/worktree-start` and end it (merge + cleanup) with `/worktree-end`.
- Never call `git worktree add` / `git worktree remove` directly.
- Enter a worktree per `skills/_shared/worktree-transition.md` `## Entry`.
- With `ENFORCE_WORKTREE=on` (default), use the main worktree for merge/pull only; write from a linked worktree.
- With `ENFORCE_WORKTREE=off` in agents config (`.env`), direct main work is allowed for trivial changes only; set it when the isolation cost exceeds the benefit.
- To lift enforcement for one session, run `/enforce-workflow-off`.
- When the main worktree branch is ahead of AND behind its remote, recover per `rules/ops.md` "Diverged Main Worktree Recovery".
- Branch naming and flow: `rules/branch.md`. Full lifecycle: `docs/parallel-sessions.md`.

## Standard Path

Layout: `<base>/<task-name>/<repo-name>`.

- **base**: `<repo>/.claude/worktrees`, or `WORKTREE_BASE_DIR` in agents config (`.env`) for one base shared by every repo.
- Get the base from `bin/worktree-base`; never rebuild it by hand.
- **task-name**: short identifier (`[a-zA-Z0-9][a-zA-Z0-9_-]*`), shared across repos.
