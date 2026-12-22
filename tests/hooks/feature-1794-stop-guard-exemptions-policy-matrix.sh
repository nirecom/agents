#!/usr/bin/env bash
# tests/hooks/feature-1794-stop-guard-exemptions-policy-matrix.sh
# Tests: hooks/lib/stop-exemption-policy.js, hooks/stop-premature-stop-guard.js, hooks/supervisor-guard.js, bin/workflow/lib/next-step/verdict.js
# Tags: stop-hook, supervisor-guard, exemption, exemption-matrix, regression-1794, scope:issue-specific, pwsh-not-required, TL1, TL2, test-lang-exception:e2e

# One of the feature-1794-stop-guard-exemptions*.sh dispatchers, split for per-file test time; each
# sources its share of the fragments in tests/hooks/feature-1794-stop-guard-exemptions/. The suite
# overview and the TL3 gap are in the header of tests/hooks/feature-1794-stop-guard-exemptions.sh.
# This file: M1-M3, EXEMPTION_MATRIX cross-checked against each consumer's real implementation.

set -u

# isolation (#2512): pin state and plans dirs once for this file
_ISOLATION_TMP_ROOT="$(mktemp -d)"; readonly _ISOLATION_TMP_ROOT
mkdir -p "$_ISOLATION_TMP_ROOT/workflow-state" "$_ISOLATION_TMP_ROOT/plans"
export WORKFLOW_STATE_DIR="$_ISOLATION_TMP_ROOT/workflow-state" WORKFLOW_PLANS_DIR="$_ISOLATION_TMP_ROOT/plans"
trap 'rm -rf "$_ISOLATION_TMP_ROOT"' EXIT

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
if command -v cygpath >/dev/null 2>&1; then
    _SCRIPT_CHECKOUT_ROOT_NODE="$(cygpath -m "$SCRIPT_CHECKOUT_ROOT")"
else
    _SCRIPT_CHECKOUT_ROOT_NODE="$SCRIPT_CHECKOUT_ROOT"
fi
RWT="$SCRIPT_CHECKOUT_ROOT/bin/run-with-timeout.sh"
CASE_DIR="$SCRIPT_CHECKOUT_ROOT/tests/hooks/feature-1794-stop-guard-exemptions"
export TEST_FIXTURE_GROUP=feature-1794-stop-guard-exemptions

# shellcheck source=tests/lib/harness.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"

# shellcheck source=/dev/null
. "$CASE_DIR/helpers.sh"
# shellcheck source=/dev/null
. "$CASE_DIR/m-policy-matrix.sh"

# Sourced-fragment sanity gate — the why is in tests/hooks/feature-1794-stop-guard-exemptions.sh.
require_defined() {
    local missing="" fn
    for fn in "$@"; do
        declare -f "$fn" >/dev/null 2>&1 || missing="$missing $fn"
    done
    if [ -n "$missing" ]; then
        echo "FATAL: partial source — these functions are not defined:$missing" >&2
        echo "       (check the '. \$CASE_DIR/...' lines above and each fragment's syntax)" >&2
        echo ""
        echo "Results: 0 passed, 1 failed, 0 skipped"
        exit 1
    fi
}
require_defined \
    pass fail skip f1794_assert_eq \
    make_tmp node_path seed_started seed_preinit seed_raw_state seed_corrupt_state \
    seed_sup_armed seed_sup_error seed_write_code_in_flight seed_pause_marker age_file \
    run_c4 run_c2 run_mark run_next_step \
    run_M1a run_M1b run_M1c run_M1d run_M1e run_M2 run_M3a run_M3b run_M3c

# M1-M3 — EXEMPTION_MATRIX cross-checks (M1-e is the #1665 write-code-in-flight
# row that replaced background-work)
case_begin "m1a-matrix-keys-match-c4-exemptions" "hooks/lib/stop-exemption-policy.js"
run_M1a
case_end
case_begin "m1b-matrix-structural-contract" "hooks/lib/stop-exemption-policy.js"
run_M1b
case_end
case_begin "m1c-next-step-column-matches-real-next-step" "hooks/lib/stop-exemption-policy.js"
run_M1c
case_end
case_begin "m1d-non-marker-rows-decision-phase" "hooks/lib/stop-exemption-policy.js"
run_M1d
case_end
case_begin "m1e-step-in-flight-row-real-consumers" "hooks/stop-premature-stop-guard.js"
run_M1e
case_end
case_begin "m2-first-exemption-semantics" "hooks/lib/stop-exemption-policy.js"
run_M2
case_end
case_begin "m3a-c4-only-row-does-not-reach-c2" "hooks/supervisor-guard.js"
run_M3a
case_end
case_begin "m3b-c2-quiet-layer-is-session-quiet" "hooks/supervisor-guard.js"
run_M3b
case_end
case_begin "m3c-c2-true-rows-exact-set" "hooks/lib/stop-exemption-policy.js"
run_M3c
case_end

echo "Results: $PASS passed, $FAIL failed, $SKIP skipped"
[ "$FAIL" -gt 0 ] && exit 1
exit 0
