#!/usr/bin/env bash
# tests/bin/feature-2431-run-tests-baseline-ledger-inherit.sh
# Tests: bin/run-tests-baseline
# Tags: run-tests, baseline, ledger, inherit, scope:issue-specific, pwsh-not-required, TL2, dup-group-keep:time-hard-limit
# One split group of the run-tests-baseline suite (feature-2431-run-tests-baseline.sh): the ledger
# inheritance case, moved out because it drove that dispatcher's median over the test-time HARD row (#3093).
# Preamble and parts: feature-2431-run-tests-baseline/_entry.sh.
# TL3 gap: a real session's failing_tests seeding is tested by tests/hooks/feature-2431-run-tests-failing-list.sh.

set -uo pipefail
SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# shellcheck source=./feature-2431-run-tests-baseline/_cache.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/bin/feature-2431-run-tests-baseline/_cache.sh"
# shellcheck source=../lib/harness.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"
# shellcheck source=./feature-2431-run-tests-baseline/_entry.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/bin/feature-2431-run-tests-baseline/_entry.sh"

case_begin "baseline-ledger-inherit" "bin/run-tests-baseline"
run_ledger_inherit_cases
case_end

rtb_entry_finish
