---
paths:
  - "install/**"
  - "tests/install/**"
---

# Installer Testing

For silent installers (NSIS, Electron-builder, etc.):

- **Async completion**: poll for the expected artifacts with a timeout.
  - Never trust process exit, since `Start-Process -Wait` waits only for the parent.
- **Variable install paths**: check all candidate paths, per-user and per-machine (e.g., `%LOCALAPPDATA%\Programs\` and `%ProgramFiles%\`).
- **Silent failure**: verify the installed artifact exists.
  - Exit code 0 does not guarantee success (e.g., `/S /currentuser`).
- **Idempotency**: verify that a re-install succeeds with consistent artifacts, PATH/env additions do not duplicate, and version-pinned installs give the same result.
