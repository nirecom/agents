#!/usr/bin/env bash
# Tests: hooks/workflow-mark/review-tests-handler.js, hooks/workflow-state/state-io/review-tests.js
# Tags: tl2, workflow, write-code, review-tests, rereview, reopen, warnings-accepted, scope:issue-specific, pwsh-not-required, dup-group-keep:time-hard-limit

# #2482: WORKFLOW_REVIEW_TESTS_WARNINGS_ACCEPTED on a write_code-reopened review_tests
# restores complete with the CURRENT staged manifest; an uncomputable manifest is fail-closed.
# Split out of feature-2327-review-tests-handler-fingerprint.sh for the test-time limit (#3267).

# TL3 gap (what this test does NOT catch):
# - a real claude -p session firing the PostToolUse hook for the ACCEPTED sentinel
# - next-step driven by live session-state resolution (no --session flag)
# Closest-to-action mitigation: this gap is checked at WORKFLOW_USER_VERIFIED preflight
# via bin/check-verification-gate.sh category: hook-registration.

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

# Shared with -accept-terminal.sh: seed_state, send_cmd*, sv, fresh, accept_cmd, make_repo, check*.
# shellcheck source=tests/hooks/feature-2327-review-tests-accept/helpers.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/hooks/feature-2327-review-tests-accept/helpers.sh"

case_begin "accepted-restores-complete-after-reopen" "hooks/workflow-mark/review-tests-handler.js"
R1="$TMPDIR_BASE/r1"; R1_N="$(np "$R1")"
seed_reopened_legacy ar1sid "$R1" ',"warnings_summary":"warnings=2"'
check "AR1-pre: a legacy write_code reopen left review_tests pending" "pending" "$(sv ar1sid status)"
check "AR1-pre: reopen_reason is write-code-stale" "write-code-stale" "$(sv ar1sid reopen)"
check "AR1b-pre: freshness is stale right after the reopen" "false:stale" "$(fresh ar1sid "$R1_N")"
AR1F_OUT="$(send_cmd_glossary ar1sid "$R1_N" "$(free_cmd "$REASON")")"
check "AR1F: reason without step=/kind= is refused, review_tests stays reopened (#3262)" "pending:write-code-stale" "$(sv ar1sid status):$(sv ar1sid reopen)"
check_contains "AR1F: refusal shows the accept sentinel reason form" "step=review_tests kind=review-tests-warnings" "$AR1F_OUT"
check_not_contains "AR1F: refusal no longer points at the accept dialog" "accept-approval-dialog" "$AR1F_OUT"
check "AR1F: no over-limit mark on refusal" "0" "$(used_count ar1sid)"
AR1_OUT="$(send_cmd_glossary ar1sid "$R1_N" "$(accept_cmd ar1sid)")"
check "AR1: status restored to complete" "complete" "$(sv ar1sid status)"
check "AR1: reopen_reason cleared" "none" "$(sv ar1sid reopen)"
check "AR1: manifest present" "present" "$(sv ar1sid manifest)"
check_contains "AR1: output says restored to complete" "restored to complete" "$AR1_OUT"
check "AR1b: manifest records the current tests oid" "$TESTS_OID" "$(sv ar1sid tests)"
check "AR1b-post: freshness is fresh after accept" "true:match" "$(fresh ar1sid "$R1_N")"
check_contains "AR3: the accept reason text is stored as warnings_accepted_reason" "$REASON" "$(sv ar1sid reason)"
check "AR3b: a step that is not held leaves no over-limit mark (#3262)" "0" "$(used_count ar1sid)"
check "AR1: warnings_summary cleared" "gone" "$(sv ar1sid summary)"
AR2_OUT="$(cd "$R1_N" && CLAUDE_PROJECT_DIR="$R1_N" run_with_timeout 60 node "$NEXT_STEP_N" --session ar1sid 2>/dev/null)"
check_contains "AR2: next-step returns an ACTION" "ACTION=" "$AR2_OUT"
check_not_contains "AR2: next skill is no longer review-tests" "NEXT_SKILL=review-tests" "$AR2_OUT"
case_end

