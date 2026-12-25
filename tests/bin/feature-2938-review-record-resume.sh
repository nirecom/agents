#!/usr/bin/env bash
# Tests: bin/run-codex-review-loop, bin/lib/codex-review-loop/review-record.sh, bin/lib/codex-review-loop/round-counter.sh
# Tags: feature-2938, feature-3143, feature-3267, review-record, codex-review-loop, accept-gap, scope:issue-specific, TL2, round-rollback
#
# #3143 S10: a round whose verdict was not recorded does not advance the round; a leftover inflight
# halts preflight until accept-gap, then the same round resumes. #3267 S14: an approved round whose
# ledger cannot be closed fails closed with exit 4. Split from feature-2938-review-record.sh for the
# test-time budget, with -rows.sh and -prestaged.sh.
# TL3 gap: no real codex CLI (stub reviewer); the S14 ledger CLI is stubbed to a fixed rc.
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
