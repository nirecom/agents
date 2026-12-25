#!/usr/bin/env bash
# Tests: bin/run-codex-review-loop, bin/lib/codex-review-loop/review-record.sh
# Tags: feature-2938, feature-2478, feature-3143, review-record, codex-review-loop, preflight, scope:issue-specific, TL2, round-rollback
#
# #2938 T5: one record row per committed round; rows outlive counter, guard and reset; a
# non-committing exit leaves no row/inflight; an unwritable record halts preflight (exit 4).
# #2478: exit 3 stages nothing, so the next round runs the reviewer straight away.
# #3143: rows keyed (reentry, round), round derived from the record (schema v3 since #2929). Split from
# feature-2938-review-record.sh for the test-time budget, with -prestaged.sh and -resume.sh.
# TL3 gap: no real codex CLI (stub reviewer).
set -uo pipefail

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# shellcheck source=tests/lib/harness.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"
# shellcheck source=tests/bin/feature-2937-review-loop/fixture.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/bin/feature-2937-review-loop/fixture.sh"
# Re-state the fixture's pins at this file's top level (the isolation checker reads each file on its own).
export WORKFLOW_STATE_DIR="$WORKFLOW_STATE_DIR" WORKFLOW_PLANS_DIR="$WORKFLOW_PLANS_DIR"
# shellcheck source=tests/bin/feature-2478-fallback/helpers.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/bin/feature-2478-fallback/helpers.sh"

LOOP_ARGS=(--cap 3)
pend() { side "$1" "$2" -fallback-pending.json; }
# next_round <sid> <fmt> — the round the record derives next (review-rounds next-round, #3143).
next_round() {
    rr next-round --session "$1" --format "$2" --state-sid "$1"
    printf '%s\n' "$R_OUT" | tr -d '\r' | sed -n 's/^round=//p'
}
# reentry <sid> <step> <cause> <trigger> — one step_reentry through the reentry module (#3143).
reentry() {
    node -e '
        const [m, sid, step, cause, tr] = process.argv.slice(1);
        require(m).recordStepReentry(sid, step, { cause, triggerId: tr, origin: "fixture" });
    ' "$(np "$ROOT/hooks/workflow-state/reentry")" "$@"
}

case_begin "t5-1-rows-outlive-counter-guard-and-reset" "bin/run-codex-review-loop"
sid="r1"; F=detail-plan
st seed "$sid"
loop "$sid" "$F" "${LOOP_ARGS[@]}"
loop "$sid" "$F" "${LOOP_ARGS[@]}"
assert_eq "two committed rounds are two rows" "2" "$(rows "$sid" "$F")"
assert_eq "the second row is (reentry 0, round 2) with an empty cause" "0|2|" \
    "$(row "$sid" "$F" -1 reentry)|$(row "$sid" "$F" -1 round)|$(row "$sid" "$F" -1 reentry_cause)"
rm -f "$(clf_round_path "$P" "$sid" "$F")"
printf '6\nfp\n' > "$(ctl "$sid")/$F-terminal.txt"
rm -f "$(ctl "$sid")/$F-terminal.txt"
st reset "$sid"
reentry "$sid" detail reset t5-1-reset
assert_eq "the counter, the guard and a reset do not remove rows" "2" "$(rows "$sid" "$F")"
loop "$sid" "$F" "${LOOP_ARGS[@]}"
assert_eq "the next round adds one row" "3" "$(rows "$sid" "$F")"
assert_eq "it is round 1 of reentry 1, caused by the reset" "1|1|reset" \
    "$(row "$sid" "$F" -1 reentry)|$(row "$sid" "$F" -1 round)|$(row "$sid" "$F" -1 reentry_cause)"
assert_eq "the retired columns are gone" "|||" \
    "$(row "$sid" "$F" -1 loop_cycle)|$(row "$sid" "$F" -1 row_no)|$(row "$sid" "$F" -1 counter_round)|$(row "$sid" "$F" -1 route)"
assert_eq "the row is schema v3 (#2929 Step 7)" "3" "$(row "$sid" "$F" -1 schema_version)"
case_end

