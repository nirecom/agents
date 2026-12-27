---
name: sweep-branches
description: Reclaim merged-but-undeleted local and remote branches. Deletes by default; --dry-run to preview.
user-invocable: true
model: sonnet
context: fork
---

## Procedure

SB-1. Abort with a clear error if `$AGENTS_MAIN_ROOT` is unset.
SB-2. Run `bash "$AGENTS_MAIN_ROOT/bin/sweep-branches.sh"` with the user's flags verbatim.
   Add none of your own.
SB-3. Print its stdout verbatim.
   Do not summarize or filter.

## Rules

- Running with no flag deletes.
  - Only an explicit `--dry-run` previews.
- `--delete-no-pr` alone deletes no-PR local branches.
- After a remote deletion, `origin/<branch>` tracking refs persist until `git fetch --prune`.
