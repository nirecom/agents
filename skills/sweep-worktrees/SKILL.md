---
name: sweep-worktrees
description: Reclaims zombie linked worktrees (and their branches) that /worktree-end could not remove due to Windows CWD lock or similar.
user-invocable: true
model: sonnet
context: fork
---

## Procedure

SWT-1. If `$AGENTS_MAIN_ROOT` is unset, stop with a clear error.
SWT-2. Run the sweeper with only the user's flags, verbatim.
   - It deletes unless `--dry-run` is given:
     `bash "$AGENTS_MAIN_ROOT/bin/sweep-worktrees.sh" [--dry-run] [--force] [--min-age-hours N] [--ci-mode] [--repo <dir>]...`
SWT-3. Print its stdout verbatim.
   Do not summarize or filter.

## Manual cleanup

For what the sweeper refuses to remove:

- `unowned leftover: <path>`: a basename match is not ownership proof.
  Inspect the directory by hand.
  Still registered: `git worktree remove`.
  Not registered: `rm -rf` only after its contents are confirmed disposable.
- Inert legacy markers: `find <clones root> -type f -path '*/.git/info/pending-branch-delete' -delete`.
