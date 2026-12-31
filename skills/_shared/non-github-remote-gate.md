# Non-GitHub Remote Gate — Shared Protocol

Put this call in a SKILL.md before it invokes `gh`:

`bash "$AGENTS_MAIN_ROOT/bin/detect-non-github.sh" "<context-label>" || <skip-action>`

- Exit 0: GitHub, or unknown (fail-open) — use `gh`. Exit 1: non-GitHub — skip `gh`.
- `<skip-action>`: `NON_GITHUB=1` when the skill continues without `gh`, `exit 0` when it ends there.
- State in the skill what exit 1 skips and what still runs.
- The gate judges the codehost only, whatever `FORGE_TRACKER` selects.
  - Forge resolution lives in `hooks/lib/forge-router.js`.

## Current consumers

Keep this list in sync when adding or removing a consumer.

- `skills/commit-push/scripts/commit-push-driver.js` Phase 1 pre-flight
- `skills/issue-close-stage/SKILL.md` Pre-flight
- `skills/issue-close-finalize/SKILL.md` Pre-flight — own `scripts/pre-flight.sh`, not the wrapper
- `bin/workflow/workflow-init-driver`, run by `/workflow-init` WI-2 — reads `NON_GITHUB=1` from its environment (not yet migrated)
- `skills/issue-create/scripts/issue-create-driver.js` — own `detectForgeType` call, not the wrapper
