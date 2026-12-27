---
paths:
  - ".on-demand-only/never-match"
---
<!-- injection: on-demand-only - auto-injection disabled; the owning skill Reads it explicitly. -->

# Operational Safety

**User escalation** below means Rule 2 of `rules/user-escalation.md`.

## System-State-Changing Operations

These categories require **user escalation**.
`hooks/enforce-system-ops.js` owns the exact commands.

| Category | Scope |
|---|---|
| A | Package install / uninstall / upgrade (system-wide) |
| B | Power (shutdown / restart / halt) |
| C | Service stop / disable / mask |
| D | Local user / group management |
| E | Registry (HKLM/HKCR) / boot config / system features |
| F | Disk / filesystem (format, partition, mkfs, raw `dd`, wsl unregister) |

## Diverged Main Worktree Recovery

When the main worktree branch is ahead of AND behind its remote, first run `git merge-base --is-ancestor origin/<branch>@{1} origin/<branch>`.

If it fails or cannot resolve `@{1}`, treat the remote history as rewritten and never merge:

- First choice: `git rebase --onto origin/<branch> origin/<branch>@{1} <branch>` — **user escalation required**.
- `@{1}` missing: ask the user for the pre-rewrite remote commit and use it in place of `origin/<branch>@{1}`; with none, stop and report.
- Only when no local commit exists: `git reset --hard origin/<branch>` — **user escalation required**.
- Show `git cherry` / `git range-diff` to the user as supporting information only; they miss a rewrite that changes trees.

If it succeeds, pick in this order:

1. `git merge --no-edit origin/<branch>` — **sanctioned**; run it directly.
2. `git rebase origin/<branch>` — **user escalation required**; only when no other device holds the same local commits.
3. `git reset --hard origin/<branch>` — **user escalation required**.
   - Discards local commits and all tracked changes.

Before any `git reset --hard`:

- Run `git status --porcelain`.
  - Save non-empty output with `git stash push` or a commit.
- Preserve local commits with `git branch backup-<date>`.

## Key and Secret Generation

Generate URL-safe passwords and secret keys with `/create-key`.
