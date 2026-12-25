#!/usr/bin/env bash
# Tests: bin/run-codex-review-loop, bin/lib/codex-review-loop/review-record.sh, bin/lib/codex-review-loop/prestaged-pass.sh, skills/review-tests/scripts/run-codex-review-loop.sh
# Tags: feature-2938, feature-2478, review-record, codex-review-loop, cc-fallback, prestaged, scope:issue-specific, TL2, round-rollback
#
# #2478: exit 3 stages nothing; the CC fallback is a prestaged round counted as the next round.
# #2938 T5-5: the security-code prestaged (security-scanner) ADVANCE writes its row; an ADVANCE that
# halts (exit 4) before its reduce commits does not consume its round. Split from
# feature-2938-review-record.sh for the test-time budget, with -rows.sh and -resume.sh.
# TL3 gap: no real codex CLI (stub reviewer) and no real security-scanner (a hand-written delta).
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
scanner_brief "$sid"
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
author_edit reviewed.txt
scanner_brief "$sid"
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
scanner_brief "$sid"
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
scanner_brief "$sid"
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

finish
