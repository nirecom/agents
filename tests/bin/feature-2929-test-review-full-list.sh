#!/usr/bin/env bash
# Tests: bin/run-codex-review-loop, bin/lib/codex-review-loop/baseline-pass.sh, bin/lib/codex-review-loop/prestaged-path-pass.sh
# Tags: TL2, scope:issue-specific, issue-2929, review-baseline, codex-review-loop, test-review, mcp-fs, full-review
#
# #2929 Step 19-7, #3337: a test review sends the list of the tests, and only a test whose diff the reviewer
# really read counts as reviewed. The real assemble, loop, review-plan-codex and MCP file server run from a throwaway
# checkout; the fake codex starts the server of its own command line and reads the files a case names.
# TL3 gap: no real codex decides what to read, and no real reviewer agent writes the UNREVIEWED: lines.
set -uo pipefail

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# shellcheck source=tests/lib/harness.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"
# shellcheck source=tests/bin/feature-2937-review-loop/fixture.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/bin/feature-2937-review-loop/fixture.sh"
# The fixture pinned both under $FX_TMP; re-export at top level so the isolation gate sees the pin.
export WORKFLOW_STATE_DIR="$WORKFLOW_STATE_DIR" WORKFLOW_PLANS_DIR="$WORKFLOW_PLANS_DIR"
# shellcheck source=tests/bin/feature-2478-fallback/helpers.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/bin/feature-2478-fallback/helpers.sh"
# shellcheck source=tests/lib/codex-reviewer-fixture.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/codex-reviewer-fixture.sh"

# The fixture stubbed the reviewer; this test is about the real one.
cp "$SCRIPT_CHECKOUT_ROOT/bin/review-plan-codex" "$ROOT/bin/review-plan-codex"
cxf_isolate
CX="$FX_TMP/cx"
cxf_write_codex "$FX_TMP/fakebin" "$CX"
export PATH="$FX_TMP/fakebin:$PATH"
# Every start of the copied file server leaves one line, so "the reviewer read nothing useful" is told
# apart from "nothing was started".
STARTS="$FX_TMP/server-starts"
{ printf 'require("node:fs").appendFileSync(%s, "x\\n");\n' "'$(np "$STARTS")'"; grep -v '^#!' "$SCRIPT_CHECKOUT_ROOT/bin/mcp-fs-server.js"; } > "$ROOT/bin/mcp-fs-server.js"

A_BODY="echo BODY-OF-A"; B_BODY="echo BODY-OF-B"; X_BODY="BODY-OF-X"
printf '%s\n' "$A_BODY" > "$REPO/tests/a.sh"
printf '%s\n' "$B_BODY" > "$REPO/tests/b.sh"
printf '%s\n' "$X_BODY" > "$REPO/tests/x.pem"
git -C "${REPO:?}" add tests/a.sh tests/b.sh tests/x.pem

