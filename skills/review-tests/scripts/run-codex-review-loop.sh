#!/bin/bash
set -euo pipefail
SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
# Workflow session id (plan-artifact prefix), NOT the CC session UUID resolved below
# via bin/resolve-session-id. The wsid has no bash bridge yet, so this stays a manual
# input box until a future session replaces it — see session-id-resolution.md.
: "${SESSION_ID:?SESSION_ID not set}"
: "${PLANS_DIR:?PLANS_DIR not set}"

# #1361: terminal marker written after a non-success terminal exit. Line 1 = terminal
# rc, line 2 = review-scope fingerprint at that moment (same computeReviewScopeFingerprint
# SSOT the gate uses for stale-review detection). Terminal and exit-6 accept marker
# live in <sid>.control/ (#2434); exit 8/9 are the wrapper's own codes.
# shellcheck source=bin/lib/codex-review-loop/review-wrapper-control.sh
source "$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)/bin/lib/codex-review-loop/review-wrapper-control.sh" || exit 4
# The resolver's own 2/3 statuses sit outside the 0-7 review-loop protocol; remap to 4 (HALT)
# so a containment refusal is never read as ESCALATE or as codex-unavailable.
ACCEPTED_TRADEOFFS_FILE="$("$SCRIPT_CHECKOUT_ROOT/bin/resolve-accepted-tradeoffs-file" "$PLANS_DIR" "$SESSION_ID" detail outline intent)" || exit 4
rwc_resolve test-review review-tests
# #2478: the CC-fallback round (run-fallback-review.sh) goes through this same wrapper.
rwc_parse_fallback_args review-tests "$@"
EXIT_REINVOKE_AFTER_TERMINAL=8
# #2636: the exit 8 stderr names the sentinel that leaves the loop.
EXIT8_HINT_ACCEPT='Exit: explain the reason to the user in CONV_LANG, then run as a standalone Bash call echo "<<WORKFLOW_REVIEW_TESTS_WARNINGS_ACCEPTED: step=review_tests kind=review-tests-warnings <reason>>>" (add over-limit after the kind only while review_tests is held at the reentry limit; the user approves it in the ask dialog) — it restores review_tests to complete (exit-codes.md "Accepted-warning recovery"), or change the reviewed input and re-run.'
EXIT8_HINT_REVISE='Exit: change the reviewed input and re-run; WARNINGS_ACCEPTED does not clear this terminal state (exit-codes.md "Accepted-warning recovery").'
# Only a terminal rc 2/6 reaches exit 8 and is recoverable by WARNINGS_ACCEPTED (reviewRecoveryEvidence);
# any other rc (7) or an unreadable marker gets the re-run hint, so the hint never names a refused sentinel.
exit8_hint() {
  local term_rc
  term_rc="$(sed -n '1p' "$TERMINAL_FILE" 2>/dev/null || true)"
  case "$term_rc" in
    2|6) printf '%s' "$EXIT8_HINT_ACCEPT" ;;
    *) printf '%s' "$EXIT8_HINT_REVISE" ;;
  esac
}

# rt_rc3_evidence_marker — #3123 D2, an exception private to review-tests: a terminal rc 3
# marker is WARNINGS_ACCEPTED evidence, not a re-invoke guard (the fallback round and a codex
# retry both run on the same input). The shared rwc_check_terminal is left unchanged.
rt_rc3_evidence_marker() {
  [[ "$(sed -n '1p' "$TERMINAL_FILE" 2>/dev/null | tr -d '\r')" == "3" ]]
}

# rt_clear_rc3_marker — a round that ended 0/1/5 replaces the rc 3 evidence.
rt_clear_rc3_marker() {
  if rt_rc3_evidence_marker; then rm -f "$TERMINAL_FILE"; fi
}

# Exits 4, 7 and 8 leave this script without reaching the completion sentinel
# that records every other outcome, so a resumed session would find no trace of
# them. Never allowed to change the review's own verdict.
record_codex_exit() {
  local rc="$1" path_taken="$2"
  node "$SCRIPT_CHECKOUT_ROOT/bin/workflow/handoff-append" \
    --session "$SESSION_ID" --class D --step review_tests --key review-tests:codex-exit \
    --summary "codex test review ended at exit $rc via $path_taken, before the completion sentinel" \
    --pointer "$PLANS_DIR/$SESSION_ID-test-review.md" --origin procedure-point >/dev/null 2>&1 || true
}

