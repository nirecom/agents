#!/usr/bin/env bash
# tests/bin/feature-3088-baseline-carry-base-order.sh
# Tests: bin/run-tests-baseline, bin/lib/run-tests-baseline-carry.sh
# Tags: run-tests, baseline, carry, order, cli, scope:issue-specific, pwsh-not-required, TL2, budget, monotonic
# #3088 C2 for the base stage: the merge-base re-runs go in rtb_carry_order — a row not attempted
# last run first, then the shortest measured, then index. C2-budget: budget-exhausted re-runs only go down.
# Case bodies: feature-3088-baseline-carry/order.sh (crb_base_order), budget.sh (crb_budget_monotonic).

set -uo pipefail
# TL3 gap (what this test does NOT catch):
# - the order a real /run-tests re-run takes over real tests through the real run-all launcher and a
#   real duration ledger; a fixture launcher and seeded durations stand in here.
# Closest-to-action mitigation: no bin/check-verification-gate.sh category applies (a bin/ CLI test
# matches none of pwsh-required, hook-registration, skill-orchestration, installer, merge-base-suspect).
SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# shellcheck source=./feature-2431-run-tests-baseline/_cache.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/bin/feature-2431-run-tests-baseline/_cache.sh"
# shellcheck source=../lib/harness.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"
harness_isolate "$(make_tmp)"
CRB_DIR="$SCRIPT_CHECKOUT_ROOT/tests/bin/feature-3088-baseline-carry"
# shellcheck source=./feature-3088-baseline-carry/_lib.sh
. "$CRB_DIR/_lib.sh"
# shellcheck source=./feature-3088-baseline-carry/order.sh
. "$CRB_DIR/order.sh"
# shellcheck source=./feature-3088-baseline-carry/budget.sh
. "$CRB_DIR/budget.sh"

case_begin "base-stage-runs-unattempted-then-shortest-first" "bin/run-tests-baseline"
crb_base_order
case_end

case_begin "budget-exhausted-reruns-strictly-decrease" "bin/lib/run-tests-baseline-carry.sh"
crb_budget_monotonic
case_end

echo ""
echo "Total: $PASS passed, $FAIL failed"
[ "$FAIL" -eq 0 ]
