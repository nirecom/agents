#!/usr/bin/env bash
# Tests: bin/run-codex-review-loop, bin/lib/codex-review-loop/review-record.sh, bin/lib/codex-review-loop/round-counter.sh, bin/lib/codex-review-loop/prestaged-pass.sh, skills/review-tests/scripts/run-codex-review-loop.sh
# Tags: feature-2938, feature-2478, feature-3143, review-record, codex-review-loop, cc-fallback, prestaged, preflight, scope:issue-specific, TL2, round-rollback
#
# #2938 T5: one record row per committed round; rows outlive counter, guard and reset; a
# non-committing exit leaves no row/inflight; an unwritable record halts preflight (exit 4).
# #2478: exit 3 stages nothing; the CC fallback is a prestaged round counted as the next round.
# #3143: schema v2 rows keyed (reentry, round), round derived from the record. Merged from
# feature-2938-review-record-fallback.sh. TL3 gap: no real codex CLI (stub reviewer).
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
assert_eq "the row is schema v2" "2" "$(row "$sid" "$F" -1 schema_version)"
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

# --- Exit 3 stages nothing; the fallback is a prestaged round counted as the next round. ---
case_begin "exit3-stages-nothing-and-the-fallback-round-is-the-next-round" "bin/lib/codex-review-loop/review-record.sh"
sid="f2"; F=outline-plan
st seed "$sid"
export FX_RV=1
loop "$sid" "$F" "${LOOP_ARGS[@]}"
unset FX_RV
assert_eq "exit 3 (precondition)" "3" "$L_RC"
assert_eq "exit 3 writes no row" "0" "$(rows "$sid" "$F")"
assert_eq "exit 3 stages no pending" "missing" "$(clf_file_state "$(pend "$sid" "$F")")"
report "$FX_TMP/f2-r1.md" "$(verdict_of "$F")" "C1. [HIGH] an unchecked input reaches the shell"
fb "$sid" "$F" "$FX_TMP/f2-r1.md" "${LOOP_ARGS[@]}"
assert_eq "the fallback round continues (exit 1)" "1" "$L_RC"
assert_eq "it writes one cc-fallback row with the loop's exit at round 1" "1|cc-fallback|1|1" \
    "$(rows "$sid" "$F")|$(row "$sid" "$F" 1 source)|$(row "$sid" "$F" 1 exit)|$(row "$sid" "$F" 1 round)"
loop "$sid" "$F" "${LOOP_ARGS[@]}"
assert_eq "the codex retry is round 2 of the same reentry, as a second row" "2|0|2" \
    "$(rows "$sid" "$F")|$(row "$sid" "$F" -1 reentry)|$(row "$sid" "$F" -1 round)"
case_end

# A SKIPPED or FAILED status header is exit 3 of the loop and leaves nothing staged behind.
case_begin "skipped-and-failed-headers-stage-nothing" "bin/run-codex-review-loop"
for hdr in "SKIPPED — codex CLI not installed" "FAILED — codex timed out"; do
    kind="${hdr%% *}"
    sid="fh-$(printf '%s' "$kind" | tr 'A-Z' 'a-z')"; F=detail-plan
    seed_sid "$sid"
    st seed "$sid"
    export FX_HEADER="$hdr"
    wrap make-detail-plan "$sid"
    unset FX_HEADER
    assert_eq "$kind header: the wrapper exits 3" "3" "$W_RC"
    assert_contains "$kind header: the reviewer's explanation reaches the author" "## Codex Review: $kind" "$W_OUT"
    assert_eq "$kind header: no row" "0" "$(rows "$sid" "$F")"
    assert_eq "$kind header: no fallback pending is staged" "missing" "$(clf_file_state "$(pend "$sid" "$F")")"
done
case_end

case_begin "review-tests-skip-outside-a-repository-stages-nothing" "skills/review-tests/scripts/run-codex-review-loop.sh"
OUT="$FX_TMP/outside"
mkdir -p "$OUT"
seed_sid f3a
for i in 1 2; do
    wrap review-tests f3a "$OUT"
    assert_eq "outside a repository the wrapper skips (exit 3) #$i" "3" "$W_RC"
    assert_eq "the skip stages no pending #$i" "missing" "$(clf_file_state "$(pend f3a test-review)")"
    assert_eq "and writes no row #$i" "0" "$(rows f3a test-review)"
done
case_end

# --- Prestaged (security-scanner) passes of security-code. ---
SC=security-code
PREP="$FX_TMP/scanner.txt"
delta "$PREP" HIGH "[HIGH] C1 | reviewed.txt#5 | correctness | unchecked input reaches the shell"