# Print the current review-scope fingerprint on stdout. Returns 4 when the calculation
# reports ok: false for a git error (HALT), 5 when the detail plan / session id is
# unreadable (not a git error; the guard stays armed), 1 on any other failure
# (node/require) or an empty scope, so the guard below stays fail-closed.
compute_review_scope_fingerprint() {
  local repo_root="$1" fp rc=0
  fp="$(node -e 'const {computeReviewScopeFingerprint}=require(process.argv[2]+"/hooks/workflow-gate/review-tests-evidence.js"); const r=computeReviewScopeFingerprint(process.argv[1],{sessionId:process.argv[3]}); if(!r.ok){process.stderr.write("review-scope fingerprint unavailable: "+r.error+"\n"); process.exit(r.error==="detail-unreadable"?5:4);} process.stdout.write(r.fingerprint||"")' "$repo_root" "$SCRIPT_CHECKOUT_ROOT" "$CC_SID" 2>/dev/null)" || rc=$?
  if (( rc == 4 || rc == 5 )); then return "$rc"; fi
  (( rc == 0 )) || return 1
  [[ -n "$fp" ]] || return 1
  printf '%s' "$fp"
}

# Session-bound commit-target resolution (#1316): never trust CWD, never select main worktree.
# Resolved before the re-invoke guard (#1361) because the guard needs REPO_ROOT_VAL.
# The CC session id is resolved explicitly first (SSOT: bin/resolve-session-id) and
# handed on via --session. Only rc 2 means "no session"; any other rc is a bridge
# fault and takes this script's existing exit 4 HALT path, never the exit 3 skip.
BRIDGE_RC=0
CC_SID="$("$SCRIPT_CHECKOUT_ROOT/bin/resolve-session-id")" || BRIDGE_RC=$?
case "$BRIDGE_RC" in
  0) ;;
  2) CC_SID="" ;;
  *) echo "[review-tests] ERROR: bin/resolve-session-id failed (rc $BRIDGE_RC)" >&2; exit 4 ;;
esac
# #2842: the handler holds the CC sid; the pointer names the wsid whose markers it must read.
if ! rwc_record_wsid_pointer "$CC_SID"; then
  echo "[review-tests] ERROR: cannot record the wsid pointer under session $CC_SID (HALT, exit 4)." >&2
  record_codex_exit 4 "HALT"
  exit 4
fi
COMMIT_TARGET="$("$SCRIPT_CHECKOUT_ROOT/bin/resolve-worktree-path" ${CC_SID:+--session "$CC_SID"})"
# NOSTATE (session resolved, no state file) and "" (no session resolved at all) are
# both legitimate bin/resolve-worktree-path outcomes -- neither is an error, so both
# fall back to CWD identically (#2270: previously only NOSTATE fell back, which masked
# on the fact that bare SESSION_ID used to leak into CC-session resolution and made
# empty-COMMIT_TARGET effectively unreachable from a real git repo).
if [[ "$COMMIT_TARGET" == "NOSTATE" || -z "$COMMIT_TARGET" ]]; then
  COMMIT_TARGET="$(git rev-parse --show-toplevel 2>/dev/null || echo "")"
  if [[ -z "$COMMIT_TARGET" ]]; then
    if [[ -f "$TERMINAL_FILE" ]] && ! rt_rc3_evidence_marker; then
      # fail-CLOSED: cannot compare fingerprints, so the guard must stay armed.
      echo "[review-tests] ERROR: terminal marker present but commit-target is unresolvable; keeping the re-invoke guard." >&2
      echo "[review-tests] $EXIT8_HINT_REVISE" >&2
      record_codex_exit "$EXIT_REINVOKE_AFTER_TERMINAL" "no-sentinel"
      exit "$EXIT_REINVOKE_AFTER_TERMINAL"
    fi
    echo "[review-tests] WARNING: no session state and not in a git repo; skipping test review." >&2
    exit 3
  fi
fi
REPO_ROOT_VAL="$COMMIT_TARGET"

# Also the review record's reviewed-input fingerprint (#2938), so it is computed on every run.
CUR_FP=""
FP_RC=0
CUR_FP="$(compute_review_scope_fingerprint "$REPO_ROOT_VAL")" || FP_RC=$?

