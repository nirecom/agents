#!/usr/bin/env bash
# Tests: bin/run-codex-review-loop, bin/review-loop-verdict, bin/lib/codex-review-loop/verdict-dispatch.sh
# Tags: feature-3143, codex-review-loop, round-cap, review-record, cc-fallback, TL2, scope:issue-specific, issue-3038, issue-3038
#
# #3143: a review loop's round is derived from the review record (review-rounds next-round),
# not from the round-number file, and every loop is capped at CAP=2 with no extension round:
# a non-APPROVED round 2 ends the loop, a round-3 run stops before the reviewer is launched
# (exit 2), and exit 5 (AUTO_EXTEND) no longer exists. Absorbs the still-valid cap intent of
# feature-2276-review-round-cap.sh, feature-603-.../cap-and-extension-branches.sh and
# feature-2478-fallback-cap.sh (the review-plan-codex half of feature-329: fix-742-mcp-fs-hardening.sh section 3).
# TL3 gap: a live codex CLI and the real reviewer agents (both are stubbed here).

set -uo pipefail
SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# shellcheck source=tests/lib/harness.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"
# The 2937 fixture pins WORKFLOW_STATE_DIR / WORKFLOW_PLANS_DIR at top level (harness_isolate),
# unsets CLAUDE_CODE_SESSION_ID, points CLAUDE_TRANSCRIPT_BASE_DIR at an empty dir, cds to FX_TMP.
# shellcheck source=tests/bin/feature-2937-review-loop/fixture.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/bin/feature-2937-review-loop/fixture.sh"
# Re-state the fixture's pins at this file's top level (the isolation checker reads each file on its own).
export WORKFLOW_STATE_DIR="$WORKFLOW_STATE_DIR" WORKFLOW_PLANS_DIR="$WORKFLOW_PLANS_DIR"
# shellcheck source=tests/bin/feature-2478-fallback/helpers.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/bin/feature-2478-fallback/helpers.sh"

VERDICT_BIN="$SCRIPT_CHECKOUT_ROOT/bin/review-loop-verdict"
DISPATCH_LIB="$SCRIPT_CHECKOUT_ROOT/bin/lib/codex-review-loop/verdict-dispatch.sh"

# cap_loop <sid> <fmt> [args...] — the real loop under the unified cap (no extension flags).
cap_loop() { local s="$1" f="$2"; shift 2; loop "$s" "$f" --cap 2 "$@"; }
# launched <fmt> <round> — how many times the stubbed reviewer was launched for that round.
launched() { if [ -f "$FX_ROUND_LOG" ]; then grep -cx -- "$1 $2" "$FX_ROUND_LOG"; else printf '0'; fi; }
# not_continue <desc> <rc> — a non-APPROVED round 2 ends the loop: never 1 (continue), never 5.
not_continue() {
    case "$2" in 2|6) pass "$1 (rc=$2)" ;; *) fail "$1 — want 2 or 6 (the loop ends), got rc=$2" ;; esac
}
# legacy <sid> <fmt> <loop_cycle> <row_no> <counter_round> — one schema-v1 row of the old record.
legacy() {
    mkdir -p "$(ctl "$1")"
    node -e '
        const [f, fmt, c, n, cr] = process.argv.slice(1);
        const row = { schema_version: 1, format: fmt, loop_cycle: +c, row_no: +n, counter_round: +cr,
            kind: "explore", route: null, interval_basis: "none", interval_kinds: [], state_sid: null,
            event_seq: null, fingerprint: null, fingerprint_changed: null, verdict: "NEEDS_REVISION",
            exit: 1, source: "codex", run_id: null, writer_sid: null, at: new Date().toISOString() };
        require("fs").appendFileSync(f, JSON.stringify(row) + "\n");
    ' "$(np "$(rec "$1" "$2")")" "$2" "$3" "$4" "$5"
}
# frozen <sid> <fmt> — rows, ledger and raw in one comparable line.
frozen() { printf '%s|%s|%s' "$(rows "$1" "$2")" "$(clf_digest "$(ledger_of "$1" "$2")")" "$(clf_digest "$(raw_of "$1" "$2")")"; }