case_begin "t5-6-non-committing-exits-leave-no-row-and-no-inflight" "bin/lib/codex-review-loop/review-record.sh"
sid="r6"; F=detail-plan
loop "$sid" "$F" "${LOOP_ARGS[@]}" --round 5
assert_eq "precondition: a --round off the derived round is exit 4" "4" "$L_RC"
assert_eq "exit 4 writes no row" "0" "$(rows "$sid" "$F")"
assert_eq "exit 4 leaves no inflight" "0" "$(inflights "$sid" "$F")"
export FX_HEADER="FAILED — round cap reached"
loop "$sid" "$F" "${LOOP_ARGS[@]}"
unset FX_HEADER
assert_eq "precondition: the reviewer's cap header is exit 2" "2" "$L_RC"
assert_eq "a cap exit 2 before review writes no row" "0" "$(rows "$sid" "$F")"
assert_eq "and leaves no inflight" "0" "$(inflights "$sid" "$F")"
sid="r6f"
loop "$sid" "$F" --cap 2
mkdir -p "$(clf_artifact_path "$P" "$sid" "$F")" "$P/$sid-$F-finalize-diagnostic.txt"
loop "$sid" "$F" --cap 2
assert_eq "precondition: finalize failure is exit 7" "7" "$L_RC"
assert_eq "exit 7 adds exactly one row" "2" "$(rows "$sid" "$F")"
assert_eq "the row carries exit 7" "7" "$(row "$sid" "$F" -1 exit)"
assert_eq "and the verdict FINALIZE_FAILED" "FINALIZE_FAILED" "$(row "$sid" "$F" -1 verdict)"
assert_eq "no inflight survives a committed exit" "0" "$(inflights "$sid" "$F")"
case_end

# #2478: exit 3 leaves nothing to consume, so the next round runs the reviewer straight away.
case_begin "t5-4-exit3-leaves-nothing-that-halts-the-next-round" "bin/lib/codex-review-loop/review-record.sh"
sid="r4"; F=detail-plan
export FX_RV=1
loop "$sid" "$F" "${LOOP_ARGS[@]}"
unset FX_RV
assert_eq "precondition: a failing reviewer is exit 3" "3" "$L_RC"
assert_eq "exit 3 stages no fallback pending" "missing" "$(clf_file_state "$(pend "$sid" "$F")")"
export FX_ROUND_LOG="$FX_TMP/r4-rounds.log"
: > "$FX_ROUND_LOG"
loop "$sid" "$F" "${LOOP_ARGS[@]}"
unset FX_ROUND_LOG
assert_eq "the next run is not halted (exit 1)" "1" "$L_RC"
assert_eq "the reviewer runs at round 1" "$F 1" "$(tr -d '\r' < "$FX_TMP/r4-rounds.log")"
assert_not_contains "no retired fallback route is named" "record-fallback" "$L_ERR"
assert_eq "and writes its row" "1" "$(rows "$sid" "$F")"
case_end

case_begin "t5-9-unwritable-record-halts-in-preflight" "bin/lib/codex-review-loop/review-record.sh"
sid="r9"; F=detail-plan
mkdir -p "$(rec "$sid" "$F")"
export FX_ROUND_LOG="$FX_TMP/r9-rounds.log"
: > "$FX_ROUND_LOG"
loop "$sid" "$F" "${LOOP_ARGS[@]}"
assert_eq "an unwritable record is exit 4" "4" "$L_RC"
assert_eq "the reviewer does not run" "" "$(cat "$FX_ROUND_LOG")"
assert_not_contains "and no sentinel is printed" "REVIEW_LOOP_VERDICT:" "$L_OUT"
unset FX_ROUND_LOG
case_end

# An exit 4 before the reduce commits writes no row, so the round is not consumed (D2/D2a).
case_begin "a1-missing-verdict-engine-rolls-back-the-round" "bin/run-codex-review-loop"
sid="ra1"; F=detail-plan
loop "$sid" "$F" "${LOOP_ARGS[@]}"
assert_eq "precondition: round 1 continues (exit 1)" "1" "$L_RC"
bin_aside review-loop-verdict
loop "$sid" "$F" "${LOOP_ARGS[@]}"
bin_back review-loop-verdict
assert_eq "a missing review-loop-verdict is exit 4" "4" "$L_RC"
assert_contains "it names the missing engine" "review-loop-verdict not found or not executable" "$L_ERR"
assert_eq "no row is added" "1" "$(rows "$sid" "$F")"
assert_eq "the record still derives round 2 next" "2" "$(next_round "$sid" "$F")"
assert_eq "no inflight is left" "0" "$(inflights "$sid" "$F")"
case_end

case_begin "a2-header-only-ledger-after-reduce-rolls-back-the-round" "bin/run-codex-review-loop"
sid="ra2"; F=detail-plan
ledger_rows_lost_on_reduce on
loop "$sid" "$F" "${LOOP_ARGS[@]}"
ledger_rows_lost_on_reduce off
assert_eq "a header-only ledger after reduce is exit 4" "4" "$L_RC"
assert_contains "it refuses to judge from a header-only ledger" "refusing to judge from a header-only ledger" "$L_ERR"
assert_eq "the round is not consumed (round 1 is derived again)" "1" "$(next_round "$sid" "$F")"
assert_eq "nor terminated (no last-round)" "absent" "$(clf_read "$(clf_last_round_path "$P" "$sid" "$F")")"
assert_eq "no row is written" "0" "$(rows "$sid" "$F")"
assert_eq "no inflight is left" "0" "$(inflights "$sid" "$F")"
case_end

finish
