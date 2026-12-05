#!/usr/bin/env bash
# tests/hooks/feature-2544-dispatch-outcome-trust-envelope.sh
# Tests: hooks/workflow-run-tests/dispatch-outcome.js
# Tags: workflow, run-tests, worker-dispatch, outcome-file, hook, security, trust-boundary, tl2, scope:issue-specific, dup-group-keep:time-hard-limit
# #2544: an outcome file that is empty, of another schema, vocabulary or worker, whose payload
#   names another session, or that is reached through a symlink is no observation.
# TL3 gap: real PostToolUse delivery for a run_in_background Bash call is not exercised;
#   every case pipes hand-built hook input. Checked at the WORKFLOW_USER_VERIFIED preflight.
# Split from feature-2544-dispatch-outcome.sh for wall time; the cases and their targets are in
# feature-2544-dispatch-outcome/c-trust.sh (this file's half of the rows) and c2-trust-symlink.sh.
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
F2544_C_ROWS=(empty-file wrong-schema status-outside-vocabulary worker-without-outcome-scope payload-session-mismatch)

# shellcheck source=tests/hooks/feature-2544-dispatch-outcome/common.sh
. "$F2544_CASE_DIR/common.sh"
# shellcheck source=tests/hooks/feature-2544-dispatch-outcome/c-trust-kit.sh
. "$F2544_CASE_DIR/c-trust-kit.sh"
# shellcheck source=tests/hooks/feature-2544-dispatch-outcome/c-trust.sh
. "$F2544_CASE_DIR/c-trust.sh"
# shellcheck source=tests/hooks/feature-2544-dispatch-outcome/c2-trust-symlink.sh
. "$F2544_CASE_DIR/c2-trust-symlink.sh"

echo ""
echo "Total: PASS=$PASS FAIL=$FAIL SKIP=$SKIP"
[[ "$FAIL" -eq 0 ]] || exit 1