# --- #1361 re-invoke guard (an rc 3 marker is evidence, not a guard: rt_rc3_evidence_marker) ---
if [[ -f "$TERMINAL_FILE" ]] && ! rt_rc3_evidence_marker; then
  # fail-CLOSED: a compare failure is not evidence that the review scope changed;
  # only a git error (rc 4) HALTs instead of arming exit 8.
  if (( FP_RC == 4 )); then
    echo "[review-tests] ERROR: the review-scope fingerprint calculation failed (git error in $REPO_ROOT_VAL). HALT." >&2
    record_codex_exit 4 "HALT"
    exit 4
  fi
  TG_RC=0
  rwc_check_terminal review-tests "$CUR_FP" review-tests-exit6-accepted.txt test-review || TG_RC=$?
  case "$TG_RC" in
    0) ;;
    8) echo "[review-tests] $(exit8_hint)" >&2
       record_codex_exit 8 "no-sentinel"; exit 8 ;;
    *) echo "[review-tests] Equivalent accept path: emit WORKFLOW_REVIEW_TESTS_WARNINGS_ACCEPTED with step=review_tests kind=review-tests-warnings <reason>." >&2
       exit "$TG_RC" ;;
  esac
fi
arm_terminal_guard() {
  local rc=$1 fp
  case "$rc" in
    # Terminal exits (2=ESCALATE, 3=codex-unavailable, 6=HIGH_UNRESOLVED, 7=FINALIZE_FAILED)
    # retire the round counter; arm guard so unchanged-input re-invocation is blocked.
    # exit 4 is config error / unrecorded round: no change, an rc 3 marker stays (#3123).
    2|3|6|7)
      fp="$(compute_review_scope_fingerprint "$REPO_ROOT_VAL")" || fp=""
      rwc_arm_terminal "$rc" "$fp"
      ;;
    0) rt_clear_rc3_marker ;;
    # #2664: exit 1 leaves recovery evidence instead (not a guard).
    1)
      fp="$(compute_review_scope_fingerprint "$REPO_ROOT_VAL")" || fp=""
      rwc_arm_continuing "$rc" "$fp"
      rt_clear_rc3_marker
      ;;
  esac
  return "$rc"
}

# The intent of the session chain is named after first_session_id (#2748); unresolvable = no intent.
INTENT_FILE="$(node "$SCRIPT_CHECKOUT_ROOT/bin/plan-artifact-path" --step clarify_intent --session "$SESSION_ID" --plans-dir "$PLANS_DIR" 2>/dev/null || true)"
if [[ "${INTENT_FILE##*[/\\]}" == *-intent.md ]]; then INTENT_FILE="$PLANS_DIR/${INTENT_FILE##*[/\\]}"; else INTENT_FILE=""; fi

args=(
  --format test-review
  --session-id "$SESSION_ID"
  --plans-dir "$PLANS_DIR"
  --draft-file "$PLANS_DIR/$SESSION_ID-test-review.md"
  --cap 2
  --accepted-tradeoffs "$ACCEPTED_TRADEOFFS_FILE"
  --repo-root "$REPO_ROOT_VAL"
)
if [[ -n "$INTENT_FILE" ]]; then args+=(--class-members "$INTENT_FILE"); fi
# --fallback-brief only reads the round counter and ledger: no marker or context file is touched.
if (( RWC_FALLBACK_BRIEF == 1 )); then
  exec "$SCRIPT_CHECKOUT_ROOT/bin/run-codex-review-loop" "${args[@]}" "${RWC_FWD_ARGS[@]}"
fi

# Soft scope (#1371, #1993 S4): every changed path of the working tree, uncommitted included.
# An empty list ends with exit 10 before any marker is cleared: there is nothing to review.
EXIT_EMPTY_SCAN_SCOPE=10
CHANGED_FILES_CTX=""
if [[ "${REVIEW_TESTS_FULL_SCAN:-0}" != "1" ]]; then
  SCAN_RC=0
  SCAN_LIST="$(node "$SCRIPT_CHECKOUT_ROOT/skills/review-tests/scripts/list-scan-scope.js" "$REPO_ROOT_VAL")" || SCAN_RC=$?
  case "$SCAN_RC" in
    0)
      if [[ -z "$SCAN_LIST" ]]; then
        echo "[review-tests] No changed file in $REPO_ROOT_VAL (empty scan scope); nothing to review (exit $EXIT_EMPTY_SCAN_SCOPE)." >&2
        record_codex_exit "$EXIT_EMPTY_SCAN_SCOPE" "empty-scan-scope"
        exit "$EXIT_EMPTY_SCAN_SCOPE"
      fi
      CHANGED_FILES_FILE="$CONTROL_DIR/changed-files.txt"
      printf '## Changed files in this PR (scan scope)\n%s\n' "$SCAN_LIST" > "$CHANGED_FILES_FILE"
      CHANGED_FILES_CTX="$CHANGED_FILES_FILE"
      ;;
    3) ;;
    *) echo "[review-tests] WARNING: list-scan-scope.js failed (rc $SCAN_RC); reviewing without the scan-scope list." >&2 ;;
  esac