case_begin "accepted-idempotent-second-send" "hooks/workflow-mark/review-tests-handler.js"
# The re-send must not add, drop or rewrite any event, nor touch the review_tests entry.
IDEM_EV_BEFORE="$(events_snapshot ar1sid)"
IDEM_RT_BEFORE="$(rt_snapshot ar1sid)"
AR1B_OUT="$(send_cmd ar1sid "$R1_N" "$(accept_cmd ar1sid)")"
check "IDEM: status stays complete" "complete" "$(sv ar1sid status)"
check "IDEM: manifest still present" "present" "$(sv ar1sid manifest)"
check_not_contains "IDEM: no write failure reported" "failed to write state" "$AR1B_OUT"
check "IDEM: event count unchanged by the re-send" "${IDEM_EV_BEFORE%%|*}" "$(events_count ar1sid)"
check "IDEM: event contents unchanged by the re-send" "$IDEM_EV_BEFORE" "$(events_snapshot ar1sid)"
check "IDEM: review_tests entry unchanged by the re-send" "$IDEM_RT_BEFORE" "$(rt_snapshot ar1sid)"
case_end

case_begin "accepted-restores-without-warnings-summary" "hooks/workflow-state/state-io/review-tests.js"
R4="$TMPDIR_BASE/r4"; R4_N="$(np "$R4")"
seed_reopened_legacy ar4sid "$R4" ''
check "AR4-pre: reopened without any warnings_summary" "pending:write-code-stale:gone" "$(sv ar4sid status):$(sv ar4sid reopen):$(sv ar4sid summary)"
send_cmd_glossary ar4sid "$R4_N" "$(accept_cmd ar4sid)" >/dev/null
check "AR4: recovers to complete (old early return removed)" "complete" "$(sv ar4sid status)"
check "AR4: reopen_reason cleared" "none" "$(sv ar4sid reopen)"
check "AR4: manifest is current" "$TESTS_OID" "$(sv ar4sid tests)"
check "AR4: freshness is fresh after accept" "true:match" "$(fresh ar4sid "$R4_N")"
AR2B_OUT="$(cd "$R4_N" && CLAUDE_PROJECT_DIR="$R4_N" run_with_timeout 60 node "$NEXT_STEP_N" --session ar4sid 2>/dev/null)"
check_contains "AR2b: next-step returns an ACTION" "ACTION=" "$AR2B_OUT"
check_not_contains "AR2b: next skill is no longer review-tests" "NEXT_SKILL=review-tests" "$AR2B_OUT"
case_end

case_begin "accepted-clears-warnings-summary-on-reopen" "hooks/workflow-state/state-io/review-tests.js"
R5="$TMPDIR_BASE/r5"; R5_N="$(np "$R5")"
make_repo "$R5"
seed_state ar5sid "{\"status\":\"pending\",\"reopen_reason\":\"write-code-stale\",\"warnings_summary\":\"warnings=1\",\"review_scope_manifest\":$(manifest_json "$TESTS_OID")}" complete
check "AR5-pre: seeded reopened state carries warnings_summary" "pending:present" "$(sv ar5sid status):$(sv ar5sid summary)"
send_cmd_glossary ar5sid "$R5_N" "$(accept_cmd ar5sid)" >/dev/null
check "AR5: recovers to complete" "complete" "$(sv ar5sid status)"
check "AR5: warnings_summary is gone" "gone" "$(sv ar5sid summary)"
case_end

case_begin "never-reviewed-pending-is-not-promoted" "hooks/workflow-mark/review-tests-handler.js"
R6="$TMPDIR_BASE/r6"; R6_N="$(np "$R6")"
make_repo "$R6"
seed_state ar6sid '{"status":"pending"}' complete
AR6_OUT="$(send_cmd ar6sid "$R6_N" "$(accept_cmd ar6sid)")"
check "AR6: stays pending" "pending" "$(sv ar6sid status)"
check "AR6: no recovering path, no over-limit mark (#3262)" "0" "$(used_count ar6sid)"
check "AR6: manifest still absent" "absent" "$(sv ar6sid manifest)"
check_contains "AR6: output says nothing to accept" "nothing to accept" "$AR6_OUT"
case_end

