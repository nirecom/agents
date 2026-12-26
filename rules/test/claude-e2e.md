---
paths:
  - "tests/**"
---

# Testing with `claude -p`

When writing tests that spawn `claude -p`, three precautions are required:

1. **Launch through the helper** — `tl3_claude` (`tests/lib/tl3-claude.sh`) or
   `spawnTl3` / `spawnSyncTl3` (`tests/lib/tl3-claude.js`). It strips
   `CLAUDECODE`, whose inherited value makes `claude -p` refuse with a
   "nested sessions" error.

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
- Launch: only through the helper; `tests/tests/tl3-launch-model-guard.js` fails on a direct launch.
- Helper failure: turn it into FAIL, never SKIP or PASS — in bash, check `tl3_launch_failed <rc>` wherever a non-zero `claude` is accepted; in JS, let the exception through.
- Minimum launch: `claude` starts with no tool, MCP server, skill or CLAUDE.md; add back only what the test needs, with the options listed at the top of `tests/lib/tl3-claude.sh`.
- Tools: name each tool the prompt uses in `--tools`; `--allowedTools` only permits and adds none.
- Evidence: assert at least once that each tool, hook or skill you added shows up in the transcript or the hook's record; a "does not happen" case passes emptily without it.
- Fixture hygiene: write `settings.json` with only the hook under test; never include `disableBypassPermissionsMode`.
- Timeout: the helper stops `claude` after 180 s; change it with `--timeout <secs>` (JS: `timeoutMs`).
- Model: the helper pins the default; raise it with `--model` or `--agent-model` only in a test that exercises judgment.
- Output capture: prefer `--output-format json` for assertable structure; use `text` only when the assertion is on side-effect files.
- Session ID: let the helper generate it; pass `--session-id <uuid>` only when the test reads a file named after the id.
- Selection: list every file whose change can break the test in `# Tests:`, `settings.json` included when the test reads it; `docs/architecture/claude-code/e2e-testing.md` has the selection rule.
- Frontmatter: file carries `# Tests:` and `# Tags:` in the first 10 lines per `tests/skills/feature-689-frontmatter-convention.sh`.
- `# TL3 gap` block: required even on TL3 tests when a sibling TL2 is the day-to-day runner — document what TL3 could verify but this test does not.

## Canonical Template

Reference: `tests/hooks/TL3-hook-registered-deny.sh`.

## Hook Coverage Map

Per-hook TL3 coverage status and implementation order: `docs/architecture/claude-code/e2e-testing.md`.

