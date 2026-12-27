#!/usr/bin/env bash
# Tests: bin/run-codex-review-loop, bin/lib/codex-review-loop/baseline-pass.sh
# Tags: TL2, scope:issue-specific, issue-2929, codex-review-loop, review-baseline, test-review, dropped-pending, unreviewed, pwsh-not-required
#
# #2929: in a delta round of test-review a sent path the reviewer declares UNREVIEWED is Dropped, keeps its last
# reviewed version, and is sent again as the diff from that version. A declaration of any other path is a warning.
# The real loop, assembler and review-baseline run from a throwaway checkout; review-plan-codex is a stub.
# TL3 gap: no real reviewer decides which file it could not read.
set -uo pipefail

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
export TEST_FIXTURE_GROUP=feature-2929-loop-gaps
# shellcheck source=tests/lib/harness.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"
# shellcheck source=tests/bin/feature-2929-loop-gaps/_lib.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/bin/feature-2929-loop-gaps/_lib.sh"
# The fixture pinned both under $FX_TMP; re-export at top level so the isolation gate sees the pin.
export WORKFLOW_STATE_DIR="$WORKFLOW_STATE_DIR" WORKFLOW_PLANS_DIR="$WORKFLOW_PLANS_DIR"

T=test-review
# two_tests <text> — tests/long.sh (60 lines, line 55 is <text>) and tests/other.sh, both staged and assembled.
two_tests() {
    local i
    for i in $(seq 1 60); do
        if [ "$i" = 55 ]; then printf 'echo %s\n' "$2"; else printf 'echo keep-%02d\n' "$i"; fi
    done > "$REPO/tests/long.sh"
    printf 'echo other-%s\n' "$2" > "$REPO/tests/other.sh"
    printf 'echo untouched-body\n' > "$REPO/tests/same.sh"
    git -C "${REPO:?}" add tests/long.sh tests/other.sh tests/same.sh
    trin "$1"
}
index_blob() { git -C "${REPO:?}" rev-parse ":$1"; }
# reviewed_then_edited <sid> — round 1 reviews both tests, then both are edited to TWO. Sets V1_* and V2_*.
reviewed_then_edited() {
    st seed "$1"
    reply "$1" "$T" any NEEDS_REVISION "1. [HIGH] old gap"
    two_tests "$1" ONE
    run_fmt "$1" "$T"
    V1_LONG="$(index_blob tests/long.sh)"
    V1_OTHER="$(index_blob tests/other.sh)"
    assert_eq "precondition: round 1 records tests/long.sh" "1 $V1_LONG" "$L_RC $(rec_blob "$1" "$T" tests/long.sh)"
    two_tests "$1" TWO
    V2_LONG="$(index_blob tests/long.sh)"; V2_OTHER="$(index_blob tests/other.sh)"
    assert_eq "precondition: the input is a delta that lists both edited tests to read" "must_read=tests/long.sh must_read=tests/other.sh" "$(must_read "$1")"
}
must_read() { bl must-read-show "$1" "$T" | tr '\n' ' ' | sed 's/ $//'; }

case_begin "declared-unreviewed-path-of-a-delta-is-sent-again" "bin/lib/codex-review-loop/baseline-pass.sh"
reviewed_then_edited ja
reply ja "$T" any APPROVED "UNREVIEWED: tests/long.sh"
run_fmt ja "$T"
assert_eq "precondition: the delta round is APPROVED" "0 delta" "$L_RC $(row ja "$T" -1 scope)"
SENT="$(sent_text ja)"
assert_eq "the reviewer gets the diff of each edited test, from its reviewed version" "tests/long.sh $V1_LONG $V2_LONG"$'\n'"tests/other.sh $V1_OTHER $V2_OTHER" "$(sent_targets ja)"
assert_not_contains "the input text carries no part of a diff" "echo TWO" "$SENT"
assert_not_contains "nor the rest of the edited test" "keep-05" "$SENT"
assert_not_contains "nor the body of an unchanged test" "untouched-body" "$SENT"
assert_eq "the declared path is a pending Dropped record" "state=pending path=tests/long.sh" "$(dropped_state ja "$T")"
assert_eq "its last reviewed version neither moves nor disappears" "$V1_LONG" "$(rec_blob ja "$T" tests/long.sh)"
assert_eq "the path not declared is recorded at the sent version" "$(index_blob tests/other.sh)" "$(rec_blob ja "$T" tests/other.sh)"
reply ja "$T" any APPROVED
trin ja
assert_eq "the unedited rerun lists the declared path alone" "must_read=tests/long.sh" "$(must_read ja)"
run_fmt ja "$T"
assert_eq "the unedited rerun starts the reviewer" "3" "$(calls ja)"
assert_eq "it sends the declared path again, as a diff from the reviewed version" "tests/long.sh $V1_LONG $V2_LONG" "$(sent_targets ja)"
assert_eq "the path then leaves the Dropped record" "state=none" "$(dropped_state ja "$T")"
case_end

case_begin "declaration-of-a-path-not-sent-is-only-a-warning" "bin/lib/codex-review-loop/baseline-pass.sh"
reviewed_then_edited jb
reply jb "$T" any APPROVED "UNREVIEWED: ./tests/long.sh" "UNREVIEWED: tests/long.sh (too long)" "UNREVIEWED: tests/t.sh" "UNREVIEWED: tests/none.sh"
run_fmt jb "$T"
assert_eq "precondition: the delta round is APPROVED" "0 delta" "$L_RC $(row jb "$T" -1 scope)"
assert_contains "the declaration is named on stderr" "tests/none.sh" "$L_ERR"
assert_eq "nothing is Dropped" "state=none" "$(dropped_state jb "$T")"
assert_eq "the sent version is recorded" "$(index_blob tests/long.sh)" "$(rec_blob jb "$T" tests/long.sh)"
case_end

finish
