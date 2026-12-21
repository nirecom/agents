#!/usr/bin/env bash
# tests/hooks/feature-1794-stop-guard-exemptions-inherited-robustness.sh
# Tests: hooks/session-start.js, bin/workflow/lib/next-step/verdict.js, hooks/supervisor-guard.js, hooks/supervisor-guard/detect.js, hooks/stop-premature-stop-guard.js, hooks/workflow-state/lifecycle.js
# Tags: stop-hook, supervisor-guard, exemption, session-inherit, provenance, regression-1794, scope:issue-specific, pwsh-not-required, TL2, test-lang-exception:e2e

# One of the feature-1794-stop-guard-exemptions*.sh dispatchers, split for per-file test time; each
# sources its share of the fragments in tests/hooks/feature-1794-stop-guard-exemptions/. The suite
# overview and the TL3 gap are in the header of tests/hooks/feature-1794-stop-guard-exemptions.sh.
# This file: I8/I9 (next-step on an inherited downstream) and I12/I13 (guard scope and idempotency).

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
. "$CASE_DIR/i-guard-robustness.sh"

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
    make_tmp node_path seed_sup_armed run_next_step no_new_finding \
    mk_fixture_repo inh_node seed_upstream_and_inherit \
    inh_wf inh_guard inh_probe inh_anchor write_hang_transcript \
    run_I8 run_I9 run_I12 run_I13

# I8/I9/I12/I13 — session-inheritance adoption regression (#1794). Each known-gap row (#3113:
# SessionStart no longer adopts the upstream) sits in its own case, pinned in tests/test-debt-ledger.tsv.
case_begin "i8-next-step-autopersist-not-adoption" "hooks/session-start.js"
run_I8
case_end
case_begin "i9-next-step-advances-inherited" "bin/workflow/lib/next-step/verdict.js"
run_I9
case_end
case_begin "i12-c1-hang-blocks-c2" "hooks/supervisor-guard.js"
run_I12
case_end
case_begin "i13-c4-idempotent" "hooks/stop-premature-stop-guard.js"
run_I13
case_end

echo "Results: $PASS passed, $FAIL failed, $SKIP skipped"
[ "$FAIL" -gt 0 ] && exit 1
exit 0