case_begin "t5-5-security-code-prestaged-advance-writes-its-row" "bin/lib/codex-review-loop/prestaged-pass.sh"
sid="f5"; F=$SC
export FX_RV=1
loop "$sid" "$F" --cap 2
unset FX_RV
assert_eq "precondition: exit 3" "3" "$L_RC"
assert_eq "security-code exit 3 writes no row and stages no pending" "0|missing" \
    "$(rows "$sid" "$F")|$(clf_file_state "$(pend "$sid" "$F")")"
prestaged "$sid" "$PREP" --cap 2
assert_eq "precondition: the prestaged ADVANCE continues (exit 1)" "1" "$L_RC"
assert_eq "the ADVANCE writes one cc-fallback row with the wrapper's exit at round 1" "1|cc-fallback|1|1" \
    "$(rows "$sid" "$F")|$(row "$sid" "$F" 1 source)|$(row "$sid" "$F" 1 exit)|$(row "$sid" "$F" 1 round)"
assert_eq "no pending" "missing" "$(clf_file_state "$(pend "$sid" "$F")")"
case_end

# A prestaged ADVANCE that halts (exit 4) before its reduce commits must not consume its round.
case_begin "b1-prestaged-advance-missing-verdict-engine-rolls-back" "bin/lib/codex-review-loop/prestaged-pass.sh"
sid="fb1"; F=$SC
loop "$sid" "$F" --cap 2
assert_eq "precondition: the codex round 1 continues (exit 1)" "1" "$L_RC"
bin_aside review-loop-verdict
prestaged "$sid" "$PREP" --cap 2
bin_back review-loop-verdict
assert_eq "a missing review-loop-verdict is exit 4" "4" "$L_RC"
assert_contains "it names the missing engine" "review-loop-verdict not found or not executable" "$L_ERR"
assert_eq "no row is added" "1" "$(rows "$sid" "$F")"
assert_eq "the record still derives round 2 next" "2" "$(next_round "$sid" "$F")"
assert_eq "no inflight is left" "0" "$(inflights "$sid" "$F")"
case_end

case_begin "b2-prestaged-advance-inconsistent-ledger-rolls-back" "bin/lib/codex-review-loop/prestaged-pass.sh"
sid="fb2"; F=$SC
ledger_rows_lost_on_reduce on
prestaged "$sid" "$PREP" --cap 2
ledger_rows_lost_on_reduce off
assert_eq "a tally with concerns over a concern-less ledger is exit 4" "4" "$L_RC"
assert_contains "it refuses to judge from an inconsistent ledger" "refusing to judge from an inconsistent ledger" "$L_ERR"
assert_eq "the round is not consumed (round 1 is derived again)" "1" "$(next_round "$sid" "$F")"
assert_eq "nor terminated (no last-round)" "absent" "$(clf_read "$(clf_last_round_path "$P" "$sid" "$F")")"
assert_eq "no row is written" "0" "$(rows "$sid" "$F")"
assert_eq "no inflight is left" "0" "$(inflights "$sid" "$F")"
case_end

# B2's counterpart: a clean report leaves the ledger header-only legitimately, so the round is judged.
case_begin "c1-prestaged-advance-empty-report-header-only-ledger-passes" "bin/lib/codex-review-loop/prestaged-pass.sh"
sid="fc1"; F=$SC
CLEAN="$FX_TMP/clean-scanner.txt"
delta "$CLEAN" HIGH
rm -f "$FX_TMP/reduced-ledger.txt"
ledger_on_reduce snapshot
prestaged "$sid" "$CLEAN" --cap 2
ledger_on_reduce off
assert_eq "precondition: the reduce left a ledger" "present" "$(clf_file_state "$FX_TMP/reduced-ledger.txt")"
assert_eq "precondition: the reduced ledger holds no concern rows" "0" "$(grep -cE '^C[0-9]+\|' "$FX_TMP/reduced-ledger.txt" 2>/dev/null || true)"
assert_eq "a clean prestaged ADVANCE passes (exit 0)" "0" "$L_RC"
assert_not_contains "it does not refuse to judge" "refusing to judge" "$L_ERR"
assert_eq "it writes exactly one row, for round 1" "1|1" "$(rows "$sid" "$F")|$(row "$sid" "$F" 1 round)"
assert_eq "no inflight is left" "0" "$(inflights "$sid" "$F")"
case_end

# #3143 S10: a round whose verdict was not recorded does not advance the round; the next run relaunches it.
launched() { grep -cx -- "$1 $2" "$FX_ROUND_LOG" 2>/dev/null || true; }
case_begin "s10-a-unrecorded-round-relaunches-the-same-round" "bin/run-codex-review-loop"
sid="s10a"; F=detail-plan
export FX_ROUND_LOG="$FX_TMP/$sid-rounds.log"
loop "$sid" "$F" "${LOOP_ARGS[@]}"
assert_eq "precondition: round 1 is recorded (exit 1)" "1|1" "$L_RC|$(rows "$sid" "$F")"
export FX_RV=1
loop "$sid" "$F" "${LOOP_ARGS[@]}"
unset FX_RV
assert_eq "an interrupted reviewer at round 2 is exit 3, no row, no inflight" "3|1|0" \
    "$L_RC|$(rows "$sid" "$F")|$(inflights "$sid" "$F")"