# fresh <sid> — a new session, and a fake codex and server that have not been started.
fresh() { cxf_reset "$CX"; : > "$STARTS"; st seed "$1"; }
starts() { wc -l < "$STARTS" | tr -d ' '; }
trin() {
    A_RC=0
    ( cd "${REPO:?}" && AGENTS_MAIN_ROOT="$ROOT" node "$ROOT/bin/assemble-test-review-input.js" --session "$1" --worktree "$REPO" --output "$P/$1-tr.md" ) >/dev/null 2>"$FX_TMP/trin.err" || A_RC=$?
    IN="$(cat "$P/$1-tr.md" 2>/dev/null)"
}
# trloop <sid> <cap> [args...] — the real loop over that input. Sets L_RC / L_OUT / L_ERR.
trloop() {
    local sid="$1" cap="$2" errf="$FX_TMP/trloop.err"
    shift 2
    L_RC=0
    L_OUT="$( cd "${REPO:?}" || exit 1
        export AGENTS_MAIN_ROOT="$ROOT"
        bash "$ROOT/bin/run-codex-review-loop" --format test-review --session-id "$sid" --plans-dir "$P" \
            --accepted-tradeoffs "$P/tradeoffs.md" --draft-file "$P/$sid-tr.md" --repo-root "$REPO" --cap "$cap" "$@" 2>"$errf"
    )" || L_RC=$?
    L_ERR="$(cat "$errf" 2>/dev/null)"
}
tr_ref() { git -C "${REPO:?}" rev-parse -q --verify "refs/agents-review/$1/test-review${2:+:$2}" 2>/dev/null; }
blob() { git -C "${REPO:?}" rev-parse ":$1"; }
dropped() {
    ( cd "${REPO:?}" && AGENTS_MAIN_ROOT="$ROOT" node "$ROOT/bin/review-baseline" dropped-show --session "$1" --format test-review --repo "$REPO" ) 2>&1 | tr -d '\r' | tr '\n' ' ' | sed 's/ $//'
}
must_read() { ( cd "${REPO:?}" && AGENTS_MAIN_ROOT="$ROOT" node "$ROOT/bin/review-baseline" must-read-show --session "$1" --format test-review --repo "$REPO" ) 2>&1 | tr -d '\r' | tr '\n' ' ' | sed 's/ $//'; }
# note — the lines of the last run that name what was not reviewed.
note() { printf '%s\n%s\n' "$L_OUT" "$L_ERR" | grep 'REVIEW_LOOP_NOTE:'; }
# exit_of <sid> — [applicable, reason] of the accept exit of review_tests, as if the step had ended.
exit_of() {
    ( cd "${REPO:?}" && AGENTS_MAIN_ROOT="$ROOT" node -e '
        const [root, sid, repo] = process.argv.slice(1);
        const view = require(root + "/hooks/workflow-state/state-io").readState(sid);
        view.steps = { ...view.steps, review_tests: { ...(view.steps || {}).review_tests, status: "complete" } };
        const v = require(root + "/hooks/workflow-state/reentry/available-exits").judgeExit({ sid, step: "review_tests", kind: "review-tests-warnings", view, repo });
        process.stdout.write(JSON.stringify([v.applicable, v.reason]));
    ' "$(np "$ROOT")" "$1" "$(np "$REPO")" ) 2>&1
}
REVISE=$'NEEDS_REVISION\n1. [HIGH] an unchecked input reaches the shell'

case_begin "an-unread-test-is-named-and-sent-in-the-next-run" "bin/run-codex-review-loop"
fresh fl1
trin fl1
assert_eq "precondition: the assemble writes the input" "0" "$A_RC"
assert_contains "the full input names a test" "tests/b.sh" "$IN"
assert_not_contains "the full input carries no test body" "$A_BODY" "$IN"
export CXF_MCP="diff-real=tests/a.sh diff-real=tests/t.sh"
trloop fl1 3
assert_eq "precondition: one review ran" "1" "$(cxf_calls "$CX")"
assert_eq "precondition: the reviewer started the file server for each read" "2" "$(starts)"
assert_eq "precondition: the approval of the reviewer ends the round" "0" "$L_RC"
assert_contains "the note names the test nobody read" "tests/b.sh" "$(note)"
assert_contains "the note names the file no reviewer may read" "tests/x.pem" "$(note)"
assert_not_contains "the note leaves out a test that was read" "tests/a.sh" "$(note)"
assert_eq "both stay for the next run" "state=pending path=tests/b.sh path=tests/x.pem" "$(dropped fl1)"
assert_eq "the version holds the test that was read" "$(blob tests/a.sh)" "$(tr_ref fl1 tests/a.sh)"
assert_eq "the version lacks the test that was not read" "" "$(tr_ref fl1 tests/b.sh)"
assert_eq "no accept while the next run can send them" '[false,"dropped-resend"]' "$(exit_of fl1)"
# No manifest exists yet: the completion sentinel writes it, and that comes after this second run.
trin fl1
assert_eq "the next input lists the unread test alone as one to read" "must_read=tests/b.sh" "$(must_read fl1)"
assert_not_contains "the next input carries no test body" "$B_BODY" "$IN"
assert_contains "the next input names the refused file" "tests/x.pem" "$IN"
assert_not_contains "the next input keeps the refused body out" "$X_BODY" "$IN"
unset CXF_MCP
trloop fl1 3
assert_eq "the second run is reviewed too" "2" "$(cxf_calls "$CX")"
assert_eq "the round after an approval is the extra one" "extra-delta" "$(row fl1 test-review -1 scope)"
assert_eq "the version now holds the test read in the second run" "$(blob tests/b.sh)" "$(tr_ref fl1 tests/b.sh)"
assert_eq "only the refused file is left" "state=pending path=tests/x.pem" "$(dropped fl1)"
assert_eq "with every round used, the refused file can be accepted" '[true,"dropped-pending"]' "$(exit_of fl1)"
case_end

# A read record that shows nothing of the list, and no record at all: neither counts as a review.
case_begin "a-review-that-read-nothing-moves-nothing" "bin/lib/codex-review-loop/baseline-pass.sh"
unread_round() {
    local sid="$1" what="$2" reason="$3" reads="$4"
    trin "$sid"
    trloop "$sid" 3
    assert_eq "$what: precondition: one review ran" "1" "$(cxf_calls "$CX")"
    assert_eq "$what: precondition: the file server ran" "$reads" "$(starts)"
    assert_eq "$what: the loop hands over to the fallback" "3" "$L_RC"
    assert_contains "$what: the status names the failed group" "## Codex Review: FAILED — group 1/1: $reason" "$L_OUT"
    assert_eq "$what: no round is recorded" "0" "$(rows "$sid" test-review)"
    assert_eq "$what: no version is recorded" "" "$(tr_ref "$sid")"
    assert_eq "$what: nothing is marked as left over" "state=none" "$(dropped "$sid")"
}
fresh fl2
export CXF_MCP="diff-none real=README.md"
unread_round fl2 "only a file outside the list was read" "no assigned diff was read" 1
fresh fl3
export CXF_MCP="diff-real=tests/a.sh diff-real=tests/b.sh diff-real=tests/t.sh" CXF_READ_LOG=removed
unread_round fl3 "the read record is gone" MCP-OUTCOME-UNKNOWN 3
case_end

# The fallback reviewer reads the files itself, so its own UNREVIEWED: lines are what is known.
case_begin "a-fallback-report-declares-what-it-did-not-review" "bin/lib/codex-review-loop/prestaged-path-pass.sh"
# Cap 1: both rounds below are also the last one, so the next case can ask for the accept exit.
fb_round() {
    trloop "$1" 1 --fallback-brief
    fbs_settle "$ROOT" test-review "$L_OUT" "$2"
    trloop "$1" 1 --prestaged-report "$FBS_REPORT" --prestaged-producer "$(producer_of test-review)" --prestaged-exec PERFORMED
}
trloop fl3 3 --fallback-brief
FB_IN="$(printf '%s\n' "$L_OUT" | tr -d '\r' | sed -n 's/^FALLBACK_INPUT=//p')"
assert_contains "the fallback gets the list of the tests" "tests/b.sh" "$(cat "$FB_IN" 2>/dev/null)"
assert_not_contains "the fallback list carries no test body" "$A_BODY" "$(cat "$FB_IN" 2>/dev/null || printf '%s' "$A_BODY")"
report "$FX_TMP/plain.md" "$REVISE"
report "$FX_TMP/declared.md" "$REVISE" "UNREVIEWED: tests/b.sh"
fresh fl4
trin fl4
fb_round fl4 "$FX_TMP/plain.md"
# The review_tests recovery reads the time of this file, so a grouped round keeps its name.
assert_eq "the merged report is kept as the raw answer" "$(cat "${FBS_REPORT:-/nonexistent}" 2>/dev/null)" "$(cat "$(raw_of fl4 test-review)" 2>/dev/null || echo missing)"
PLAIN_RC="$L_RC"; PLAIN_ROWS="$(ledger_rows fl4 test-review | wc -l | tr -d ' ')"
assert_eq "precondition: the report without a declaration records a round" "1" "$(rows fl4 test-review)"
assert_eq "precondition: it opens one concern" "1" "$PLAIN_ROWS"
assert_eq "without a declaration only the refused file is left" "state=pending path=tests/x.pem" "$(dropped fl4)"
fb_round fl3 "$FX_TMP/declared.md"
assert_eq "the declaring report records a round" "1" "$(rows fl3 test-review)"
assert_eq "the declared test is left for the next run" "state=pending path=tests/b.sh path=tests/x.pem" "$(dropped fl3)"
assert_eq "the declaration changes no verdict" "$(row fl4 test-review -1 verdict)/$PLAIN_RC" "$(row fl3 test-review -1 verdict)/$L_RC"
assert_eq "the declaration is no concern" "$PLAIN_ROWS" "$(ledger_rows fl3 test-review | wc -l | tr -d ' ')"
case_end

# The exit opens at the same count of rounds, whatever left the file unreviewed: a refused name, a test
# codex never read, or a test codex read (tests/a.sh) and then declared as UNREVIEWED: in its own answer.
case_begin "the-accept-exit-opens-when-the-rounds-are-used" "bin/lib/codex-review-loop/baseline-pass.sh"
exit_seen() { printf '%s %s %s' "$(rows "$1" test-review)" "$(dropped "$1")" "$(exit_of "$1")"; }
assert_eq "a refused file, last round used" '1 state=pending path=tests/x.pem [true,"dropped-pending"]' "$(exit_seen fl4)"
git -C "${REPO:?}" rm -qf tests/x.pem
fresh fl6
export CXF_REPLY="$REVISE"$'\nUNREVIEWED: tests/a.sh' CXF_MCP="diff=tests/a.sh diff=tests/t.sh"
trin fl6
trloop fl6 1
assert_eq "precondition: one review ran" "1" "$(cxf_calls "$CX")"
assert_eq "a declared and an unread test, last round used" '1 state=pending path=tests/a.sh path=tests/b.sh [true,"dropped-pending"]' "$(exit_seen fl6)"
assert_eq "the declaration in the codex answer is no concern" "1" "$(ledger_rows fl6 test-review | wc -l | tr -d ' ')"
assert_eq "precondition: the version holds the test read and not declared" "$(blob tests/t.sh)" "$(tr_ref fl6 tests/t.sh)"
assert_eq "the version lacks the test codex declared" "" "$(tr_ref fl6 tests/a.sh)"
case_end

finish