echo "=== A: round 2 not APPROVED ends the loop; a round-3 run never launches the reviewer ==="
r2_then_r3() {
    local F="$1" sid="a-$1"
    seed_sid "$sid"
    export FX_ROUND_LOG="$FX_TMP/$sid-rounds.log"
    cap_loop "$sid" "$F"
    assert_eq "$F round 1: exit 1 (continue)" "1" "$L_RC"
    cap_loop "$sid" "$F"
    not_continue "$F round 2 not APPROVED: the loop does not continue" "$L_RC"
    assert_eq "$F round 2: the reviewer ran for round 2" "1" "$(launched "$F" 2)"
    assert_eq "$F: two rows, the last at round 2" "2|2" "$(rows "$sid" "$F")|$(row "$sid" "$F" -1 round)"
    assert_eq "$F: the row carries reentry 0 and no loop_cycle column" "0|" \
        "$(row "$sid" "$F" -1 reentry)|$(row "$sid" "$F" -1 loop_cycle)"
    cap_loop "$sid" "$F"
    assert_eq "$F round 3: exit 2 at the cap pre-check" "2" "$L_RC"
    assert_eq "$F round 3: the reviewer is never launched" "0" "$(launched "$F" 3)"
    assert_eq "$F round 3: no row is added and no inflight is left" "2|0" "$(rows "$sid" "$F")|$(inflights "$sid" "$F")"
    unset FX_ROUND_LOG
}
case_begin "r2-not-approved-ends-loop-r3-not-launched-test-review" "bin/run-codex-review-loop"
r2_then_r3 test-review
case_end
case_begin "r2-not-approved-ends-loop-r3-not-launched-detail-plan" "bin/run-codex-review-loop"
r2_then_r3 detail-plan
case_end

echo ""
echo "=== B: a relaunch resumes the round from the record, not from the round-number file ==="
case_begin "relaunch-resumes-round-from-record" "bin/run-codex-review-loop"
sid="b1"
F=test-review
seed_sid "$sid"
export FX_ROUND_LOG="$FX_TMP/$sid-rounds.log"
cap_loop "$sid" "$F"
assert_eq "round 1: exit 1" "1" "$L_RC"
rm -f "$(round_file "$sid" "$F")"
cap_loop "$sid" "$F"
assert_eq "relaunch with the round file gone: the reviewer runs round 2" "1" "$(launched "$F" 2)"
assert_eq "relaunch: round 1 is not reopened" "1" "$(launched "$F" 1)"
assert_eq "relaunch: the new row is round 2" "2" "$(row "$sid" "$F" -1 round)"
unset FX_ROUND_LOG
case_end

case_begin "stale-round-file-loses-to-record" "bin/run-codex-review-loop"
sid="b2"
F=detail-plan
seed_sid "$sid"
export FX_ROUND_LOG="$FX_TMP/$sid-rounds.log"
cap_loop "$sid" "$F"
assert_eq "round 1: exit 1" "1" "$L_RC"
printf '7\n' > "$(round_file "$sid" "$F")"
cap_loop "$sid" "$F"
assert_eq "a stale round file (7): the record wins, the reviewer runs round 2" "1" "$(launched "$F" 2)"
assert_eq "a stale round file: no round 7 or 8 reaches the reviewer" "0|0" "$(launched "$F" 7)|$(launched "$F" 8)"
unset FX_ROUND_LOG
case_end

case_begin "explicit-round-must-equal-derived" "bin/run-codex-review-loop"
sid="b3"
F=test-review
seed_sid "$sid"
export FX_ROUND_LOG="$FX_TMP/$sid-rounds.log"
cap_loop "$sid" "$F"
assert_eq "round 1: exit 1" "1" "$L_RC"
cap_loop "$sid" "$F" --round 1
assert_eq "--round 1 after round 1 is recorded: refused (exit 4)" "4" "$L_RC"
assert_eq "--round 1 refused: the reviewer does not rerun round 1" "1" "$(launched "$F" 1)"
cap_loop "$sid" "$F" --round 2
assert_ne "--round 2 equals the derived round: accepted" "4" "$L_RC"
assert_eq "--round 2: the reviewer ran round 2" "1" "$(launched "$F" 2)"
unset FX_ROUND_LOG
case_end

