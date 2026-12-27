#!/usr/bin/env bash
# bin/lib/codex-review-loop/verdict-dispatch.sh — tally->verdict mapping for
# bin/run-codex-review-loop (SSOT: skills/_shared/codex-review-loop.md). Holds
# the reviewer-pass verdict dispatch, the prestaged/fallback-pass completeness
# gate, and the prestaged verdict+finalize. Caller globals: ROUND HIGH_N MED_N
# LOW_N CAP RISK_SIGNAL FINAL_EXIT FINAL_RC
# LEDGER LEDGER_FORMAT PLANS_DIR SID TMP_OUT CL_CLI INPUT_KIND PRESTAGED_MODE PRESTAGED_EXEC
# ROUND_EXPLICIT BL_ROW_SCOPE.
_VERDICT_DISPATCH_SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"

# cl_allowed_producers_list — the closed producer set for $LEDGER_FORMAT, read
# from the ledger library itself (CPR-SSOT: the mapping lives in core.sh) in a
# subshell so none of its cl_* functions leak into the loop's namespace.
cl_allowed_producers_list() {
  local lib
  lib="$(dirname "$CL_CLI")/lib/concern-ledger.sh"
  [[ -f "$lib" ]] || return 1
  (
    # shellcheck source=/dev/null
    . "$lib" >/dev/null 2>&1 || exit 1
    cl_allowed_producers "$LEDGER_FORMAT" 2>/dev/null || true
  )
}

# require_verdict_bin — resolve review-loop-verdict into VERDICT_BIN (the caller's local when it
# declares one); exit 4 when it is missing or not executable.
require_verdict_bin() {
  VERDICT_BIN="${_VERDICT_DISPATCH_SCRIPT_CHECKOUT_ROOT}/bin/review-loop-verdict"
  [[ -x "$VERDICT_BIN" ]] && return 0
  echo "run-codex-review-loop: review-loop-verdict not found or not executable: $VERDICT_BIN" >&2
  exit 4
}

# _verdict_uncap_extra — an extra-delta round is outside the cap (#2929 Step 7): judged at it, an open
# MEDIUM would downgrade to APPROVED. A later --cap wins, so this one puts the round below its cap.
_verdict_uncap_extra() {
  [[ "${BL_ROW_SCOPE:-}" == "extra-delta" ]] && VERDICT_ARGS+=("--cap" "$(( ROUND + 1 ))")
  return 0
}

# dispatch_codex_verdict — the reviewer-pass mapping (planner formats and the
# security-code codex pass). Sets FINAL_EXIT; the per-round-cap finalize is the
# only place a reviewer pass writes an artifact.
dispatch_codex_verdict() {
  local VERDICT_BIN VERDICT_DECISION VERDICT_RC
  require_verdict_bin
  local -a VERDICT_ARGS=("$ROUND" "$HIGH_N" "$MED_N" "$LOW_N" "--cap" "$CAP")
  _verdict_uncap_extra
  [[ -n "$RISK_SIGNAL" ]] && VERDICT_ARGS+=("--risk-signal" "$RISK_SIGNAL")
  VERDICT_DECISION=$("$VERDICT_BIN" "${VERDICT_ARGS[@]}")
  VERDICT_RC=$?
  : "${VERDICT_DECISION:=}"

  # Round 1 is the first review — no fix->re-review iteration has happened yet, so
  # an unresolved verdict must CONTINUE (exit 1) and hand the author a round to
  # fix, even for CAP=1 formats whose round 1 already sits at the cap (#2276
  # S9-c). The cap menu (escalate/terminal) only applies from round 2 on; a
  # cap-round artifact is still written by the trailing terminal-finalize.
  case "$VERDICT_RC" in
    1|2|6) if (( ROUND <= 1 )); then VERDICT_RC=1; fi ;;
  esac

  case "$VERDICT_RC" in
    0)
      # A review that left files unread can close neither a MEDIUM nor a LOW it did not judge (stale) (#3337).
      if grep -qE '^## Codex Review Scope: (TRUNCATED|BASE-)' "$TMP_OUT" \
        && { (( MED_N > 0 )) || grep -qE '^C[0-9]+\|LOW\|open\|([^|]*\|){6}[^|]*stale' "$LEDGER"; }; then
        if (( MED_N > 0 || ROUND >= CAP )); then
          finalize_ledger escalate "$( (( MED_N > 0 )) && echo medium || echo low ) concerns remain at the budget ceiling and the review did not cover every file" 2
          FINAL_EXIT=2
        else
          FINAL_EXIT=1
        fi
      else
        # An APPROVED with open MEDIUM is the cap downgrade; vs_emit notes it (#2937 D7).
        # shellcheck disable=SC2034
        if (( MED_N > 0 )); then DOWNGRADED_MEDIUM="$MED_N"; fi
        close_ledger_on_approve
        FINAL_EXIT=0
      fi
      ;;
    1) FINAL_EXIT=1 ;;
    2)
      finalize_ledger escalate "risk signal present at the budget ceiling" 2
      FINAL_EXIT=2
      ;;
    6) finalize_ledger terminal \
         "high-severity concerns remain unresolved at the budget ceiling" 6
       FINAL_EXIT=6 ;;
    4)
      echo "run-codex-review-loop: review-loop-verdict argument error (round=$ROUND high=$HIGH_N med=$MED_N low=$LOW_N)" >&2
      exit 4
      ;;
    *)
      echo "run-codex-review-loop: review-loop-verdict unexpected exit: $VERDICT_RC" >&2
      exit 4
      ;;
  esac

  # An extra-delta round has no next round to fix in (#2929 Step 4): a revision request escalates.
  if [[ "$FINAL_EXIT" == "1" && "${BL_ROW_SCOPE:-}" == "extra-delta" ]]; then
    finalize_ledger escalate "the extra delta review raised a revision" 2
    FINAL_EXIT=2
  fi

  # The last round the caller is allowed to run (ROUND >= CAP, #3143: no extension
  # round) has ended unresolved: there is no next round to carry the ledger, so
  # this is where it is finalized.
  if [[ "$FINAL_EXIT" == "1" ]] && (( ROUND >= CAP )); then
    finalize_ledger terminal "round cap reached without convergence" 1
  fi
}

