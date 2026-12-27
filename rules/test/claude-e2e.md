---
paths:
  - "tests/**"
---

# Testing with `claude -p`

Verify these tests on a true native environment: a pass on WSL through the native Windows binary hides nested-session and settings failures.

## Acceptance Criteria for `claude -p` Tests

- Skip-gate (TL3): `[ -x "$SCRIPT_CHECKOUT_ROOT/bin/get-config-var" ] || exit 77` then `"$SCRIPT_CHECKOUT_ROOT/bin/get-config-var" --is-off RUN_TL3 off && exit 77` before invoking `claude -p`.
- Skip-gate: `command -v claude >/dev/null 2>&1 || exit 77`.
- Launch: only through `tl3_claude` (`tests/lib/tl3-claude.sh`) or `spawnTl3` / `spawnSyncTl3` (`tests/lib/tl3-claude.js`).
- Helper failure: turn it into FAIL, never SKIP or PASS.
  - In bash, check `tl3_launch_failed <rc>` wherever a non-zero `claude` is accepted.
  - In JS, let the exception through.
- Minimum launch: `claude` starts with no tool, MCP server, skill or CLAUDE.md.
  - Add only what the test needs, with the options at the top of `tests/lib/tl3-claude.sh`.
- Tools: name each tool the prompt uses in `--tools`; `--allowedTools` only permits and adds none.
- Evidence: assert at least once that each tool, hook or skill you added shows up in the transcript or the hook's record.
- Fixture hygiene: write `settings.json` with only the hook under test, e.g. `{ "hooks": { "PostToolUse": [...] } }`.
- Never copy `claude-global/settings.json` or include `disableBypassPermissionsMode`: it causes a hang.
- Timeout: the helper stops `claude` after 180 s; change it with `--timeout <secs>` (JS: `timeoutMs`).
- Model: keep the helper's default; raise it with `--model` or `--agent-model` only in a test that exercises judgment.
- Output capture: prefer `--output-format json`; use `text` only when the assertion is on side-effect files.
- Session ID: let the helper generate it; pass `--session-id <uuid>` only when the test reads a file named after the id.
- Selection: list in `# Tests:` every file whose change can break the test, `settings.json` included when the test reads it.
- Frontmatter: put `# Tests:` and `# Tags:` in the first 10 lines.
- `# TL3 gap` block: required even on a TL3 test when a sibling TL2 is the day-to-day runner.
  - State what TL3 could verify but this test does not.

## Canonical Template

`tests/hooks/TL3-hook-registered-deny.sh`

## Hook Coverage Map

Per-hook TL3 coverage, implementation order and the selection rule: `docs/architecture/claude-code/e2e-testing.md`.