case_begin "explicit-force-round-must-equal-derived" "bin/run-codex-review-loop"
sid="b4"
F=detail-plan
seed_sid "$sid"
export FX_ROUND_LOG="$FX_TMP/$sid-rounds.log"
cap_loop "$sid" "$F"
assert_eq "round 1: exit 1" "1" "$L_RC"
for bad in 1 5; do
    before="$(rows "$sid" "$F")|$(count_lines "$F" "$(cat "$FX_ROUND_LOG")")"
    cap_loop "$sid" "$F" --force-round "$bad"
    assert_eq "--force-round $bad while the record derives 2: refused (exit 4)" "4" "$L_RC"
    assert_eq "--force-round $bad refused: no row added, the reviewer not launched" "$before" \
        "$(rows "$sid" "$F")|$(count_lines "$F" "$(cat "$FX_ROUND_LOG")")"
done
cap_loop "$sid" "$F" --force-round 2
assert_ne "--force-round 2 equals the derived round: accepted" "4" "$L_RC"
assert_eq "--force-round 2: the reviewer ran round 2 once" "1" "$(launched "$F" 2)"
assert_eq "--force-round 2: the new row is round 2" "2|2" "$(rows "$sid" "$F")|$(row "$sid" "$F" -1 round)"
unset FX_ROUND_LOG
case_end

echo ""
echo "=== C: legacy (schema v1) rows never push a loop past the cap ==="
case_begin "legacy-row-counts-as-one-round" "bin/run-codex-review-loop"
sid="c1"
F=test-review
seed_sid "$sid"
export FX_ROUND_LOG="$FX_TMP/$sid-rounds.log"
legacy "$sid" "$F" 1 1 1
legacy "$sid" "$F" 1 1 1
cap_loop "$sid" "$F"
assert_eq "one legacy round (written twice) counts once: the reviewer runs round 2" "1" "$(launched "$F" 2)"
not_continue "the round after a legacy round is round 2: the loop ends" "$L_RC"
cap_loop "$sid" "$F"
assert_eq "then a round-3 run: exit 2" "2" "$L_RC"
assert_eq "then a round-3 run: the reviewer is never launched" "0" "$(launched "$F" 3)"
unset FX_ROUND_LOG
case_end

case_begin "legacy-rows-at-cap-stop-before-reviewer" "bin/run-codex-review-loop"
sid="c2"
F=detail-plan
seed_sid "$sid"
export FX_ROUND_LOG="$FX_TMP/$sid-rounds.log"
legacy "$sid" "$F" 1 1 1
legacy "$sid" "$F" 1 2 2
legacy "$sid" "$F" 2 1 1
before="$(rows "$sid" "$F")"
cap_loop "$sid" "$F"
assert_eq "three legacy rounds: exit 2 before any reviewer run" "2" "$L_RC"
assert_eq "three legacy rounds: the reviewer is never launched" "0" "$(count_lines "$F" "$(cat "$FX_ROUND_LOG" 2>/dev/null)")"
assert_eq "three legacy rounds: no row is added" "$before" "$(rows "$sid" "$F")"
unset FX_ROUND_LOG
case_end

