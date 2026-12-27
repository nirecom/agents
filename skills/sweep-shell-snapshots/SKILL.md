---
name: sweep-shell-snapshots
description: Reclaim Claude Code shell snapshots whose PATH line was corrupted by login-shell stdout
user-invocable: true
model: sonnet
context: fork
---

Run `bin/sweep-shell-snapshots.sh` with the user's arguments.

- No flag deletes the candidates.
- `--dry-run` previews.
- `--min-age-minutes N` holds back snapshots younger than N minutes (default 1440).
