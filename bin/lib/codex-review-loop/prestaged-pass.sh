#!/usr/bin/env bash
# bin/lib/codex-review-loop/prestaged-pass.sh — PRESTAGED (scanner fallback) pass
# for bin/run-codex-review-loop (#2276 S8-d), extracted verbatim under
# rules/coding/file-split.md Pattern A to keep the entrypoint under the 500-line
# HARD limit. Sourced by the loop: reads/writes its caller-scope round & ledger
# globals and calls die(), the round-counter/ledger helpers and
# dispatch_prestaged_verdict (all loaded before the first call). `exit` here ends
# the process, as at the original call site.

# prestaged_next_round — the round an ADVANCE would allocate, derived from the review record
# (#3143 S10), read only. Sets ROUND_PREV / ROUND_FILE_EXISTED / RR_DERIVED_ROUND and prints
# the round; returns rr_derive_round's code (1 unreadable state, 4 otherwise) on failure.
prestaged_next_round() {
  round_file_snapshot
  rr_derive_round || return $?
  printf '%s\n' "$RR_DERIVED_ROUND"
}

# prestaged_advance_round — allocate and PERSIST the next round under the round lock
# (PRESTAGED_ADVANCED=1). A fresh cycle carries the prior cycle's rows into a new cycle
# (#3267 S15). Any failure exits 4 (#2256 C16).
prestaged_advance_round() {
  local own_lock=0
  # The path-kind round already holds the lock until its EXIT trap (#2478 C2).
  if (( ${ROUND_LOCK_HELD:-0} != 1 )); then
    acquire_round_lock
    own_lock=1
  fi
  # Called in this shell (not $(...)) so ROUND_PREV / ROUND_FILE_EXISTED survive.
  prestaged_next_round > /dev/null || exit $?
  ROUND="$RR_DERIVED_ROUND"
  round_cap_precheck
  fbc_check_round
  # The path-kind pass has written or checked its sent record in bl_build_input.
  [[ "${INPUT_KIND:-}" == "ref" ]] && bl_require_sent
  write_round_file "$ROUND"
  PRESTAGED_ADVANCED=1
  # A path-kind round 1 starts its cycle in parse_round1_numbered; starting it here too
  # would count the cycle twice.
  if (( ROUND == 1 && ROUND_FILE_EXISTED == 0 )) && [[ -f "${LEDGER:-}" && "${INPUT_KIND:-}" != "path" ]]; then
    if ! ledger_cli begin-round --round 1 >/dev/null; then
      echo "run-codex-review-loop: cannot start the next concern cycle on ${LEDGER}; halting to avoid reducing into the previous cycle" >&2
      exit 4
    fi
  fi
  (( own_lock == 1 )) && release_round_lock
  return 0
}

