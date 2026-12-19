#!/usr/bin/env bash
# tests/tests/feature-2501-run-all-report-end-to-end.sh — real-wrapper, exit-code and missing-path members.
# Tests: tests/run-all.sh, bin/lib/run-all-launch.sh, bin/lib/run-all-report.sh, bin/lib/test-wrappers/pytest.py, bin/lib/test-wrappers/node.js, hooks/lib/run-contract.js
# Tags: tests, bin, run-all, report, pytest, node, exit-code, scope:issue-specific
# Split from feature-2501-run-all-report.sh for the test-time budget. Members are discovered by
# glob from tests/tests/feature-2501-run-all-report-end-to-end/*.sh.

set -uo pipefail

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# shellcheck source=../lib/harness.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"
# shellcheck source=feature-2501-run-all-report/_dispatch.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/tests/feature-2501-run-all-report/_dispatch.sh"

case_begin "dispatch-members" "tests/run-all.sh"
rr_dispatch_members "$SCRIPT_CHECKOUT_ROOT/tests/tests/feature-2501-run-all-report-end-to-end"
case_end

echo ""
echo "=== feature-2501 report end-to-end dispatcher: pass=$PASS fail=$FAIL skip=$SKIP ==="
[ "$FAIL" -eq 0 ] && exit 0 || exit 1
