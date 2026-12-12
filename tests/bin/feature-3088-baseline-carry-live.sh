#!/usr/bin/env bash
# tests/bin/feature-3088-baseline-carry-live.sh
# Tests: bin/run-tests-baseline, bin/lib/run-tests-baseline-carry.sh, bin/lib/run-tests-baseline-live.sh
# Tags: run-tests, baseline, carry, live, cli, scope:issue-specific, pwsh-not-required, TL2
# #3088 C3: with the live batch layers on (RUN_TESTS_BASELINE_DECIDE_LIVE=on), a carried row keeps its
# stored base_observation on the next run of the interval and is not launched again.
# Case bodies: feature-3088-baseline-carry/monotonic.sh; siblings: feature-3088-baseline-carry-*.sh.

set -uo pipefail
# TL3 gap (what this test does NOT catch):
# - the live batch against a real base worktree of a real branch; a fixture launcher and a fixture repo
#   stand in (the layers run for real, over the fixture's base).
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

case_begin "carried-row-keeps-base-observation-with-live-layers" "bin/lib/run-tests-baseline-live.sh"
crb_monotonic_live
case_end

echo ""
echo "Total: $PASS passed, $FAIL failed"
[ "$FAIL" -eq 0 ]
