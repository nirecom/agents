#!/usr/bin/env bash
# tests/tests/bin-concern-ledger-harness-namespace-guard-integration.sh
# Tests: tests/bin/bin-concern-ledger-reducer/namespace-guard.sh, tests/bin/bin-concern-ledger-reducer.sh
# Tags: concern-ledger, test-harness, namespace-guard, positive-control, TL2, scope:common, pwsh-not-required, split-group
# Namespace guard: the real load order and the dispatcher wiring.
# TL3 gap: the scenarios drive the guard through a stand-in harness, not a full run of
# the real dispatcher; the reducer suite in tests/run-all.sh covers that before merge.
set -uo pipefail

AGENTS_ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
CASE_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/bin-concern-ledger-harness-namespace-guard"
SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# shellcheck source=../lib/harness.sh
. "$AGENTS_ROOT/tests/lib/harness.sh" || exit 1

# shellcheck source=./bin-concern-ledger-harness-namespace-guard/_lib.sh
. "$CASE_DIR/_lib.sh" || exit 1

case_begin "nsg-real-order" "tests/bin/bin-concern-ledger-reducer/namespace-guard.sh"
if [ -f "$CASE_DIR/cases-real-order.sh" ]; then
    # shellcheck source=./bin-concern-ledger-harness-namespace-guard/cases-real-order.sh
    . "$CASE_DIR/cases-real-order.sh" || fail "case file failed to source: bin-concern-ledger-harness-namespace-guard/cases-real-order.sh"
else
    fail "case file missing: bin-concern-ledger-harness-namespace-guard/cases-real-order.sh"
fi
case_end

case_begin "nsg-wiring" "tests/bin/bin-concern-ledger-reducer.sh"
if [ -f "$CASE_DIR/cases-wiring.sh" ]; then
    # shellcheck source=./bin-concern-ledger-harness-namespace-guard/cases-wiring.sh
    . "$CASE_DIR/cases-wiring.sh" || fail "case file failed to source: bin-concern-ledger-harness-namespace-guard/cases-wiring.sh"
else
    fail "case file missing: bin-concern-ledger-harness-namespace-guard/cases-wiring.sh"
fi
case_end

nsg_finish
