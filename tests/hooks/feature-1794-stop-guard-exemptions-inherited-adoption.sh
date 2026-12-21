#!/usr/bin/env bash
# tests/hooks/feature-1794-stop-guard-exemptions-inherited-adoption.sh
# Tests: hooks/workflow-state/lifecycle.js, hooks/session-start.js, hooks/stop-premature-stop-guard.js, hooks/supervisor-guard.js, hooks/workflow-state/state-io/events.js
# Tags: stop-hook, supervisor-guard, exemption, session-inherit, provenance, regression-1794, scope:issue-specific, pwsh-not-required, TL1, TL2, test-lang-exception:e2e

# One of the feature-1794-stop-guard-exemptions*.sh dispatchers, split for per-file test time; each
# sources its share of the fragments in tests/hooks/feature-1794-stop-guard-exemptions/. The suite
# overview and the TL3 gap are in the header of tests/hooks/feature-1794-stop-guard-exemptions.sh.
# This file: I1-I7 (real session-start.js inheritance) and the I10/I10b/I11/I14 predicate tables.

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
. "$CASE_DIR/i-inherited-adoption.sh"
# shellcheck source=/dev/null
. "$CASE_DIR/i-adoption-predicate.sh"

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
    make_tmp node_path seed_sup_armed seed_sup_error run_mark no_new_finding \
    mk_fixture_repo inh_node seed_upstream_and_inherit seed_recording_only \
    inh_wf inh_guard inh_probe inh_anchor pred_eval \
    run_I1 run_I2 run_I3 run_I4 run_I5 run_I6 run_I7 \
    run_I10 run_I10b run_I11 run_I14

# I1-I7 — session-inheritance adoption regression (#1794). Each known-gap row (#3113: SessionStart
# no longer adopts the upstream) sits in its own case, pinned in tests/test-debt-ledger.tsv.
case_begin "i1-inherited-projection-not-started" "hooks/workflow-state/lifecycle.js"
run_I1
case_end
case_begin "i2-c4-silent-on-inherited" "hooks/stop-premature-stop-guard.js"
run_I2
case_end
case_begin "i3-c2-silent-on-inherited" "hooks/supervisor-guard.js"
run_I3
case_end
case_begin "i4-mark-step-rearms-c4-c2" "hooks/stop-premature-stop-guard.js"
run_I4
case_end
case_begin "i5-recording-only-session-not-started" "hooks/workflow-state/lifecycle.js"
run_I5
case_end
case_begin "i6-unsettled-self-status-not-started" "hooks/workflow-state/lifecycle.js"
run_I6
case_end
case_begin "i7-severity-error-still-blocks-inherited" "hooks/supervisor-guard.js"
run_I7
case_end

# I10/I10b/I11/I14 — TL1 truth tables of the adoption predicate (i-adoption-predicate.sh).
case_begin "i10-predicate-single-variable-table" "hooks/workflow-state/lifecycle.js"
run_I10
case_end
case_begin "i10b-predicate-combinatorial-rows" "hooks/workflow-state/lifecycle.js"
run_I10b
case_end
case_begin "i11-predicate-event-ordering" "hooks/workflow-state/lifecycle.js"
run_I11
case_end
case_begin "i14-predicate-malformed-fails-closed" "hooks/workflow-state/lifecycle.js"
run_I14
case_end

echo "Results: $PASS passed, $FAIL failed, $SKIP skipped"
[ "$FAIL" -gt 0 ] && exit 1
exit 0