case_begin "manifest-unavailable-is-fail-closed" "hooks/workflow-mark/review-tests-handler.js"
seed_state ar7sid "{\"status\":\"pending\",\"reopen_reason\":\"write-code-stale\",\"warnings_summary\":\"warnings=1\",\"review_scope_manifest\":$OLD_MANIFEST}" complete
AR7_OUT="$(send_cmd ar7sid "$P2_NOGIT_N" "$(accept_cmd ar7sid)")"
check "AR7: warnings_summary untouched" "present" "$(sv ar7sid summary)"
check "AR7: stays pending" "pending" "$(sv ar7sid status)"
check "AR7: reopen_reason kept" "write-code-stale" "$(sv ar7sid reopen)"
check "AR7: old manifest untouched" "oldoid" "$(sv ar7sid tests)"
check_contains "AR7: output says manifest unavailable" "manifest unavailable" "$AR7_OUT"
case_end

case_begin "metachar-reason-rejected-state-unchanged" "hooks/workflow-mark/review-tests-handler.js"
R8="$TMPDIR_BASE/r8"; R8_N="$(np "$R8")"
make_repo "$R8"
seed_state ar8sid "{\"status\":\"pending\",\"reopen_reason\":\"write-code-stale\",\"review_scope_manifest\":$OLD_MANIFEST}" complete
# #3262: the metacharacters sit in the explanation of an otherwise well-formed accept reason.
AR8_PFX="step=review_tests kind=review-tests-warnings"
AR8_OUT="$(send_cmd ar8sid "$R8_N" "$(free_cmd "$AR8_PFX accept (see notes)")")"
check_contains "AR8: advisory explains forbidden characters" "must not contain" "$AR8_OUT"
for AR8_BAD in "accept; rm" "accept | tee" "accept & more"; do
  check_contains "AR8: advisory for [$AR8_BAD]" "must not contain" "$(send_cmd ar8sid "$R8_N" "$(free_cmd "$AR8_PFX $AR8_BAD")")"
done
check "AR8: still pending" "pending" "$(sv ar8sid status)"
check "AR8: reopen_reason kept" "write-code-stale" "$(sv ar8sid reopen)"
check "AR8: manifest untouched" "oldoid" "$(sv ar8sid tests)"
case_end

case_begin "warnings-cleared-regression-when-not-reopened" "hooks/workflow-state/state-io/review-tests.js"
R9="$TMPDIR_BASE/r9"; R9_N="$(np "$R9")"
make_repo "$R9"
seed_state ar9sid "{\"status\":\"complete\",\"warnings_summary\":\"warnings=3\",\"review_scope_manifest\":$(manifest_json "$TESTS_OID")}" complete
AR9_OUT="$(send_cmd ar9sid "$R9_N" "$(accept_cmd ar9sid)")"
check "AR9: warnings_summary cleared" "gone" "$(sv ar9sid summary)"
check "AR9: status still complete" "complete" "$(sv ar9sid status)"
check "AR9: reopen_reason stays none" "none" "$(sv ar9sid reopen)"
check_contains "AR9: output says warnings cleared" "warnings cleared" "$AR9_OUT"
case_end

# recover_case <sid> <reason> <manifest-json-or-empty>: seeded reopened state, then ACCEPTED.
recover_case() {
  local repo="$TMPDIR_BASE/$1-repo" rt="{\"status\":\"pending\",\"reopen_reason\":\"$2\""
  make_repo "$repo"
  [ -n "$3" ] && rt="$rt,\"review_scope_manifest\":$3"
  seed_state "$1" "$rt}" complete
  check "$1-pre: seeded pending with $2" "pending:$2" "$(sv "$1" status):$(sv "$1" reopen)"
  send_cmd_glossary "$1" "$(np "$repo")" "$(accept_cmd "$1")" >/dev/null
}

