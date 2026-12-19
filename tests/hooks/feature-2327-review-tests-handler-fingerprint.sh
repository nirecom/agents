#!/bin/bash
# Tests: hooks/workflow-mark/review-tests-handler.js, hooks/workflow-state/state-io/review-tests.js
# Tags: scope:issue-specific review-tests fingerprint handler, tl2, workflow, write-code, rereview, reopen, warnings-accepted, pwsh-not-required
#
# Dispatcher: shared setup, then p1 (#2327 fingerprint handler) and p4 (#2495 a clean COMPLETE
# clears earlier warnings). Split for the test-time HARD limit (#3267): the WARNINGS_ACCEPTED
# recovery of a reopened review_tests (#2482) lives in feature-2327-review-tests-accept-reopened.sh,
# and the accept of an in_progress step with a terminal marker (#2491) in
# feature-2327-review-tests-accept-terminal.sh.

set -uo pipefail

command -v node >/dev/null 2>&1 || { echo "SKIP: node not available"; exit 77; }
command -v git  >/dev/null 2>&1 || { echo "SKIP: git not available";  exit 77; }

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# shellcheck source=tests/lib/harness.sh
source "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"

TMPDIR_BASE="$(make_tmp)"
trap 'rm -rf "$TMPDIR_BASE"' EXIT
harness_isolate "$TMPDIR_BASE"
unset CLAUDE_CODE_SESSION_ID 2>/dev/null || true

SCRIPT_DIR="$SCRIPT_CHECKOUT_ROOT/tests/hooks/feature-2327-review-tests-handler-fingerprint"

case_begin "fingerprint-handler" "hooks/workflow-mark/review-tests-handler.js"
# shellcheck source=./feature-2327-review-tests-handler-fingerprint/p1-fingerprint.sh
. "$SCRIPT_DIR/p1-fingerprint.sh"
case_end

case_begin "clean-complete-clears-warnings" "hooks/workflow-state/state-io/review-tests.js"
# shellcheck source=./feature-2327-review-tests-handler-fingerprint/p4-clean-complete-clears-warnings.sh
. "$SCRIPT_DIR/p4-clean-complete-clears-warnings.sh"
case_end

echo ""
TOTAL=$((PASS + FAIL))
echo "Results: $PASS passed, $FAIL failed, $TOTAL total"
[ "$FAIL" -eq 0 ]
