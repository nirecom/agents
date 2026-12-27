---
paths:
  - "install/**"
  - "**/*.ps1"
  - "**/*.nsi"
  - "**/*.iss"
---

# Installer & System Configuration

## System Configuration Principles

System stability is the top priority. Even if the user requests it:

- Never write a registry entry before verifying that it works.
  - If the app ignores externally written entries, abandon the approach.
- Never patch binary or encrypted config files to inject settings.

Delete a registry entry that turns out to be ineffective before proceeding with any other fix.

## System-Wide Package Managers

- Get explicit user approval (Rule 2 of `rules/user-escalation.md`) before any system-wide package install, uninstall, or upgrade.
- Per-repo and user-scope variants (e.g. `npm install` without `-g`, `pip install --user`) need no approval.
- Never set `SYSTEM_OPS_APPROVED` in an installer script or inline.
  - Only the operator exports it before launching Claude Code.

## Winget Install

Always check `$LASTEXITCODE` after `winget install`.
Report a failure with the exit code and re-run guidance.
