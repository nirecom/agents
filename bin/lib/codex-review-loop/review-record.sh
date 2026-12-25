#!/usr/bin/env bash
# bin/lib/codex-review-loop/review-record.sh — the loop's side of the step-wide review record
# (#2938 D1 / D2 / D2a). Every file of the record is owned by bin/review-rounds; this lib only
# calls it. Sourced by bin/run-codex-review-loop. Caller-scope globals: SID FORMAT
# ROUND PRESTAGED_MODE INPUT_KIND FINAL_RC; optional INPUT_FP (reviewed-input fingerprint).
# Sets RR_RUN_ID, RR_CAP_ROUNDS, PP_ROUND_RECORDED, PP_APPEND_RUN_ID; reads BL_ROW_SCOPE,
# BL_ACTIVE (baseline-pass.sh) and vd_unreviewed_round (verdict-dispatch.sh).
# Depends on srn_commits (round-counter.sh) and vs_name.

_REVIEW_RECORD_SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"

RR_RUN_ID=""
PP_APPEND_RUN_ID=""

_rr_cli() { node "$_REVIEW_RECORD_SCRIPT_CHECKOUT_ROOT/bin/review-rounds" "$@"; }

# _rr_cli_gated <args...> — the CLI's stdout into RR_OUT, its stderr passed through. Code 1 stays 1
# only for the intended reentry refusals; any other failure (a crash, a missing script) is 4.
_rr_cli_gated() {
  local errf rc=0
  RR_OUT=""
  errf="$(mktemp)" || return 4
  RR_OUT="$(_rr_cli "$@" 2>"$errf")" || rc=$?
  cat "$errf" >&2
  if (( rc == 1 )) && ! grep -qE '^review-rounds: REASON=reentry-(unreadable|limit):' "$errf"; then rc=4; fi
  rm -f "$errf"
  return "$rc"
}

_rr_fp_args() {
  RR_FP_ARGS=()
  [[ -n "${INPUT_FP:-}" ]] && RR_FP_ARGS=(--fingerprint "$INPUT_FP")
  return 0
}

# rr_preflight — D2a: the record must take a row, parked rows are replayed, a leftover
# inflight halts (exit 4); then this run's inflight is opened. A reentry refusal exits 1.
rr_preflight() {
  local rc=0
  _rr_cli_gated preflight --session "$SID" --format "$FORMAT" || rc=$?
  if (( rc != 0 )); then
    echo "run-codex-review-loop: review record preflight failed for ${SID}/${FORMAT}; no review round was started" >&2
    (( rc == 1 )) && exit 1
    exit 4
  fi
  RR_RUN_ID="$RR_OUT"
}

# rr_derive_round — set RR_DERIVED_ROUND from the review record (#3143 S10: the record, not the
# round file, is the round's source). Returns 1 on a reentry refusal, 4 otherwise.
rr_derive_round() {
  local out rc=0 line
  RR_DERIVED_ROUND=""
  RR_CAP_ROUNDS=""
  _rr_cli_gated next-round --session "$SID" --format "$FORMAT" || rc=$?
  out="$RR_OUT"
  if (( rc != 0 )); then
    echo "run-codex-review-loop: the next round could not be derived from the review record for ${SID}/${FORMAT}" >&2
    (( rc == 1 )) && return 1
    return 4
  fi
  while IFS= read -r line; do
    [[ "$line" == round=* ]] && RR_DERIVED_ROUND="${line#round=}"
    [[ "$line" == cap_rounds=* ]] && RR_CAP_ROUNDS="${line#cap_rounds=}"
  done <<< "$out"
  [[ "$RR_DERIVED_ROUND" =~ ^[1-9][0-9]*$ ]] && return 0
  echo "run-codex-review-loop: review-rounds next-round printed no round: $out" >&2
  return 4
}

# rr_close_inflight — EXIT-trap cleanup of an inflight no append consumed (a non-committing exit).
rr_close_inflight() {
  [[ -n "$RR_RUN_ID" ]] || return 0
  _rr_cli inflight-close --session "$SID" --format "$FORMAT" --run-id "$RR_RUN_ID" 2>/dev/null || true
  RR_RUN_ID=""
}