echo ""
echo "=== D: a prestaged rerun joins the round instead of opening a new one ==="
case_begin "prestaged-join-same-round" "bin/run-codex-review-loop"
sid="d1"
cap_loop "$sid" security-code
assert_eq "security-code round 1 (codex): exit 1" "1" "$L_RC"
assert_eq "security-code round 1: one row at round 1" "1|1" "$(rows "$sid" security-code)|$(row "$sid" security-code -1 round)"
delta "$FX_TMP/$sid-scan.md" HIGH "- [HIGH] - | reviewed.txt#5 | correctness | unchecked input reaches the shell"
prestaged "$sid" "$FX_TMP/$sid-scan.md" --cap 2 --round 1
assert_ne "prestaged --round 1 joins round 1: not refused" "4" "$L_RC"
assert_ne "prestaged join: never exit 5" "5" "$L_RC"
assert_eq "prestaged join: no new row (the round is not advanced)" "1" "$(rows "$sid" security-code)"
prestaged "$sid" "$FX_TMP/$sid-scan.md" --cap 2 --round 2
assert_eq "prestaged --round 2 names a round the record has not opened: exit 4" "4" "$L_RC"
case_end

case_begin "fallback-after-codex-unusable-takes-the-unconsumed-round" "bin/lib/codex-review-loop/verdict-dispatch.sh"
sid="d2"
F=test-review
seed_sid "$sid"
export FX_HEADER="SKIPPED — codex CLI not installed"
cap_loop "$sid" "$F"
unset FX_HEADER
assert_eq "codex unusable: exit 3, no row" "3|0" "$L_RC|$(rows "$sid" "$F")"
report "$FX_TMP/$sid-r1.md" "$(verdict_of "$F")" "C1. [HIGH] the loop forgets the counter"
fb "$sid" "$F" "$FX_TMP/$sid-r1.md" --cap 2
assert_eq "fallback round 1: exit 1" "1" "$L_RC"
assert_eq "fallback round 1: the row is round 1 from cc-fallback" "1|cc-fallback" \
    "$(row "$sid" "$F" -1 round)|$(row "$sid" "$F" -1 source)"
report "$FX_TMP/$sid-r2.md" "$(verdict_of "$F")" "C1: unresolved — still not fixed in round 2"
fb "$sid" "$F" "$FX_TMP/$sid-r2.md" --cap 2
not_continue "fallback round 2 not APPROVED: the loop does not continue" "$L_RC"
assert_eq "fallback round 2: the row is round 2" "2" "$(row "$sid" "$F" -1 round)"
report "$FX_TMP/$sid-r3.md" "$(verdict_of "$F")" "C1: unresolved — still not fixed in round 3"
before="$(frozen "$sid" "$F")"
fb "$sid" "$F" "$FX_TMP/$sid-r3.md" --cap 2
assert_eq "fallback round 3: exit 2 at the cap pre-check" "2" "$L_RC"
assert_eq "fallback round 3: rows, ledger and raw unchanged" "$before" "$(frozen "$sid" "$F")"
assert_eq "fallback round 3: no inflight left" "0" "$(inflights "$sid" "$F")"
case_end

case_begin "wrapper-rerun-after-terminal-round-refused" "bin/run-codex-review-loop"
sid="d3"
F=test-review
export FX_RV=1
seed_sid "$sid"
st seed "$sid"
# rt_fallback <report> — RT-2's input, the brief, and the settled <report> (#3373) back through the wrapper.
rt_fallback() {
    rt_input "$sid"
    wrapa review-tests "$sid" --fallback-brief
    fbs_settle "$ROOT" test-review "$W_OUT" "$1"
    PA=(--prestaged-report "$FBS_REPORT" --prestaged-producer test-reviewer --prestaged-exec PERFORMED)
    wrapa review-tests "$sid" "${PA[@]}"
}
report "$FX_TMP/$sid-r1.md" "NEEDS_REVISION" "C1. [HIGH] the wrapper drops the fallback round"
rt_fallback "$FX_TMP/$sid-r1.md"
assert_eq "wrapper round 1: exit 1" "1" "$W_RC"
report "$FX_TMP/$sid-r2.md" "NEEDS_REVISION" "C1: unresolved — still dropped"
author_edit tests/t.sh
rt_fallback "$FX_TMP/$sid-r2.md"
assert_eq "wrapper round 2 (the cap) with HIGH open: exit 6, never 5" "6" "$W_RC"
assert_eq "two rows, the last from the fallback at round 2" "2|cc-fallback|2" \
    "$(rows "$sid" "$F")|$(row "$sid" "$F" -1 source)|$(row "$sid" "$F" -1 round)"
