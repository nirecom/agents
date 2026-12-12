#!/usr/bin/env bash
# tests/bin/feature-3088-baseline-carry-noprog.sh
# Tests: bin/run-tests-baseline, bin/lib/run-tests-baseline-carry.sh
# Tags: run-tests, baseline, carry, no-progress, cli, scope:issue-specific, pwsh-not-required, TL2
# #3088 C5 / C-noprog: the feature-2431 C9 fixture run twice on one session; the second run makes no
# progress and stops with exit 10 and a NO_PROGRESS line. R5: with no usable merge base nothing is
# carried; unresolved on both runs, the second run stops with exit 10 and merge-base guidance (RNT-1).
# Case bodies: feature-3088-baseline-carry/stop.sh; siblings: feature-3088-baseline-carry-*.sh.

set -uo pipefail
# TL3 gap (what this test does NOT catch):
# - a real /run-tests loop that re-invokes the baseline after exit 8 over a real hanging test, and
#   the user-facing handling of exit 10 there; the CLI is called directly here.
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
# shellcheck source=./feature-3088-baseline-carry/stop.sh
. "$CRB_DIR/stop.sh"

case_begin "no-progress-stops" "bin/run-tests-baseline"
crb_noprog
case_end

case_begin "unresolved-base-stops-with-guidance" "bin/lib/run-tests-baseline-carry.sh"
crb_unresolved
case_end

echo ""
echo "Total: $PASS passed, $FAIL failed"
[ "$FAIL" -eq 0 ]
