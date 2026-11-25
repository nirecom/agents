#!/usr/bin/env bash
# Tests: bin/run-codex-review-loop, bin/lib/codex-review-loop/review-record.sh
# Tags: feature-2938, feature-2478, feature-3143, review-record, codex-review-loop, unrecorded, accept-gap, scope:issue-specific, TL2, dup-group-keep:time-hard-limit
#
# #2938 T5-10, T5-11: a failed append is exit 4 with no sentinel, parks the row in
# -unrecorded.jsonl and commits the counter; a later run or hand-over replays it, or
# accept-gap lets the loop pass; a leftover inflight halts preflight until accept-gap.
# #3143: rows are schema v2 (reentry / round); the T5-7 extension cases are retired with the budget.
# TL3 gap: a real codex CLI round is not run; the reviewer is the stub of tests/bin/feature-2937-review-loop/fixture.sh.
set -uo pipefail

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# shellcheck source=tests/lib/harness.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"
# shellcheck source=tests/bin/feature-2937-review-loop/fixture.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/bin/feature-2937-review-loop/fixture.sh"
# shellcheck source=tests/bin/feature-2478-fallback/helpers.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/bin/feature-2478-fallback/helpers.sh"

F=detail-plan
LOOP_ARGS=(--cap 3)
unrec() { side "$1" "$2" -unrecorded.jsonl; }
# broken <sid> <fmt> — one loop whose reviewer moves the record aside (earlier rows are kept,
# D2a) and puts a directory in its place mid-run. mend <sid> <fmt> undoes it.
broken() {
    local r; r="$(rec "$1" "$2")"
    printf -v FX_MID 'mv %q %q 2>/dev/null; mkdir -p %q' "$r" "$r.aside" "$r"
    export FX_MID
    loop "$1" "$2" "${LOOP_ARGS[@]}"
    unset FX_MID
}
mend() {
    local r; r="$(rec "$1" "$2")"
    rmdir "$r"
    mv "$r.aside" "$r" 2>/dev/null || true
}
now_iso() { node -e 'process.stdout.write(new Date().toISOString())'; }

case_begin "t5-10-failed-append-parks-the-row-and-replays-it" "bin/lib/codex-review-loop/review-record.sh"
broken g10 "$F"
assert_eq "a failed append is exit 4" "4" "$L_RC"
assert_not_contains "with no sentinel" "REVIEW_LOOP_VERDICT:" "$L_OUT"
assert_eq "the row is parked in the first sid's control dir" "present" "$(clf_file_state "$(unrec g10 "$F")")"
assert_eq "the counter still commits the round" "1" "$(head -n 1 "$(clf_round_path "$P" g10 "$F")" 2>/dev/null | tr -d '\r')"
mend g10 "$F"
loop g10 "$F" "${LOOP_ARGS[@]}"
assert_eq "after the fix the loop runs round 2" "1" "$L_RC"
assert_eq "the record holds the replayed row and the new one" "2" "$(rows g10 "$F")"
assert_eq "the replayed row is round 1" "1" "$(row g10 "$F" 1 round)"
assert_eq "the parked rows are consumed" "missing" "$(clf_file_state "$(unrec g10 "$F")")"
case_end

case_begin "t5-10-hand-over-generation-replays-the-row" "bin/lib/codex-review-loop/review-record.sh"
st seed g10a
broken g10a "$F"
assert_eq "precondition: exit 4 on generation A" "4" "$L_RC"
mend g10a "$F"
st seed g10b
st handover g10b g10a
loop g10b "$F" "${LOOP_ARGS[@]}"
assert_ne "generation B runs" "4" "$L_RC"
assert_eq "B replays A's parked row into the first sid's record" "2" "$(rows g10a "$F")"
assert_eq "the parked rows are consumed" "missing" "$(clf_file_state "$(unrec g10a "$F")")"
case_end

case_begin "t5-10-accept-gap-lets-the-loop-pass" "bin/lib/codex-review-loop/review-record.sh"
broken g10g "$F"
assert_eq "precondition: exit 4" "4" "$L_RC"
loop g10g "$F" "${LOOP_ARGS[@]}"
assert_eq "while the record stays unwritable the loop halts" "4" "$L_RC"
rr accept-gap --session g10g --format "$F" --reason "record was replaced by a directory"
assert_eq "accept-gap succeeds" "0" "$R_RC"
assert_eq "it moves the parked rows away" "missing" "$(clf_file_state "$(unrec g10g "$F")")"
assert_contains "into -gap-accepted.jsonl with the reason" "record was replaced by a directory" "$(cat "$(side g10g "$F" -gap-accepted.jsonl)" 2>/dev/null)"
mend g10g "$F"
loop g10g "$F" "${LOOP_ARGS[@]}"
assert_eq "the loop then passes" "1" "$L_RC"
case_end

case_begin "t5-10-replayed-row-keeps-its-confirm-time-fields" "bin/lib/codex-review-loop/review-record.sh"
st seed g10c
loop g10c "$F" "${LOOP_ARGS[@]}"
assert_eq "precondition: r1 continues" "1" "$L_RC"
head_before="$(st head g10c)"
broken g10c "$F"
assert_eq "precondition: r2 append fails" "4" "$L_RC"
t_confirmed="$(now_iso)"
st reset g10c
audit_block g10c TR2
mend g10c "$F"
loop g10c "$F" "${LOOP_ARGS[@]}"
assert_eq "the replayed row is the second row" "2" "$(row g10c "$F" 2 round)"
r="$(row g10c "$F" 2 reentry_cause)"
assert_ne "its reentry cause is not the later reset" "reset" "$r"
assert_ne "nor the later audit block" "audit-block" "$r"
assert_eq "its reentry is the confirm-time reentry" "$(row g10c "$F" 1 reentry)" "$(row g10c "$F" 2 reentry)"
assert_eq "its state_sid is the confirming sid" "g10c" "$(row g10c "$F" 2 state_sid)"
assert_eq "its event_seq is the head at confirm time" "$head_before" "$(row g10c "$F" 2 event_seq)"
at="$(row g10c "$F" 2 at)"
if [ -n "$at" ] && [[ ! "$at" > "$t_confirmed" ]]; then pass "its at is the confirm time, not the replay time"
else fail "its at is the confirm time, not the replay time" "at=$at confirmed-before=$t_confirmed"; fi
case_end

case_begin "t5-11-leftover-inflight-halts-until-accept-gap" "bin/lib/codex-review-loop/review-record.sh"
RC="$(rec g11 "$F")"; UC="$(unrec g11 "$F")"
printf -v FX_MID 'rm -f %q %q; mkdir -p %q %q' "$RC" "$UC" "$RC" "$UC"
export FX_MID
loop g11 "$F" "${LOOP_ARGS[@]}"
unset FX_MID
assert_eq "both the record and the unrecorded file unwritable is exit 4" "4" "$L_RC"
rmdir "$RC" "$UC"
loop g11 "$F" "${LOOP_ARGS[@]}"
assert_eq "the leftover inflight halts preflight" "4" "$L_RC"
assert_contains "and names the accept-gap exit" "accept-gap" "$L_ERR"
rr accept-gap --session g11 --format "$F" --reason "control dir was unwritable"
assert_eq "accept-gap succeeds" "0" "$R_RC"
assert_eq "no inflight is left" "0" "$(inflights g11 "$F")"
assert_eq "the inflight is kept as gap-accepted" "present" "$(clf_file_state "$(side g11 "$F" -gap-accepted.jsonl)")"
loop g11 "$F" "${LOOP_ARGS[@]}"
assert_eq "the loop then passes" "1" "$L_RC"
case_end

finish
