#!/usr/bin/env bash
# Tests: bin/workflow/jev-judge
# Tags: TL2, bin, jev, two-stage, skip-gate, superseded, shared-lib, scope:issue-specific, pwsh-not-required
# Helpers shared by the fragments of tests/bin/feature-2460-jev-judge-skip-superseded.sh, sourced
# after _skip-lib.sh: two queries in order, and the state a superseded settle must not move.
if [ "${BASH_SOURCE[0]}" = "$0" ]; then echo "_superseded-lib.sh: source only" >&2; exit 1; fi

# qa_qb <fixture>: query A (every key p=0.95, all true) then B (K1 p=0.05: short circuit false).
# B is made strictly newer by created_ms (sleep), so the newer-owner outcome never rests on
# the lexical order of two random ticket ids; newer_premise asserts that.
qa_qb() {
  sk_fx "$1" detail
  mock_p 0.95; sk_query detail; TA="$TICKET"; TA_CREATED="$(sk_created "$TA")"
  sleep 0.05
  mock_p 0.95 "$K1" 0.05; sk_query detail; TB="$TICKET"
  newer_premise "$1"
  TICKET="$TA"
}
# newer_premise <label>: B's created_ms is strictly greater than A's (TA_CREATED, TB).
newer_premise() {
  local cb; cb="$(sk_created "$TB")"
  check "$1: premise: B queried strictly later than A (created_ms)" "1" \
    "$([ "$cb" -gt "$TA_CREATED" ] 2>/dev/null && echo 1 || echo 0)"
}
# snap: the state that must not move when record-skip-judgment is not called.
snap() { S_MS="$(ms_sha detail)"; S_MT="$(sq state-mtime "$SID")"; S_EV="$(sk_events detail)"; S_ST="$(sk_status detail)"; }
unmoved() {
  check "$1: MS byte-identical" "$S_MS" "$(ms_sha detail)"
  check "$1: state file not rewritten (mtime), events and status unchanged" "$S_MT|$S_EV|$S_ST" \
    "$(sq state-mtime "$SID")|$(sk_events detail)|$(sk_status detail)"
}
superseded_out() {
  check "$1: exit 0, RESULT=ok, SKIP=false, SETTLE=superseded" "0|ok|false|superseded" \
    "$JJ_RC|$(kv RESULT)|$(kv SKIP)|$(kv SETTLE)"
  check "$1: no RECORDED line (record-skip-judgment not called)" "0" "$(grep -c '^RECORDED=' "$OUT")"
}
