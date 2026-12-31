#!/usr/bin/env bash
# tests/hooks/feature-1997-mechanism-failure.sh
# Tests: hooks/lib/mechanism-failure.js, hooks/lib/protected-basenames.js, hooks/workflow-state/state-io/zombie-cleanup.js, hooks/stop-premature-stop-guard.js
# Tags: mechanism-failure, stall-detection, supervisor-report, stall-reported, idempotency, ordering, security, path-traversal, regression-1997, scope:issue-specific, pwsh-not-required, TL1, TL2

# Issue #1997 — mechanism failures: m-detect.sh (M1-M5, detection), n-reporter.sh
# (M6-M12, once-per-finding report), o-security.sh (O1-O3, hostile session id).
# TL3 gap (what this test does NOT catch): the finding landing under Claude Code's
# own environment, and a real overnight session reaching this path (the wiring is in
# tests/hooks/feature-1979-stall-regression.sh). Mitigation: WORKFLOW_USER_VERIFIED
# preflight, bin/check-verification-gate.sh category: hook-registration

set -u

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
if command -v cygpath >/dev/null 2>&1; then
    _SCRIPT_CHECKOUT_ROOT_NODE="$(cygpath -m "$SCRIPT_CHECKOUT_ROOT")"
else
    _SCRIPT_CHECKOUT_ROOT_NODE="$SCRIPT_CHECKOUT_ROOT"
fi
RWT="$SCRIPT_CHECKOUT_ROOT/bin/run-with-timeout.sh"

unset CLAUDE_CODE_SESSION_ID

PASS=0; FAIL=0; SKIP=0
pass() { echo "PASS: $1"; PASS=$((PASS + 1)); }
fail() { echo "FAIL: $1"; FAIL=$((FAIL + 1)); }
skip() { echo "SKIP: $1"; SKIP=$((SKIP + 1)); }

_FRAG="$SCRIPT_CHECKOUT_ROOT/tests/hooks/feature-1997-mechanism-failure"
# shellcheck source=/dev/null
. "$_FRAG/helpers.sh"
# shellcheck source=/dev/null
. "$_FRAG/m-detect.sh"
# shellcheck source=/dev/null
. "$_FRAG/n-reporter.sh"
# shellcheck source=/dev/null
. "$_FRAG/o-security.sh"

# A partially-sourced fragment leaves its functions undefined, and `set -u` only
# reports that to stderr while the suite still exits 0 — a suite that silently
# stopped testing. Name the gap loudly instead.
require_defined() {
    local missing=""
    for fn in "$@"; do
        command -v "$fn" >/dev/null 2>&1 || missing="$missing $fn"
    done
    if [ -n "$missing" ]; then
        echo "FAIL: suite bootstrap — fragments did not define:$missing"
        exit 1
    fi
}
require_defined make_tmp node_path seed_in_flight detect assert_detect \
    report_once reported_entries reported_keys sup_state_path run_c4 \
    run_M1 run_M2 run_M3 run_M4 run_M5 run_M6 run_M7 run_M8 run_M9 \
    run_M10 run_M11 run_M12 run_O1 run_O2 run_O2b run_O3

echo "=== #1997: mechanism-failure detection and once-per-finding reporting ==="

run_M1; run_M2; run_M3; run_M4; run_M5
run_M6; run_M7; run_M8; run_M9; run_M10; run_M11; run_M12
run_O1; run_O2; run_O2b; run_O3

echo ""
echo "Passed: $PASS  Failed: $FAIL  Skipped: $SKIP"
[ "$FAIL" -eq 0 ] || exit 1
exit 0