# vd_unreviewed_round — the single test for a scanner-only round that must not approve, records no version and
# leaves its change Dropped (bl_record_after_round): the scanner did not run, or it covered only a part of an
# extra delta, which has no next round for the rest. A JOIN follows a codex review of the same input: never one.
vd_unreviewed_round() {
  [[ "$INPUT_KIND" == "ref" && "${PRESTAGED_MODE:-0}" == 1 && "${ROUND_EXPLICIT:-0}" != 1 ]] || return 1
  case "$PRESTAGED_EXEC" in
    ABSENT) return 0 ;;
    PERFORMED|COMPLETE) return 1 ;;
    *) [[ "${BL_ROW_SCOPE:-}" == "extra-delta" ]] ;;
  esac
}

# dispatch_prestaged_verdict — the fallback/scanner pass. Same verdict engine as
# the reviewer pass, but every unconverged round ends with a per-round terminal
# artifact (converged:false) regardless of cap position (#2276 S8-d / X1).
# terminal mode never deletes the ledger, so the round persists for the next
# pass; a refused finalize exits 7.
dispatch_prestaged_verdict() {
  local VERDICT_BIN VERDICT_RC why="unresolved concerns remain at the end of the round"
  require_verdict_bin
  local -a VERDICT_ARGS=("$ROUND" "$HIGH_N" "$MED_N" "$LOW_N" "--cap" "$CAP")
  _verdict_uncap_extra
  [[ -n "$RISK_SIGNAL" ]] && VERDICT_ARGS+=("--risk-signal" "$RISK_SIGNAL")
  "$VERDICT_BIN" "${VERDICT_ARGS[@]}" >/dev/null
  VERDICT_RC=$?
  # No open concern is no approval when the change was not reviewed, and round 1 has no revision to
  # hand back for it: exit 2 in every round. A verdict on open concerns (1, 6) stands.
  if [[ "$VERDICT_RC" == [02] ]] && vd_unreviewed_round; then
    VERDICT_RC=2
    why="the change was not reviewed in full (fallback scanner: ${PRESTAGED_EXEC})"
  else
    # Round-1 continuation, symmetric with the reviewer pass (#2276 S9-c): the
    # first fallback round hands back a revision (exit 1) rather than escalating,
    # while its per-round terminal artifact is still written below.
    case "$VERDICT_RC" in
      1|2|6) if (( ROUND <= 1 )); then VERDICT_RC=1; fi ;;
    esac
  fi

  case "$VERDICT_RC" in
    0)
      # Converged: no open concerns remain — no artifact, close the ledger's open rows.
      # shellcheck disable=SC2034  # an open MEDIUM here is the cap downgrade vs_emit notes
      if (( MED_N > 0 )); then DOWNGRADED_MEDIUM="$MED_N"; fi
      close_ledger_on_approve
      FINAL_EXIT=0
      return 0
      ;;
    1|2|6) FINAL_EXIT="$VERDICT_RC"
       [[ "$FINAL_EXIT" == "1" && "${BL_ROW_SCOPE:-}" == "extra-delta" ]] && FINAL_EXIT=2 ;;
    4)
      echo "run-codex-review-loop: review-loop-verdict argument error (round=$ROUND high=$HIGH_N med=$MED_N low=$LOW_N)" >&2
      exit 4
      ;;
    *)
      echo "run-codex-review-loop: review-loop-verdict unexpected exit: $VERDICT_RC" >&2
      exit 4
      ;;
  esac

  finalize_ledger terminal "$why" "$FINAL_EXIT"
}