case_begin "recovers-for-write-code-missing-without-manifest" "hooks/workflow-state/state-io/review-tests.js"
recover_case armsid write-code-missing ""
check "ARM: status restored to complete" "complete" "$(sv armsid status)"
check "ARM: reopen_reason cleared" "none" "$(sv armsid reopen)"
check "ARM: manifest holds the current tests oid" "$TESTS_OID" "$(sv armsid tests)"
check "ARM: freshness is fresh" "true:match" "$(fresh armsid "$(np "$TMPDIR_BASE/armsid-repo")")"
case_end

case_begin "recovers-for-write-code-unavailable-with-old-manifest" "hooks/workflow-state/state-io/review-tests.js"
recover_case aru2sid write-code-unavailable "$OLD_MANIFEST"
check "ARU: status restored to complete" "complete" "$(sv aru2sid status)"
check "ARU: reopen_reason cleared" "none" "$(sv aru2sid reopen)"
check "ARU: manifest holds the current tests oid" "$TESTS_OID" "$(sv aru2sid tests)"
check "ARU: freshness is fresh" "true:match" "$(fresh aru2sid "$(np "$TMPDIR_BASE/aru2sid-repo")")"
case_end

case_begin "manifest-alone-without-reopen-reason-is-not-promoted" "hooks/workflow-mark/review-tests-handler.js"
R11="$TMPDIR_BASE/r11"
make_repo "$R11"
seed_state ar11sid "{\"status\":\"pending\",\"review_scope_manifest\":$OLD_MANIFEST}" complete
AR11_OUT="$(send_cmd ar11sid "$(np "$R11")" "$(accept_cmd ar11sid)")"
check "AR11: stays pending" "pending" "$(sv ar11sid status)"
check "AR11: manifest still old" "oldoid" "$(sv ar11sid tests)"
check_contains "AR11: output says nothing to accept" "nothing to accept" "$AR11_OUT"
case_end

case_begin "unknown-reopen-reason-is-not-promoted" "hooks/workflow-mark/review-tests-handler.js"
R12="$TMPDIR_BASE/r12"
make_repo "$R12"
seed_state ar12sid "{\"status\":\"pending\",\"reopen_reason\":\"something-else\",\"review_scope_manifest\":$OLD_MANIFEST}" complete
send_cmd ar12sid "$(np "$R12")" "$(accept_cmd ar12sid)" >/dev/null
check "AR12: stays pending" "pending" "$(sv ar12sid status)"
check "AR12: unknown reopen_reason kept" "something-else" "$(sv ar12sid reopen)"
check "AR12: manifest still old" "oldoid" "$(sv ar12sid tests)"
case_end

case_begin "linked-worktree-scope-is-recorded" "hooks/workflow-mark/review-tests-handler.js"
R10="$TMPDIR_BASE/r10-main"; L10="$TMPDIR_BASE/r10-linked"
rr_repo "$R10"
rr_linked "$R10" "$L10" feature/r10
rr_stage "$L10" tests/x.sh "echo x-linked"
rr_stage "$L10" hooks/impl.js "impl"
L10_TESTS="$(rr_oid "$L10" tests/x.sh)"
L10_N="$(np "$L10")"
seed_state ar10sid "{\"status\":\"pending\",\"reopen_reason\":\"write-code-stale\",\"review_scope_manifest\":$OLD_MANIFEST}" complete "$L10_N"
# The boundary resolves the linked session worktree here, so the hook keeps the neutral cwd.
glossary_check_record ar10sid "$L10_N" tests
send_cmd ar10sid "$(np "$R10")" "$(accept_cmd ar10sid)" >/dev/null
check "AR10: status restored to complete" "complete" "$(sv ar10sid status)"
check "AR10: manifest holds the linked worktree tests oid" "$L10_TESTS" "$(sv ar10sid tests)"
check "AR10: fresh against the linked worktree" "true:match" "$(fresh ar10sid "$L10_N")"
case_end

echo ""
TOTAL=$((PASS + FAIL))
echo "Results: $PASS passed, $FAIL failed, $TOTAL total"
[ "$FAIL" -eq 0 ]
