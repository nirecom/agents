---
paths:
  - "tests/**"
---

# Testing with `claude -p`

When writing tests that spawn `claude -p`, three precautions are required:

1. **Unset `CLAUDECODE`** — Claude Code sets this env var in its session.
   Child processes inherit it, causing `claude -p` to refuse with
   "nested sessions" error. Always `unset CLAUDECODE` before the call.

2. **Use minimal settings.json** — Copying `claude-global/settings.json` into
   the test repo also copies `disableBypassPermissionsMode: disable`, which
   neutralizes `--dangerously-skip-permissions` and causes a hang.
   Write only the hooks needed by the test:
   ```json
   { "hooks": { "PostToolUse": [...] } }
   ```

3. **WSL-via-Windows bridge masks both issues** — When Claude Code on WSL
   runs through the native Windows binary, `CLAUDECODE` is not propagated
   into the WSL shell and user settings are read from the Windows profile.
   Tests that pass on WSL may still fail on macOS native. Always verify
   these tests on a true native environment.

## Acceptance Criteria for `claude -p` Tests

- Skip-gate (TL3): `[ -x "$SCRIPT_CHECKOUT_ROOT/bin/get-config-var" ] || exit 77` then `"$SCRIPT_CHECKOUT_ROOT/bin/get-config-var" --is-off RUN_TL3 off && exit 77` before invoking `claude -p`.
- Skip-gate: `command -v claude >/dev/null 2>&1 || exit 77`.
- Process hygiene: `unset CLAUDECODE` before invocation.
- Fixture hygiene: write `settings.json` with only the hook under test; never include `disableBypassPermissionsMode`.
- Timeout: wrap `claude -p` in `run_with_timeout 180` per [`test/macos-timeout.md`](macos-timeout.md).
- Model: launch through `tl3_claude` (`tests/lib/tl3-claude.sh`) or `tests/lib/tl3-claude.js`; a direct launch needs a `tl3-claude-direct: <reason>` marker and `--model`.
- Output capture: prefer `--output-format json` for assertable structure; use `text` only when the assertion is on side-effect files.
- Session ID: pass `--session-id <fixed-uuid>` so the hook's state file is deterministic.
- Frontmatter: file carries `# Tests:` and `# Tags:` in the first 10 lines per `tests/skills/feature-689-frontmatter-convention.sh`.
- `# TL3 gap` block: required even on TL3 tests when a sibling TL2 is the day-to-day runner — document what TL3 could verify but this test does not.

## Canonical Template

Reference: `tests/feature-644-agent-delegation/phase5-main-transcript-no-delegated-output.sh` (real `claude -p` test currently gated on `RUN_TL3`).

## Hook Coverage Map

Per-hook TL3 coverage status and implementation order: `docs/architecture/claude-code/e2e-testing.md`.

