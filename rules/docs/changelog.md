---
paths:
  - "CHANGELOG.md"
  - "docs/CHANGELOG.md"
---

## CHANGELOG.md Rules

Write only changes the user feels:
- A serious bug got fixed, or the fix introduced a new known issue.
- Behaviour changes — workflow steps, command outputs, defaults.
- Configuration changes — new env vars, renamed or removed options, breaking format changes.

Put internal function / module / hook names in `history.md`, never here.
Append with `doc-append CHANGELOG.md` (no `--commits`).
Under `ENFORCE_WORKTREE=on`, write the bullets (public repos only) to `WORKTREE_NOTES.md` `## Changelog Notes` instead.
`/worktree-end` WE-17 appends them.
