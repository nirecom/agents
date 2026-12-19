#!/usr/bin/env bash
# tests/tests/feature-2501-run-all-report.sh — dispatcher for the #2501 run-all report suite.
# Tests: bin/lib/run-all-report.sh, tests/run-all.sh
# Tags: tests, bin, run-all, report, scope:issue-specific
#
# Report block, totals, neutralization and forged records. Members are discovered by glob from
# tests/tests/feature-2501-run-all-report/*.sh (_*.sh are helpers). Split for the test-time budget:
# the sibling suites are -end-to-end.sh and -real-node.sh.

set -uo pipefail

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# shellcheck source=../lib/harness.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"
# shellcheck source=feature-2501-run-all-report/_dispatch.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/tests/feature-2501-run-all-report/_dispatch.sh"

case_begin "dispatch-members" "tests/run-all.sh"
rr_dispatch_members "$SCRIPT_CHECKOUT_ROOT/tests/tests/feature-2501-run-all-report"
case_end

echo ""
echo "=== feature-2501 report dispatcher: pass=$PASS fail=$FAIL skip=$SKIP ==="
[ "$FAIL" -eq 0 ] && exit 0 || exit 1