loop "$sid" "$F" "${LOOP_ARGS[@]}"
assert_eq "the next run relaunches round 2 (twice in all), never round 3" "2|0" "$(launched "$F" 2)|$(launched "$F" 3)"
assert_eq "and records it as round 2" "2|2" "$(rows "$sid" "$F")|$(row "$sid" "$F" -1 round)"
unset FX_ROUND_LOG
case_end

case_begin "s10-b-leftover-inflight-resumes-the-same-round-after-accept-gap" "bin/lib/codex-review-loop/review-record.sh"
sid="s10b"; F=detail-plan
export FX_ROUND_LOG="$FX_TMP/$sid-rounds.log"
loop "$sid" "$F" "${LOOP_ARGS[@]}"
assert_eq "precondition: round 1 is recorded (exit 1)" "1|1" "$L_RC|$(rows "$sid" "$F")"
# A run that dies inside the reviewer leaves its inflight behind: keep a copy of the live
# inflight mid-review, and put it back after the trap of the (failing) run removed it.
mkdir -p "$FX_TMP/$sid-kept"
printf -v FX_MID 'cp %q/%s-review-rounds-inflight-*.json %q/' "$(ctl "$sid")" "$F" "$FX_TMP/$sid-kept"
export FX_MID FX_RV=1
loop "$sid" "$F" "${LOOP_ARGS[@]}"
unset FX_MID FX_RV
cp "$FX_TMP/$sid-kept/"*.json "$(ctl "$sid")/"
assert_eq "precondition: one inflight is left over" "1" "$(inflights "$sid" "$F")"
loop "$sid" "$F" "${LOOP_ARGS[@]}"
assert_eq "the leftover inflight halts preflight (exit 4)" "4" "$L_RC"
assert_contains "and names the accept-gap exit" "accept-gap" "$L_ERR"
assert_eq "the halted run launches no reviewer" "1" "$(launched "$F" 2)"
rr accept-gap --session "$sid" --format "$F" --reason "the run died inside the reviewer"
assert_eq "accept-gap accepts the one inflight" "0|accepted=1" "$R_RC|$(last_line "$R_OUT")"
loop "$sid" "$F" "${LOOP_ARGS[@]}"
assert_eq "after accept-gap the reviewer resumes at round 2, never round 3" "2|0" "$(launched "$F" 2)|$(launched "$F" 3)"
assert_eq "and the resumed round is recorded as round 2" "2|2" "$(rows "$sid" "$F")|$(row "$sid" "$F" -1 round)"
unset FX_ROUND_LOG
case_end

# #3267 S14: an approved round whose ledger cannot be closed must not report APPROVED —
# close_ledger_on_approve fails closed with exit 4. ledger_cli is stubbed to the given rc.
# ccl <ledger-cli-rc> <ledger-path> — sets CCL_RC and CCL_OUT (stdout+stderr).
ccl() {
    CCL_OUT="$(LEDGER="$2" STUB_RC="$1" bash -c '
        die() { echo "run-codex-review-loop: script error: $1" >&2; exit 4; }
        . "$0"
        ledger_cli() { return "$STUB_RC"; }
        close_ledger_on_approve
        echo "after-close"
    ' "$SCRIPT_CHECKOUT_ROOT/bin/lib/codex-review-loop/round-counter.sh" 2>&1)"
    CCL_RC=$?
}
case_begin "s14-failed-close-on-approve-exits-4" "bin/lib/codex-review-loop/round-counter.sh"
CCL_LEDGER="$FX_TMP/s14-concern-ledger.txt"
printf 'header\n' > "$CCL_LEDGER"
ccl 1 "$CCL_LEDGER"
assert_eq "a failed close-on-approve is exit 4" "4" "$CCL_RC"
assert_not_contains "nothing after the failed close runs (no APPROVED path)" "after-close" "$CCL_OUT"
assert_contains "it names the ledger it could not close" "$CCL_LEDGER" "$CCL_OUT"
ccl 0 "$CCL_LEDGER"
assert_eq "a successful close continues (exit 0)" "0|after-close" "$CCL_RC|$(printf '%s' "$CCL_OUT" | tr -d '\r')"
ccl 1 "$FX_TMP/s14-no-such-ledger.txt"
assert_eq "no ledger file: nothing to close, continues" "0|after-close" "$CCL_RC|$(printf '%s' "$CCL_OUT" | tr -d '\r')"
case_end

finish
