#!/usr/bin/env bash
# tests/hooks/feature-2544-dispatch-outcome-notation.sh
# Tests: hooks/workflow-run-tests.js
# Tags: workflow, run-tests, worker-dispatch, outcome-file, hook, tl2, scope:issue-specific, dup-group-keep:time-hard-limit
# #2544: payload path notation, a replay that writes nothing, and ingest in dispatch order.
# TL3 gap: real PostToolUse delivery for a run_in_background Bash call is not exercised;
#   every case pipes hand-built hook input. Checked at the WORKFLOW_USER_VERIFIED preflight.
# Split from feature-2544-dispatch-outcome.sh for wall time; the cases and their per-case targets
# are in feature-2544-dispatch-outcome/f-path-notation.sh, h-replay-noop.sh and i-publication-order.sh.
set -uo pipefail

if ! command -v node >/dev/null 2>&1; then
  echo "SKIP: node not available"
  exit 77
fi

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# shellcheck source=tests/lib/harness.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"

F2544_TMP_ROOT="$(make_tmp)"
readonly F2544_TMP_ROOT
trap 'rm -rf "$F2544_TMP_ROOT"' EXIT
mkdir -p "$F2544_TMP_ROOT/state" "$F2544_TMP_ROOT/plans" "$F2544_TMP_ROOT/transcripts"
WORKFLOW_STATE_DIR="$(np "$F2544_TMP_ROOT/state")"
WORKFLOW_PLANS_DIR="$(np "$F2544_TMP_ROOT/plans")"
CLAUDE_TRANSCRIPT_BASE_DIR="$(np "$F2544_TMP_ROOT/transcripts")"
export WORKFLOW_STATE_DIR WORKFLOW_PLANS_DIR CLAUDE_TRANSCRIPT_BASE_DIR
unset CLAUDE_CODE_SESSION_ID
harness_assert_isolated
cd "$F2544_TMP_ROOT" || exit 1

F2544_CASE_DIR="$SCRIPT_CHECKOUT_ROOT/tests/hooks/feature-2544-dispatch-outcome"

# shellcheck source=tests/hooks/feature-2544-dispatch-outcome/common.sh
. "$F2544_CASE_DIR/common.sh"
# shellcheck source=tests/hooks/feature-2544-dispatch-outcome/f-path-notation.sh
. "$F2544_CASE_DIR/f-path-notation.sh"
# shellcheck source=tests/hooks/feature-2544-dispatch-outcome/h-replay-noop.sh
. "$F2544_CASE_DIR/h-replay-noop.sh"
# shellcheck source=tests/hooks/feature-2544-dispatch-outcome/i-publication-order.sh
. "$F2544_CASE_DIR/i-publication-order.sh"

echo ""
echo "Total: PASS=$PASS FAIL=$FAIL SKIP=$SKIP"
[[ "$FAIL" -eq 0 ]] || exit 1
