#!/usr/bin/env bash
# Tests: bin/run-codex-review-loop, bin/lib/codex-review-loop/baseline-pass.sh, bin/lib/codex-review-loop/prestaged-path-pass.sh
# Tags: TL2, scope:issue-specific, issue-2929, codex-review-loop, review-baseline, cc-fallback, fallback-brief, pwsh-not-required
#
# #2929: a fallback round of a plan records the version its brief showed. An edit between the brief and the report
# is still to be reviewed, whether the round is the first full one or a delta.
# The real loop runs from a throwaway checkout; review-plan-codex is a stub.
# TL3 gap: a real fallback reviewer agent reading the brief.
set -uo pipefail

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
export TEST_FIXTURE_GROUP=feature-2929-loop-gaps
# shellcheck source=tests/lib/harness.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"
# shellcheck source=tests/bin/feature-2929-loop-gaps/_lib.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/bin/feature-2929-loop-gaps/_lib.sh"
# The fixture pinned both under $FX_TMP; re-export at top level so the isolation gate sees the pin.
export WORKFLOW_STATE_DIR="$WORKFLOW_STATE_DIR" WORKFLOW_PLANS_DIR="$WORKFLOW_PLANS_DIR"

draft_blob() { git -C "${REPO:?}" hash-object "$P/draft.md"; }
# edited_during_fallback <sid> — brief over the current draft, LATE edit, report; then one codex run.
edited_during_fallback() {
    local shown before
    shown="$(draft_blob)"
    before="$(calls "$1")"
    fb_brief "$1" detail-plan
    assert_eq "precondition: the brief exits 0" "0" "$L_RC"
    edit_input "$1" detail-plan LATE
    fb_report "$1" detail-plan NEEDS_REVISION "1. [HIGH] a gap" "C1: still open - a gap"
    assert_eq "precondition: the fallback round is NON_APPROVED" "1" "$L_RC"
    assert_eq "the recorded version is the one the brief showed" "$shown" "$(rec_blob "$1" detail-plan draft.md)"
    run_fmt "$1" detail-plan
    assert_eq "the next run starts the reviewer" "$((before + 1))" "$(calls "$1")"
    assert_contains "the next run sends the edit made during the fallback" "LATE" "$(sent_text "$1")"
}

case_begin "edit-after-the-first-brief-is-sent-next" "bin/lib/codex-review-loop/prestaged-path-pass.sh"
st seed f1
edit_input f1 detail-plan ONE
edited_during_fallback f1
case_end

case_begin "edit-after-a-delta-brief-is-sent-next" "bin/lib/codex-review-loop/prestaged-path-pass.sh"
st seed f2
edit_input f2 detail-plan ONE
run_fmt f2 detail-plan
assert_eq "precondition: round 1 is recorded" "$(draft_blob)" "$(rec_blob f2 detail-plan draft.md)"
edit_input f2 detail-plan TWO
edited_during_fallback f2
case_end

finish
