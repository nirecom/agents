---
paths:
  - "tests/**"
---

## Test Execution Timeout — Portable Wrapper

Never use bare `timeout`.
macOS lacks it.

- Bash: `bash "$AGENTS_MAIN_ROOT/bin/run-with-timeout.sh" 180 <test-command>` (exits 124 on timeout).
- PowerShell (Pester) and pytest: run through `tests/run-all.sh`, which applies the 180 s.
  - Never add `run-with-timeout.sh` yourself.

Extend the timeout only when the test requires it (e.g., integration tests with real installs).
