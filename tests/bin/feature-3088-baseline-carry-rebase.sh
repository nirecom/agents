#!/usr/bin/env bash
# tests/bin/feature-3088-baseline-carry-rebase.sh
# Tests: bin/run-tests-baseline, bin/lib/run-tests-baseline-carry.sh, bin/lib/run-tests-baseline-mergebase.sh
# Tags: run-tests, baseline, carry, merge-base, cli, scope:issue-specific, pwsh-not-required, TL2
# #3088 C6-base: the same HEAD with a new merge base between two runs changes the interval key, so the
# carried classification is discarded with one stderr line, every test launches again, and exit 10
# never fires. Case body: feature-3088-baseline-carry/stop.sh (crb_discard_base).

set -uo pipefail
# TL3 gap (what this test does NOT catch):
# - a real origin/main fetched between two /run-tests baseline runs over real tests; a fixture repo,
#   a moved origin/main ref and a fixture launcher stand in here.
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

case_begin "new-merge-base-discards-the-carry" "bin/lib/run-tests-baseline-mergebase.sh"
crb_discard_base
case_end

echo ""
echo "Total: $PASS passed, $FAIL failed"
[ "$FAIL" -eq 0 ]
