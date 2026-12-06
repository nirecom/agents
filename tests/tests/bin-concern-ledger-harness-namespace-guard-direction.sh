#!/usr/bin/env bash
# tests/tests/bin-concern-ledger-harness-namespace-guard-direction.sh
# Tests: tests/bin/bin-concern-ledger-reducer/namespace-guard.sh, tests/bin/bin-concern-ledger-reducer.sh
# Tags: concern-ledger, test-harness, namespace-guard, positive-control, TL2, scope:common, pwsh-not-required, split-group
# Namespace guard: the owned-name derivation and both shadowing directions.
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

# owned-names.sh emits G5n and is used by cases-direction-b.sh only.
case_begin "nsg-owned-names" "tests/bin/bin-concern-ledger-reducer/namespace-guard.sh"
if [ -f "$CASE_DIR/owned-names.sh" ]; then
    # shellcheck source=./bin-concern-ledger-harness-namespace-guard/owned-names.sh
    . "$CASE_DIR/owned-names.sh" || fail "case file failed to source: bin-concern-ledger-harness-namespace-guard/owned-names.sh"
else
    fail "case file missing: bin-concern-ledger-harness-namespace-guard/owned-names.sh"
fi
case_end

case_begin "nsg-direction-a" "tests/bin/bin-concern-ledger-reducer/namespace-guard.sh"
if [ -f "$CASE_DIR/cases-direction-a.sh" ]; then
    # shellcheck source=./bin-concern-ledger-harness-namespace-guard/cases-direction-a.sh
    . "$CASE_DIR/cases-direction-a.sh" || fail "case file failed to source: bin-concern-ledger-harness-namespace-guard/cases-direction-a.sh"
else
    fail "case file missing: bin-concern-ledger-harness-namespace-guard/cases-direction-a.sh"
fi
case_end

case_begin "nsg-direction-b" "tests/bin/bin-concern-ledger-reducer/namespace-guard.sh"
if [ -f "$CASE_DIR/cases-direction-b.sh" ]; then
    # shellcheck source=./bin-concern-ledger-harness-namespace-guard/cases-direction-b.sh
    . "$CASE_DIR/cases-direction-b.sh" || fail "case file failed to source: bin-concern-ledger-harness-namespace-guard/cases-direction-b.sh"
else
    fail "case file missing: bin-concern-ledger-harness-namespace-guard/cases-direction-b.sh"
fi
case_end

nsg_finish
