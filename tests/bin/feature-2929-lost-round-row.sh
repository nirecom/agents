#!/usr/bin/env bash
# Tests: bin/run-codex-review-loop, bin/lib/codex-review-loop/baseline-pass.sh, bin/lib/codex-review-loop/review-record.sh
# Tags: TL2, scope:issue-specific, issue-2929, codex-review-loop, review-baseline, review-rounds, cc-fallback, exit-11, pwsh-not-required
#
# #2929: a recorded version whose round row was lost is BASELINE_FAILED, never the previous row's verdict, also
# after a further edit. A codex round parks its row, and the next run replays it.
# The real loop runs from a throwaway checkout; review-plan-codex is a stub.
# TL3 gap: the failed append is a directory at the record path, not a full or failing disk.
set -uo pipefail

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
export TEST_FIXTURE_GROUP=feature-2929-loop-gaps
# shellcheck source=tests/lib/harness.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"
# shellcheck source=tests/bin/feature-2929-loop-gaps/_lib.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/bin/feature-2929-loop-gaps/_lib.sh"
# The fixture pinned both under $FX_TMP; re-export at top level so the isolation gate sees the pin.
export WORKFLOW_STATE_DIR="$WORKFLOW_STATE_DIR" WORKFLOW_PLANS_DIR="$WORKFLOW_PLANS_DIR"
append_fail_stub

# lost_row_fallback <sid> <fmt> — an approval, then a fallback round with a HIGH whose row cannot be appended.
lost_row_fallback() {
    st seed "$1"
    reply "$1" "$2" any APPROVED
    edit_input "$1" "$2" ONE
    run_fmt "$1" "$2"
    assert_eq "$2 precondition: round 1 approves" "0 1" "$L_RC $(rows "$1" "$2")"
    edit_input "$1" "$2" TWO
    fb_brief "$1" "$2"
    export FX_APPEND_FAIL=1
    fb_report "$1" "$2" NEEDS_REVISION "1. [HIGH] a new gap in the edit"
    unset FX_APPEND_FAIL
    assert_eq "$2 precondition: the row of the fallback round is lost (exit 4)" "4 1" "$L_RC $(rows "$1" "$2")"
    run_fmt "$1" "$2"
    assert_eq "$2: the rerun is BASELINE_FAILED, not the approval of round 1" "11" "$L_RC"
    edit_input "$1" "$2" THREE
    run_fmt "$1" "$2"
    assert_eq "$2: a further edit does not turn the lost round into a delta" "11 1" "$L_RC $(calls "$1")"
}

case_begin "lost-row-of-a-fallback-round-is-baseline-failed" "bin/lib/codex-review-loop/baseline-pass.sh"
lost_row_fallback h1 detail-plan
lost_row_fallback h2 test-review
case_end

case_begin "lost-row-of-a-codex-round-is-replayed" "bin/lib/codex-review-loop/review-record.sh"
st seed h3
reply h3 detail-plan any APPROVED
edit_input h3 detail-plan ONE
run_fmt h3 detail-plan
reply h3 detail-plan any NEEDS_REVISION "1. [HIGH] a new gap in the edit"
edit_input h3 detail-plan TWO
export FX_APPEND_FAIL=1
run_fmt h3 detail-plan
unset FX_APPEND_FAIL
assert_eq "precondition: the row is parked, not appended" "4 1 1" "$L_RC $(rows h3 detail-plan) $(grep -c . "$(side h3 detail-plan -unrecorded.jsonl)" 2>/dev/null)"
run_fmt h3 detail-plan
assert_eq "the rerun replays the row and returns its verdict, not the earlier approval" "2 2 2" "$L_RC $(rows h3 detail-plan) $(calls h3)"
case_end

finish