wrapa review-tests "$sid" "${PA[@]}"
assert_eq "wrapper rerun with the same input: exit 8" "8" "$W_RC"
assert_eq "the refused rerun adds no row" "2" "$(rows "$sid" "$F")"
unset FX_RV
case_end

echo ""
echo "=== E: an unreadable state refuses the round (no row, REASON=reentry-unreadable, exit 1) ==="
case_begin "unreadable-state-refuses-round" "bin/run-codex-review-loop"
sid="e1"
F=test-review
seed_sid "$sid"
st seed "$sid"
export FX_ROUND_LOG="$FX_TMP/$sid-rounds.log"
cap_loop "$sid" "$F"
assert_eq "round 1 with a readable state: exit 1, one row at reentry 0" "1|1|0" \
    "$L_RC|$(rows "$sid" "$F")|$(row "$sid" "$F" -1 reentry)"
node -e 'require("fs").writeFileSync(process.argv[1], "{ not json")' \
    "$(np "$(node -e 'process.stdout.write(require(process.argv[1]).getStatePath(process.argv[2]))' "$(np "$ROOT/hooks/workflow-state/state-io")" "$sid")")"
cap_loop "$sid" "$F"
assert_eq "unreadable state: exit 1" "1" "$L_RC"
assert_contains "unreadable state: stderr names REASON=reentry-unreadable" "REASON=reentry-unreadable" "$L_ERR"
assert_eq "unreadable state: no row written (nothing carried over from row 1)" "1" "$(rows "$sid" "$F")"
assert_eq "unreadable state: the reviewer is not launched for round 2" "0" "$(launched "$F" 2)"
rr next-round --session "$sid" --format "$F" --state-sid "$sid"
assert_eq "next-round on an unreadable state: exit 1" "1" "$R_RC"
assert_contains "next-round on an unreadable state: REASON=reentry-unreadable" "REASON=reentry-unreadable" "$R_OUT"
assert_not_contains "next-round on an unreadable state: no round is derived" "round=" "$R_OUT"
rr append --session "$sid" --format "$F" --counter-round 2 --exit 1 --verdict NEEDS_REVISION \
    --source codex --run-id 0fe10002
assert_eq "append on an unreadable state: exit 1, no row" "1|1" "$R_RC|$(rows "$sid" "$F")"
unset FX_ROUND_LOG
case_end

echo ""
echo "=== E2 (#3038 S3-1): a reset of a pending step whose loop has a row restarts the loop at round 1 ==="
# reset3038 <op> <sid> — seed: review_tests is the pending current step; reset: RESET_FROM_write_tests
# through the real reset handler (3143 fixture), printing the unapplied messages, if any.
reset3038() {
    node -e '
        const X = require(process.argv[1]);
        const [op, sid] = process.argv.slice(2);
        const E = op === "reset" ? X.env("f3143rc") : null;
        const unapplied = E ? X.resetHandler(E, sid, "write_tests", "toolu_3143_rc").unapplied : [];
        op === "seed" ? X.F.seed(sid, X.history("review_tests", []), {}) : E.cleanup();
        process.stdout.write(unapplied.join(";"));
    ' "$(np "$SCRIPT_CHECKOUT_ROOT/tests/hooks/feature-3143-reentry/fixture.js")" "$@"
}
case_begin "reset-of-pending-step-restarts-at-round-1" "bin/run-codex-review-loop"
sid="e2"
F=test-review
seed_sid "$sid"
reset3038 seed "$sid"
export FX_ROUND_LOG="$FX_TMP/$sid-rounds.log"
cap_loop "$sid" "$F"
assert_eq "round 1 while review_tests is pending: exit 1, one row at round 1 reentry 0" "1|1|1|0" \
    "$L_RC|$(rows "$sid" "$F")|$(row "$sid" "$F" -1 round)|$(row "$sid" "$F" -1 reentry)"
