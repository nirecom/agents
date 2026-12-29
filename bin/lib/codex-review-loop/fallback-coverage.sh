#!/usr/bin/env bash
# bin/lib/codex-review-loop/fallback-coverage.sh — how much of the change a fallback review covered (#2777, #3373):
# the one rule for what an incomplete review may conclude, and the check of the settled result of a grouped review
# (bin/settle-fallback-review) before a round is spent on it. Source only; it needs no other library when sourced.
# Caller globals: INPUT_KIND FORMAT SID REPO_ROOT_ARG CONTROL_DIR HIGH_N MED_N LOW_N ROUND CAP BL_ROW_SCOPE
# ROUND_EXPLICIT PRESTAGED_EXEC PRESTAGED_REPORT.

FBC_RC=""
FBC_SETTLED=""
FBC_SETTLED_ROUND=""
FBC_FIRST_REVIEWS=0
FBC_WAS_DROPPED=0

# fbc_exec — COMPLETE, PARTIAL or ABSENT; every label but the two complete ones means a part was not reviewed.
fbc_exec() {
  case "${PRESTAGED_EXEC:-}" in
    PERFORMED|COMPLETE) printf 'COMPLETE' ;;
    ABSENT) printf 'ABSENT' ;;
    *) printf 'PARTIAL' ;;
  esac
}

fbc_last_round() { [[ "${BL_ROW_SCOPE:-}" == "extra-delta" ]] || (( ROUND >= CAP )); }

# fbc_verdict <engine rc 0|1|2|6> — sets FBC_RC, the verdict exit of a fallback round. Only a complete review closes a
# concern it does not name, so with an incomplete one any open concern keeps the ledger open. ABSENT of a JOIN counts
# as PARTIAL: codex reviewed the same input.
fbc_verdict() {
  local rc="$1" coverage open=$(( HIGH_N + MED_N + LOW_N ))
  coverage="$(fbc_exec)"
  FBC_RC="$rc"
  if [[ "$coverage" == "COMPLETE" ]]; then
    (( rc != 0 && ROUND <= 1 )) && FBC_RC=1
    [[ "$FBC_RC" == "1" && "${BL_ROW_SCOPE:-}" == "extra-delta" ]] && FBC_RC=2
    return 0
  fi
  [[ "$coverage" == "ABSENT" && "${ROUND_EXPLICIT:-0}" == 1 ]] && coverage="PARTIAL"
  if [[ "$coverage" == "PARTIAL" ]] && (( open == 0 )); then
    FBC_RC=0
  elif ! fbc_last_round; then
    FBC_RC=1
  elif [[ "$rc" != "6" ]]; then
    FBC_RC=2
  fi
  return 0
}

# fbc_grouped — whether the fallback review of this run is split into file groups.
fbc_grouped() {
  [[ -n "${REPO_ROOT_ARG:-}" && "${BL_REPO_IMPLICIT:-0}" != 1 ]] || return 1
  [[ "$FORMAT" == "security-code" || "$FORMAT" == "test-review" ]]
}

fbc_dir() { printf '%s/%s-fallback' "$CONTROL_DIR" "$FORMAT"; }

_fbc_halt() {
  echo "run-codex-review-loop: $1; no review round was used. Start over from the brief: rerun this loop with --fallback-brief, review its groups, then settle them with bin/settle-fallback-review" >&2
  exit 4
}

# fbc_load_settled — the settled result of the grouped review behind PRESTAGED_REPORT; exits 4 before a round is used
# when the report is not the one this run settled. PRESTAGED_EXEC becomes the settled value: the caller's label is
# the reviewer's own claim.
fbc_load_settled() {
  local out line dir
  dir="$(fbc_dir)"
  out="$(node "$(dirname "${BASH_SOURCE[0]}")/../review-groups/fallback-check.js" --dir "$dir" --session "$SID" \
    --format "$FORMAT" --report "$PRESTAGED_REPORT" 2>&1)" || _fbc_halt "the fallback report was not settled in this run (${out:-no reason was printed})"
  FBC_SETTLED="$dir/settled.json"
  while IFS= read -r line; do
    case "$line" in
      completeness=*) PRESTAGED_EXEC="${line#*=}" ;;
      round=*) FBC_SETTLED_ROUND="${line#*=}" ;;
      first_reviews=*) FBC_FIRST_REVIEWS="${line#*=}" ;;
      was_dropped=*) FBC_WAS_DROPPED="${line#*=}" ;;
    esac
  done <<<"$out"
}

# fbc_check_round — the round about to be used is the one the groups were briefed for.
fbc_check_round() {
  [[ -z "$FBC_SETTLED" || "$ROUND" == "$FBC_SETTLED_ROUND" ]] && return 0
  _fbc_halt "the fallback report was settled for round ${FBC_SETTLED_ROUND}, but the next round is ${ROUND}"
}