fi
rwc_clear_continuing
# CTX_CONCERNS_LOG is auto-generated from the ledger, never inherited (#2185): a
# stale parent value would leak an old carrier into this review. The CLI prints
# the carrier path only when it holds something to carry (rc 0); rc 3 is benign
# (nothing to carry), rc 5 is a real failure we warn about but do not fail on.
unset CTX_CONCERNS_LOG
clog_rc=0
CLOG_PATH="$("$SCRIPT_CHECKOUT_ROOT/bin/concern-ledger" render-concerns-log \
  --plans-dir "$PLANS_DIR" --session-id "$SESSION_ID" --format test-review)" || clog_rc=$?
if (( clog_rc == 0 )) && [[ -n "$CLOG_PATH" && -s "$CLOG_PATH" ]]; then
  export CTX_CONCERNS_LOG="$CLOG_PATH"
elif (( clog_rc != 0 && clog_rc != 3 )); then
  printf 'warning: concerns-log render failed (rc=%s); proceeding without CTX_CONCERNS_LOG\n' "$clog_rc" >&2
fi
for v in CTX_SURVEY_CODE CTX_SURVEY_HISTORY CTX_CONCERNS_LOG; do
  p="${!v:-}"
  if [[ -n "$p" && -s "$p" ]]; then args+=(--context "$p"); fi
done
TEST_DESIGN="$SCRIPT_CHECKOUT_ROOT/skills/_shared/test-design.md"
if [[ -s "$TEST_DESIGN" ]]; then args+=(--context "$TEST_DESIGN"); fi
PARSER_TESTS="$SCRIPT_CHECKOUT_ROOT/skills/_shared/test-design/parser-regex-tests.md"
if [[ -s "$PARSER_TESTS" ]]; then args+=(--context "$PARSER_TESTS"); fi
PROTECTION_TESTS="$SCRIPT_CHECKOUT_ROOT/skills/_shared/test-design/protection-fix-tests.md"
if [[ -s "$PROTECTION_TESTS" ]]; then args+=(--context "$PROTECTION_TESTS"); fi
if [[ -n "$CHANGED_FILES_CTX" ]]; then args+=(--context "$CHANGED_FILES_CTX"); fi
RC=0
# #1455: the reviewer output is captured (and still streamed) so a line-start
# INPUT_ERROR <path> can HALT via the same detector the CC fallback uses.
REVIEW_OUT="$(mktemp "${PLANS_DIR}/.rt-out-XXXXXX")" || exit 4
# #2842 invariant U: a review never launches while the unreviewed marker survives.
if ! rwc_clear_unreviewed "$CC_SID"; then
  rm -f "$REVIEW_OUT"
  echo "[review-tests] ERROR: the unreviewed marker could not be removed (HALT, exit 4)." >&2
  record_codex_exit 4 "HALT"
  exit 4
fi
rwc_input_fp_args "$CUR_FP"
bj_export_hash_out ${RWC_FWD_ARGS[@]+"${RWC_FWD_ARGS[@]}"}
"$SCRIPT_CHECKOUT_ROOT/bin/run-codex-review-loop" "${args[@]}" ${RWC_FP_ARGS[@]+"${RWC_FP_ARGS[@]}"} \
  ${RWC_FWD_ARGS[@]+"${RWC_FWD_ARGS[@]}"} > "$BJ_OUT_FILE" 2> "$BJ_ERR_FILE" || RC=$?
# A copy the detector can read after bj_post_wrapper removes the capture; a failed copy is an
# unreadable output, which the detector HALTs on. The round gate reads the loop's RC, not the HALT.
cp "$BJ_OUT_FILE" "$REVIEW_OUT" || rm -f "$REVIEW_OUT"
rwc_post_round "$RC" "$BJ_OUT_FILE"
bj_post_wrapper "$RC"
DETECT_RC=0
bash "$SCRIPT_CHECKOUT_ROOT/bin/lib/codex-review-loop/detect-input-error.sh" "$REVIEW_OUT" || DETECT_RC=$?
rm -f "$REVIEW_OUT"
if (( DETECT_RC != 0 )); then
  # Input contract violated (or output unreadable): HALT without arming the terminal guard.
  echo "[review-tests] ERROR: the reviewer could not read a review target (INPUT_ERROR); HALT." >&2
  record_codex_exit 4 "HALT"
  exit 4
fi
arm_terminal_guard "$RC" || true
case "$RC" in
  4|7|11|12) record_codex_exit "$RC" "HALT" ;;
esac
exit "$RC"
