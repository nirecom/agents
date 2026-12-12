#!/usr/bin/env bash
# tests/bin/feature-3088-baseline-carry-order.sh
# Tests: bin/run-tests-baseline, bin/lib/run-tests-baseline-carry.sh, bin/lib/run-tests-baseline-branch.sh
# Tags: run-tests, baseline, carry, order, cli, scope:issue-specific, pwsh-not-required, TL2
# #3088 C2/C3/C4: a row never launched last run goes first on the branch, a setup failure is not an
# attempt, and a row launched last run but not this one is recorded attempted=false; the PRIOR_KEY /
# PRIOR line parser (rtb_carry_parse_line) is checked over a table.
# Case bodies: feature-3088-baseline-carry/order.sh; the base stage: ...-carry-base-order.sh.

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

case_begin "parse-line-table" "bin/lib/run-tests-baseline-carry.sh"
crb_parse_line_table
case_end

crb_order_setup

case_begin "setup-failure-is-not-an-attempt" "bin/lib/run-tests-baseline-branch.sh"
crb_order_run1
case_end

case_begin "unattempted-row-runs-first" "bin/lib/run-tests-baseline-carry.sh"
crb_order_run2
case_end

echo ""
echo "Total: $PASS passed, $FAIL failed"
[ "$FAIL" -eq 0 ]
