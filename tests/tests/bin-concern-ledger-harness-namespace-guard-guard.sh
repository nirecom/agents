#!/usr/bin/env bash
# tests/tests/bin-concern-ledger-harness-namespace-guard-guard.sh
# Tests: tests/bin/bin-concern-ledger-reducer/namespace-guard.sh, tests/bin/bin-concern-ledger-reducer.sh
# Tags: concern-ledger, test-harness, namespace-guard, positive-control, TL2, scope:common, pwsh-not-required, split-group
# Namespace guard: self-defense, exclusions, and the report grader.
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

case_begin "nsg-guard-self" "tests/bin/bin-concern-ledger-reducer/namespace-guard.sh"
if [ -f "$CASE_DIR/cases-guard-self.sh" ]; then
    # shellcheck source=./bin-concern-ledger-harness-namespace-guard/cases-guard-self.sh
    . "$CASE_DIR/cases-guard-self.sh" || fail "case file failed to source: bin-concern-ledger-harness-namespace-guard/cases-guard-self.sh"
else
    fail "case file missing: bin-concern-ledger-harness-namespace-guard/cases-guard-self.sh"
fi
case_end

case_begin "nsg-exclusions" "tests/bin/bin-concern-ledger-reducer/namespace-guard.sh"
if [ -f "$CASE_DIR/cases-exclusions.sh" ]; then
    # shellcheck source=./bin-concern-ledger-harness-namespace-guard/cases-exclusions.sh
    . "$CASE_DIR/cases-exclusions.sh" || fail "case file failed to source: bin-concern-ledger-harness-namespace-guard/cases-exclusions.sh"
else
    fail "case file missing: bin-concern-ledger-harness-namespace-guard/cases-exclusions.sh"
fi
case_end

case_begin "nsg-parser" "tests/bin/bin-concern-ledger-reducer/namespace-guard.sh"
if [ -f "$CASE_DIR/cases-parser.sh" ]; then
    # shellcheck source=./bin-concern-ledger-harness-namespace-guard/cases-parser.sh
    . "$CASE_DIR/cases-parser.sh" || fail "case file failed to source: bin-concern-ledger-harness-namespace-guard/cases-parser.sh"
else
    fail "case file missing: bin-concern-ledger-harness-namespace-guard/cases-parser.sh"
fi
case_end

nsg_finish
