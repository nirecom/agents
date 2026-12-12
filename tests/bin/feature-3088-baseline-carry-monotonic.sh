#!/usr/bin/env bash
# tests/bin/feature-3088-baseline-carry-monotonic.sh
# Tests: bin/run-tests-baseline, bin/lib/run-tests-baseline-carry.sh
# Tags: run-tests, baseline, carry, monotonic, cli, scope:issue-specific, pwsh-not-required, TL2
# #3088 C2: with several failing rows of which only some are classified per run, the re-run count
# strictly decreases and a carried row is never launched again.
# Case bodies: feature-3088-baseline-carry/monotonic.sh; siblings: feature-3088-baseline-carry-*.sh.

set -uo pipefail
# TL3 gap (what this test does NOT catch):
# - a real /run-tests baseline whose real tests run out of the real time budget; a fixture launcher
#   stands in, and a setup failure on the branch side stands in for budget exhaustion.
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
# shellcheck source=./feature-3088-baseline-carry/monotonic.sh
. "$CRB_DIR/monotonic.sh"

case_begin "rerun-count-strictly-decreases-over-many-rows" "bin/lib/run-tests-baseline-carry.sh"
crb_monotonic_counts
case_end

echo ""
echo "Total: $PASS passed, $FAIL failed"
[ "$FAIL" -eq 0 ]
