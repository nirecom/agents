#!/usr/bin/env bash
# tests/hooks/feature-2544-dispatch-outcome-trust.sh
# Tests: hooks/workflow-run-tests/dispatch-outcome.js
# Tags: workflow, run-tests, worker-dispatch, outcome-file, hook, security, trust-boundary, tl2, scope:issue-specific, dup-group-keep:time-hard-limit
# #2544: an outcome file of another session, without its dispatch marker, of another payload
#   digest, or not JSON at all is no observation.
# TL3 gap: real PostToolUse delivery for a run_in_background Bash call is not exercised;
#   every case pipes hand-built hook input. Checked at the WORKFLOW_USER_VERIFIED preflight.
# Split from feature-2544-dispatch-outcome.sh for wall time; the case and its target are in
# feature-2544-dispatch-outcome/c-trust.sh, the other rows in feature-2544-dispatch-outcome-trust-envelope.sh.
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
F2544_C_ROWS=(session-mismatch no-dispatch-marker digest-mismatch digest-of-other-bytes not-json)

# shellcheck source=tests/hooks/feature-2544-dispatch-outcome/common.sh
. "$F2544_CASE_DIR/common.sh"
# shellcheck source=tests/hooks/feature-2544-dispatch-outcome/c-trust-kit.sh
. "$F2544_CASE_DIR/c-trust-kit.sh"
# shellcheck source=tests/hooks/feature-2544-dispatch-outcome/c-trust.sh
. "$F2544_CASE_DIR/c-trust.sh"

echo ""
echo "Total: PASS=$PASS FAIL=$FAIL SKIP=$SKIP"
[[ "$FAIL" -eq 0 ]] || exit 1
