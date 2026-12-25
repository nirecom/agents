#!/usr/bin/env bash
# Tests: bin/run-codex-review-loop, bin/lib/codex-review-loop/baseline-pass.sh
# Tags: TL2, scope:issue-specific, issue-2929, codex-review-loop, extra-delta, dropped-pending, reentry-exit, commit-gate, pwsh-not-required
#
# #2929: an edit after the spent extra delta is exit 2 with the unreviewed change left as a pending Dropped record,
# so the accept exit the loop names applies: the commit gate blocks until the user accepts. Taking the edit back
# ends at the previous verdict. The loop writes the record; the real exit judge, workflow-mark hook and gate read it.
# TL3 gap: the permission dialog on the accept sentinel and a real claude session; review-plan-codex is a stub.
set -uo pipefail

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
export TEST_FIXTURE_GROUP=feature-2929-loop-gaps
# shellcheck source=tests/lib/harness.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"
# shellcheck source=tests/bin/feature-2929-loop-gaps/_lib.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/bin/feature-2929-loop-gaps/_lib.sh"
# The fixture pinned both under $FX_TMP; re-export at top level so the isolation gate sees the pin.
export WORKFLOW_STATE_DIR="$WORKFLOW_STATE_DIR" WORKFLOW_PLANS_DIR="$WORKFLOW_PLANS_DIR"

# completed <sid> <fmt> — what completing the step after an approval records beside its status.
completed() { if [ "$2" = test-review ]; then gate_cli manifest "$1" review_tests; fi; }
# spent_extra_delta <sid> <fmt> <step> <entry> — the whole life of an edit after the spent extra delta.
spent_extra_delta() {
    local sid="$1" fmt="$2" step="$3" entry="$4"
    seed_sid "$sid"
    gate_cli seed "$sid" "$step"
    reply "$sid" "$fmt" any APPROVED
    edit_input "$sid" "$fmt" ONE
    run_fmt "$sid" "$fmt"
    completed "$sid" "$fmt"
    edit_input "$sid" "$fmt" TWO
    run_fmt "$sid" "$fmt"
    completed "$sid" "$fmt"
    assert_eq "$fmt precondition: the extra delta ran and approved" "0 extra-delta" "$L_RC $(row "$sid" "$fmt" -1 scope)"
    assert_eq "$fmt precondition: the gate has nothing against $step" "open" "$(gate_cli gate "$sid" "$step")"

    edit_input "$sid" "$fmt" THREE
    run_fmt "$sid" "$fmt"
    assert_eq "$fmt: an edit after the spent extra delta is exit 2 with no reviewer" "2 2" "$L_RC $(calls "$sid")"
    assert_eq "$fmt: the unreviewed change is a pending Dropped record" "state=pending path=$entry" "$(dropped_state "$sid" "$fmt")"
    assert_eq "$fmt: the accept exit the loop names applies" "true dropped-pending" "$(gate_cli exit "$sid" "$step")"
    assert_eq "$fmt: the commit gate blocks before the approval" "blocked" "$(gate_cli gate "$sid" "$step")"

    edit_input "$sid" "$fmt" TWO
    # test-review stops at the assembler's SCOPE=unchanged, before the loop.
    if [ "$fmt" = test-review ]; then
        assert_contains "$fmt: taking the edit back leaves nothing to review" "SCOPE=unchanged" "$A_OUT"
    else
        run_fmt "$sid" "$fmt"
        assert_eq "$fmt: taking the edit back returns the previous approval" "0" "$L_RC"
        assert_contains "$fmt: it is UNCHANGED" "## Codex Review: UNCHANGED" "$L_OUT"
    fi
    assert_eq "$fmt: taking the edit back starts no reviewer" "2" "$(calls "$sid")"
    assert_eq "$fmt: it leaves no Dropped record" "state=none" "$(dropped_state "$sid" "$fmt")"
    assert_eq "$fmt: the gate opens again" "open" "$(gate_cli gate "$sid" "$step")"

    edit_input "$sid" "$fmt" THREE
    run_fmt "$sid" "$fmt"
    assert_eq "$fmt: the accept sentinel is applied" "applied" "$(gate_cli accept "$sid" "$step")"
    assert_contains "$fmt: the Dropped record is accepted" "state=accepted" "$(dropped_state "$sid" "$fmt")"
    assert_eq "$fmt: the commit gate passes after the approval" "open" "$(gate_cli gate "$sid" "$step")"
}

case_begin "spent-extra-delta-opens-the-accept-exit-detail-plan" "bin/lib/codex-review-loop/baseline-pass.sh"
spent_extra_delta spd detail-plan detail draft.md
case_end

case_begin "spent-extra-delta-opens-the-accept-exit-test-review" "bin/lib/codex-review-loop/baseline-pass.sh"
spent_extra_delta spt test-review review_tests tests/u.sh
case_end

finish