# Joins the current round, no reviewer run, no counter advance. stage ->
# per-round completeness -> reduce -> verdict -> per-round terminal artifact
# when unconverged (#2276 S8-d).
run_prestaged_pass() {
  # Loaded first: a missing report is a config fault (exit 4) whatever the round state is.
  TMP_OUT=$(mktemp) || die "mktemp failed"
  rk_load_prestaged

  # Two ways to enter a prestaged round (#2276 S8-d):
  #  - JOIN (--round / --force-round named): the reviewer pass already opened
  #    this round and owns its counter (X-chain fch_scan --round N). Re-enter
  #    that exact number and advance nothing.
  #  - ADVANCE (no round named): the scanner fallback re-run after a codex
  #    exit-3 rollback. Allocate the next round and PERSIST the counter exactly
  #    as the reviewer pass does, so the fallback round is consumed against the
  #    round cap (S9-c). A JOIN names the record's current round: its last round,
  #    or round 1 before any row exists (#3143 S10).
  if (( ROUND_EXPLICIT == 1 )); then
    local join_round
    [[ -z "${ROUND:-}" && -n "${FORCE_ROUND:-}" ]] && ROUND="$FORCE_ROUND"
    rr_derive_round || exit $?
    join_round=$(( RR_DERIVED_ROUND > 1 ? RR_DERIVED_ROUND - 1 : 1 ))
    if (( ROUND != join_round )); then
      echo "run-codex-review-loop: a prestaged JOIN must name the review record's current round (${join_round}), got ${ROUND}" >&2
      exit 4
    fi
  else
    # The row scope, the extra-delta cap bypass and the version record need it (#2929 Steps 4/6).
    # bl_build_input is not called: the sent record is the one --fallback-brief wrote.
    bl_derive_scope
    if fbc_grouped; then fbc_load_settled; fi
    prestaged_advance_round
    if [[ -n "$FBC_SETTLED" ]]; then pp_keep_raw; fi
  fi

  FINAL_EXIT=0
  HIGH_N=0; MED_N=0; LOW_N=0

  # Checked before the reduce commits the round: a missing verdict engine halts while
  # REDUCE_COMMITTED is still false, so the counter rolls back instead of leaving a record gap.
  require_verdict_bin

  if ! ledger_cli stage --round "$ROUND" --producer "$PRESTAGED_PRODUCER" \
        --exec "$PRESTAGED_EXEC" --parser anchored --from-report "$TMP_OUT" >/dev/null 2>&1; then
    echo "run-codex-review-loop: failed to write ledger to $LEDGER" >&2
    exit 4
  fi

  # Completeness is the reducer's job (cl_round_complete_for, CPR-SSOT): a round
  # where the single staged producer is COMPLETE and in the allowed set folds; a
  # PARTIAL/ABSENT or out-of-set delta leaves its concerns open+stale. The loop
  # does not re-derive an all-producers-present gate here — scanner-alone (or
  # codex-alone) completes a review-security-shared round (#2276 S8-d).
  REDUCE_RC=0
  TALLY="$(ledger_cli reduce --round "$ROUND" 2>/dev/null)" || REDUCE_RC=$?
  if (( REDUCE_RC != 0 )) || [[ -z "$TALLY" ]] || [[ ! -f "$LEDGER" ]]; then
    echo "run-codex-review-loop: round ${ROUND} could not be folded into the ledger (reduce rc=${REDUCE_RC}); refusing to judge it from the previous round's tally" >&2
    exit 4
  fi

  for _kv in $TALLY; do
    case "$_kv" in
      open_high=*)   HIGH_N="${_kv#*=}" ;;
      open_medium=*) MED_N="${_kv#*=}" ;;
      open_low=*)    LOW_N="${_kv#*=}" ;;
    esac
  done
  [[ "$HIGH_N" =~ ^[0-9]+$ ]] || HIGH_N=0
  [[ "$MED_N"  =~ ^[0-9]+$ ]] || MED_N=0
  [[ "$LOW_N"  =~ ^[0-9]+$ ]] || LOW_N=0

  # A clean scanner report legitimately leaves the ledger header-only: nothing
  # was raised, so the round APPROVES (#2276 P4). Only guard the inconsistent
  # case — the tally claims open concerns the ledger cannot show — which would
  # otherwise be judged from a stale or lost round (#2025-class data loss).
  if (( HIGH_N + MED_N + LOW_N > 0 )) \
      && [[ -f "$LEDGER" ]] && ! grep -qE '^C[0-9]+\|' "$LEDGER"; then
    echo "run-codex-review-loop: reduce reports ${HIGH_N}/${MED_N}/${LOW_N} open concerns for round ${ROUND} but the ledger holds no concern entries; refusing to judge from an inconsistent ledger" >&2
    exit 4
  fi
  # Committed only after the sanity check: its exit 4 leaves the round unsettled, so
  # _srn_rollback restores ROUND_PREV instead of consuming a round the record has no row for.
  # shellcheck disable=SC2034  # read by round-counter.sh (srn_commits, _srn_rollback)
  REDUCE_COMMITTED=true

  dispatch_prestaged_verdict

  vs_emit "$FINAL_EXIT"
}