assert_eq "the reset to write_tests applies" "" "$(reset3038 reset "$sid")"
cap_loop "$sid" "$F"
assert_eq "after the reset: the reviewer runs round 1 again, never round 2" "2|0" "$(launched "$F" 1)|$(launched "$F" 2)"
assert_eq "after the reset: the new row is round 1 of reentry 1" "1|1" "$(row "$sid" "$F" -1 round)|$(row "$sid" "$F" -1 reentry)"
unset FX_ROUND_LOG
case_end

echo ""
echo "=== F: the verdict engine has no extension round; the cap stays an argument ==="
case_begin "verdict-cap-table-without-extension" "bin/review-loop-verdict"
# name | cap | round | high | med | low | risk | rc | word
while IFS='|' read -r name cap round high med low risk want_rc want_word; do
    [ -z "$name" ] && continue
    args=("$round" "$high" "$med" "$low")
    [ "$cap" != "-" ] && args+=(--cap "$cap")
    [ "$risk" != "-" ] && args+=(--risk-signal "$risk")
    V_OUT="$(bash "$VERDICT_BIN" "${args[@]}" 2>&1)"
    V_RC=$?
    assert_eq "verdict $name" "$want_rc $want_word" "$V_RC $(printf '%s' "$V_OUT" | tr -d '\r' | sed -n '1p')"
done <<'TABLE'
r1-high|-|1|1|0|0|-|1|CONTINUE
r1-low-only|-|1|0|0|3|-|0|APPROVED
r2-high-at-cap|-|2|1|0|0|-|6|HIGH_UNRESOLVED
r2-risk-at-cap|-|2|1|0|0|hook|2|ESCALATE
r2-medium-at-cap|-|2|0|2|0|-|0|APPROVED
r3-past-cap|-|3|1|0|0|-|6|HIGH_UNRESOLVED
cap3-r2-high|3|2|1|0|0|-|1|CONTINUE
cap3-r3-high|3|3|1|0|0|-|6|HIGH_UNRESOLVED
cap1-r1-high|1|1|1|0|0|-|6|HIGH_UNRESOLVED
clean-any-round|3|5|0|0|0|-|0|APPROVED
TABLE
d="$(bash "$VERDICT_BIN" 2 1 0 0 2>&1)/$?"
assert_eq "an omitted cap is the same run as --cap 2" "$d" "$(bash "$VERDICT_BIN" 2 1 0 0 --cap 2 2>&1)/$?"
bash "$VERDICT_BIN" 2 1 0 0 --cap 3 >/dev/null 2>&1
assert_eq "--cap is order-independent (trailing form)" "1" "$?"
for bad in "--cap" "--cap abc" "--cap 0" "--cap -1" "--cap 2 --unknown-flag x" "--budget-remaining 1"; do
    # shellcheck disable=SC2086  # the bad argument set is split on purpose
    bash "$VERDICT_BIN" 1 1 0 0 $bad >/dev/null 2>&1
    assert_eq "argument error: [$bad] exits 4" "4" "$?"
done
case_end

case_begin "dispatch-forwards-cap-and-wrappers-carry-no-extension" "bin/lib/codex-review-loop/verdict-dispatch.sh"
assert_eq "both dispatch paths forward the loop's CAP" "2" "$(grep -c '"--cap" "\$CAP"' "$DISPATCH_LIB")"
assert_eq "verdict-dispatch has no AUTO_EXTEND branch" "0" "$(grep -c 'AUTO_EXTEND' "$DISPATCH_LIB")"
for w in make-outline-plan make-detail-plan review-tests review-plan-security review-code-security; do
    f="$SCRIPT_CHECKOUT_ROOT/skills/$w/scripts/run-codex-review-loop.sh"
    assert_eq "$w wrapper: --cap 2, no --max-extensions" "1|0" \
        "$(grep -c -- '--cap 2' "$f")|$(grep -c -- '--max-extensions' "$f")"
done
case_end

finish
