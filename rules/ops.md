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

When the main worktree branch is ahead of AND behind its remote, run this with the main worktree as the cwd:

`node "$AGENTS_MAIN_ROOT/bin/procedure-steps" diverged-main --at start --session <session-id>`

- Follow each printed `NEXT_HINT` until it says the procedure ends.
- `git merge --no-edit origin/<branch>`, when printed, is **sanctioned**; run it directly.
- Any `git rebase` or `git reset --hard`: **user escalation required**.
- Never merge when the remote history was rewritten.

## Key and Secret Generation

Generate URL-safe passwords and secret keys with `/create-key`.