# rr_record_round <rc> — append this run's row when <rc> commits the round (D2). Non-zero when
# the row did not reach the record (it is parked, or the inflight is kept for accept-gap). A
# path-kind CC-fallback round appends --no-park: its failure is undone (S1-4) except the recorded version, never replayed.
rr_record_round() {
  local rc="$1" source="codex" run_id="$RR_RUN_ID" nopark=()
  srn_commits "$rc" || return 0
  [[ "${PRESTAGED_MODE:-0}" == "1" ]] && source="cc-fallback"
  [[ "${PRESTAGED_MODE:-0}" == "1" && "${INPUT_KIND:-}" == "path" ]] && nopark=(--no-park)
  _rr_fp_args
  # #3267 S10: the open HIGH count and the reviewed HEAD, for the held guidance; each only when known.
  local facts=() head=""
  [[ "${HIGH_N:-}" =~ ^[0-9]+$ ]] && facts+=(--open-high "$HIGH_N")
  head="$(git rev-parse --verify --quiet HEAD 2>/dev/null)" || head=""
  [[ "$head" =~ ^[0-9a-f]{7,64}$ ]] && facts+=(--input-head "$head")
  [[ "${CAP:-}" =~ ^[1-9][0-9]*$ ]] && facts+=(--cap "$CAP")
  # The store consumes the inflight on every outcome but a total write failure, which it keeps.
  RR_RUN_ID=""
  # shellcheck disable=SC2034  # read by rr_round_landed (pp_round_settle)
  (( ${#nopark[@]} > 0 )) && PP_APPEND_RUN_ID="$run_id"
  if ! _rr_cli append --session "$SID" --format "$FORMAT" --counter-round "$ROUND" --scope "${BL_ROW_SCOPE:-full}" \
        --exit "$rc" --verdict "$(vs_name "$rc")" --source "$source" --run-id "$run_id" \
        "${RR_FP_ARGS[@]}" "${facts[@]+"${facts[@]}"}" "${nopark[@]+"${nopark[@]}"}"; then
    # bl_record_after_round ran first: with the baseline on, only an unreviewed round leaves the version ref unmoved.
    local versioned=0 reset="the next review exits 11 (BASELINE_FAILED) until a downstream reset (re-run /workflow-init)"
    if [[ "${BL_ACTIVE:-0}" == 1 ]] && ! vd_unreviewed_round; then versioned=1; fi
    if (( ${#nopark[@]} > 0 && versioned == 1 )); then
      echo "run-codex-review-loop: the fallback round ${ROUND} did not reach the review record; its counter, ledger and row are undone but the reviewed version it recorded stays, so ${reset}; make the record writable, reset, then review again. No reset is needed when a later line says the row landed" >&2
    elif (( ${#nopark[@]} > 0 )); then
      echo "run-codex-review-loop: the fallback round ${ROUND} did not reach the review record; the round is undone (counter, ledger and row unchanged) — re-run the fallback once the record is writable" >&2
    else
      echo "run-codex-review-loop: counter round ${ROUND} is committed but is not in the review record; re-run once the record is writable (a parked row is replayed), or run bin/review-rounds accept-gap" >&2
      (( versioned == 1 )) && echo "run-codex-review-loop: the round also recorded its reviewed version; if its row was not parked or is dropped with accept-gap, ${reset}" >&2
    fi
    return 1
  fi
  # shellcheck disable=SC2034  # read by the loop's EXIT trap (pp_round_restore gate)
  (( ${#nopark[@]} > 0 )) && PP_ROUND_RECORDED=1
  return 0
}

# rr_round_landed — whether the --no-park append of PP_APPEND_RUN_ID reached the record although
# its CLI failed (#2478 C1): 0 recorded, 1 not recorded, 2 undeterminable.
rr_round_landed() {
  local out
  [[ -n "${PP_APPEND_RUN_ID:-}" ]] || return 2
  out="$(_rr_cli has-run --session "$SID" --format "$FORMAT" --run-id "$PP_APPEND_RUN_ID" 2>/dev/null)" || return 2
  case "$out" in
    recorded=1) return 0 ;;
    recorded=0) return 1 ;;
    *) return 2 ;;
  esac
}

# rr_exit_codex_unavailable — exit 3: codex produced no review. Nothing is staged; the caller's
# CC fallback re-enters the loop as a prestaged round (#2478).
rr_exit_codex_unavailable() {
  exit 3
}
