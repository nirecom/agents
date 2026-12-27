---
paths:
  - ".on-demand-only/never-match"
---
<!-- injection: on-demand-only - auto-injection disabled; the owning skill Reads it explicitly. -->

# Feature Branch Operations

When `ENFORCE_WORKTREE=on` (default), work only from a **linked worktree** on a feature branch.
A feature branch in the main worktree is still blocked.
Create the worktree with `/worktree-start` — see `worktree.md`.

## How to Start

Run `git switch -c <branch>`.

Branch names must be ASCII (`[a-zA-Z0-9]` + `-`, `_`, `/`).

## How to Finish

Push → `gh pr create` → merge via `/commit-push` or `/worktree-end`.

## When `ENFORCE_WORKTREE=off` (opt-out)

For genuinely trivial changes (one-line typo, lockfile-only update), set `ENFORCE_WORKTREE=off` in `.env`.
Re-enable it afterwards.

While off, still use a branch for:

- a multi-commit change meant to land as a single unit
- work in progress that would break main's CI or build
- high-risk changes (refactors, dependency upgrades, build config, installer changes)
- experimental work that may be abandoned
- collaborative work requiring pre-merge review

While off, work directly on main for:

- single-commit typo or doc fixes
- small already-verified config tweaks
- lockfile-only dependency additions
- investigation commits under 30 minutes
