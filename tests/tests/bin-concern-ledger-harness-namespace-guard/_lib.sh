# shellcheck shell=bash
# Tests: tests/bin/bin-concern-ledger-reducer/namespace-guard.sh
# Tags: concern-ledger, test-harness, namespace-guard, positive-control, TL2, scope:common, pwsh-not-required
# Shared by the -direction/-guard/-integration entrypoints; sourced after the harness.
# WHY: the reducer dispatcher sources a real library and the case files into the shell that
# owns its pass/fail counters; either can shadow the other and the suite would still pass.
# A guard that never fires is indistinguishable from none, so checks are control PAIRS.

SUITE_DIR="$AGENTS_ROOT/tests/bin/bin-concern-ledger-reducer"
GUARD="$SUITE_DIR/namespace-guard.sh"
DISPATCHER="$AGENTS_ROOT/tests/bin/bin-concern-ledger-reducer.sh"
LIB="$AGENTS_ROOT/bin/lib/concern-ledger.sh"
TIMEOUT="$AGENTS_ROOT/bin/run-with-timeout.sh"

# pass/fail and the PASS/FAIL counters are tests/lib/harness.sh's.
# Fixture isolation (rules/test/fixture-isolation.md): dual-pinned plans dir,
# no inherited session id, neutral CWD.
TMPDIR_BASE=$(mktemp -d)
trap 'cd / 2>/dev/null; rm -rf "$TMPDIR_BASE"' EXIT
export WORKFLOW_STATE_DIR="$TMPDIR_BASE/workflow-state"
export WORKFLOW_PLANS_DIR="$TMPDIR_BASE/plans"
mkdir -p "$WORKFLOW_STATE_DIR" "$WORKFLOW_PLANS_DIR"
unset CLAUDE_CODE_SESSION_ID 2>/dev/null || true
export AGENTS_MAIN_ROOT="$AGENTS_ROOT"

WORK="$TMPDIR_BASE/work"
mkdir -p "$WORK"
cd "$TMPDIR_BASE" || exit 1

# Implementation presence. Reported as a FAILURE (never SKIP) so the suite exits
# non-zero until the guard exists.
for _f in "$GUARD" "$LIB"; do
    if [[ ! -f "$_f" ]]; then
        echo "SKIP-BLOCKED: ${_f#"$AGENTS_ROOT/"} not implemented yet"
        fail "implementation missing: ${_f#"$AGENTS_ROOT/"} (the cases below fail for this reason)"
    fi
done

# shellcheck source=./scenarios.sh
. "$CASE_DIR/scenarios.sh" || exit 1

nsg_finish() {
    echo ""
    echo "=== Results: $PASS passed, $FAIL failed ==="
    if [[ $FAIL -eq 0 ]]; then
        echo "All tests passed."
        exit 0
    fi
    exit 1
}
