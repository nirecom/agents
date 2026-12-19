#!/usr/bin/env bash
# tests/tests/feature-2501-run-all-report-real-node.sh — the checked-in Node tests through the real runner.
# Tests: tests/run-all.sh, bin/lib/run-all-launch.sh, bin/lib/test-wrappers/node.js, hooks/lib/test-language-registry.json
# Tags: tests, bin, run-all, report, node, registry, scope:issue-specific
# Split from feature-2501-run-all-report.sh for the test-time budget. Members are discovered by
# glob from tests/tests/feature-2501-run-all-report-real-node/*.sh.

set -uo pipefail

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# shellcheck source=../lib/harness.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"
# shellcheck source=feature-2501-run-all-report/_dispatch.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/tests/feature-2501-run-all-report/_dispatch.sh"

case_begin "dispatch-members" "tests/run-all.sh"
rr_dispatch_members "$SCRIPT_CHECKOUT_ROOT/tests/tests/feature-2501-run-all-report-real-node"
case_end

echo ""
echo "=== feature-2501 report real-node dispatcher: pass=$PASS fail=$FAIL skip=$SKIP ==="
[ "$FAIL" -eq 0 ] && exit 0 || exit 1
