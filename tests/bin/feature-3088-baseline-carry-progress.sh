#!/usr/bin/env bash
# tests/bin/feature-3088-baseline-carry-progress.sh
# Tests: bin/run-tests-baseline, bin/lib/run-tests-baseline-carry.sh, bin/lib/run-tests-baseline-branch.sh
# Tags: run-tests, baseline, carry, budget, cli, scope:issue-specific, pwsh-not-required, TL2
# #3088 C1/C3: on a re-run of the same interval the re-run count only goes down, a classified row is
# carried instead of launched again, and attempted is recorded only for a launch in that run.
# Case bodies: feature-3088-baseline-carry/progress.sh; siblings: feature-3088-baseline-carry-*.sh.

set -uo pipefail
# TL3 gap (what this test does NOT catch):
# - a real /run-tests baseline whose real tests run out of the real time budget and converge over
#   repeated runs; a shrunken budget and a fixture repo stand in here.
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
# shellcheck source=./feature-3088-baseline-carry/progress.sh
. "$CRB_DIR/progress.sh"

crb_progress_setup

case_begin "budget-exhausted-first-run-launches-nothing" "bin/run-tests-baseline"
crb_progress_run1
case_end

case_begin "rerun-count-goes-down" "bin/run-tests-baseline"
crb_progress_run2
case_end

case_begin "classified-row-is-carried-not-relaunched" "bin/lib/run-tests-baseline-carry.sh"
crb_progress_run3
case_end

echo ""
echo "Total: $PASS passed, $FAIL failed"
[ "$FAIL" -eq 0 ]
