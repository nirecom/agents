#!/usr/bin/env bash
# Tests: hooks/stop-confirm-plan-guard.js, hooks/confirm-checkpoint.js, hooks/workflow-mark.js, hooks/user-prompt-submit-turn-id.js
# Tags: stop-confirm-plan-guard, hook, TL3, run-e2e, scope:common, plan-url, fail-open, plan-link, test-lang-exception:e2e
#
# Issue #943 — per-hook seam TL3 test: stop-confirm-plan-guard.js (Stop).
# A per-turn marker fixture is placed in the sandbox that the runner pins via the
# WORKFLOW_STATE_DIR + WORKFLOW_PLANS_DIR pair (#1799); a live `claude -p`
# session triggers the Stop hook, which reads and deletes the marker via
# readAndDeleteTurnMarkers(). Assert marker present before, absent after.
# Layer: TL3 (live claude -p session, real Stop firing, real turn marker).
set -euo pipefail

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"

[ -x "$SCRIPT_CHECKOUT_ROOT/bin/get-config-var" ] || exit 77
"$SCRIPT_CHECKOUT_ROOT/bin/get-config-var" --is-off RUN_TL3 off && exit 77
command -v claude >/dev/null 2>&1 || exit 77

ERRORS=0
pass() { echo "PASS: $1"; }
fail() { echo "FAIL: $1"; ERRORS=$((ERRORS + 1)); }

# shellcheck source=tests/hooks/TL3-hook-stop-confirm-plan-guard/helpers.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/hooks/TL3-hook-stop-confirm-plan-guard/helpers.sh"
# shellcheck source=tests/hooks/TL3-hook-stop-confirm-plan-guard/main.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/hooks/TL3-hook-stop-confirm-plan-guard/main.sh"
# shellcheck source=tests/hooks/TL3-hook-stop-confirm-plan-guard/continuation.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/hooks/TL3-hook-stop-confirm-plan-guard/continuation.sh"

echo ""
echo "=== Results ==="
if [ "$ERRORS" -eq 0 ]; then
    echo "All tests passed"
else
    echo "$ERRORS test(s) failed"
    exit 1
fi
