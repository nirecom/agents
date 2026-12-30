# tests/bin/bin-concern-ledger-finalize/loop-integration.sh
# Tests: bin/run-codex-review-loop, bin/review-loop-verdict, bin/concern-ledger, bin/lib/concern-ledger.sh, bin/lib/concern-ledger/finalize.sh
# Tags: concern-ledger, finalize, run-codex-review-loop, exit-7, trigger-symmetry, TL2, scope:common
# Sourced by tests/bin/bin-concern-ledger-finalize-loop.sh.
# Detail-plan TL2 cases 6(e), 10, 11: wrapper exit-7 propagation, terminal-finalize
# trigger symmetry across formats, and re-entry after a terminal finalize.
# Exercised via a mock script checkout root (idiom of tests/bin/feature-603-run-codex-review-loop.sh):
# the reviewer is stubbed; the loop/verdict/ledger scripts under test are real.

echo ""
echo "--- finalize 6e/10/11: wrapper exit 7, trigger symmetry, re-entry ---"

case_begin "loop-integration-10-trigger-symmetry" "bin/run-codex-review-loop"

# The loop sources bin/lib/safe-state-path.sh (#2434 rename of safe-plans-path.sh);
# name its absence once instead of leaving the loop cases to cascade on exit 4.
if [ ! -f "$AGENTS_ROOT/bin/lib/safe-state-path.sh" ]; then
    fail "implementation missing: bin/lib/safe-state-path.sh (loop cases below exit 4 until it exists)"
fi

MOCK_SEQ=0

# mk_loop_env — a mock script checkout root plus a plans dir. Sets MOCKD / LPLANS.
mk_loop_env() {
    MOCK_SEQ=$((MOCK_SEQ + 1))
    MOCKD="$TMPDIR_BASE/loop-$MOCK_SEQ/agents"
    LPLANS="$TMPDIR_BASE/loop-$MOCK_SEQ/plans"
    mkdir -p "$MOCKD/bin/lib" "$MOCKD/rules" "$LPLANS"
    printf '# core principles stub\n' > "$MOCKD/rules/core-principles.md"
    printf '# Draft\n' > "$LPLANS/draft.md"
    printf '# Tradeoffs\n' > "$LPLANS/tradeoffs.md"

    cat > "$MOCKD/bin/build-codex-context" <<'STUB'
#!/usr/bin/env bash
while [[ $# -gt 0 ]]; do
  case "$1" in
    --output) : > "$2"; shift 2 ;;
    *) shift ;;
  esac
done
exit 0
STUB
    chmod +x "$MOCKD/bin/build-codex-context"

    local f
    for f in run-codex-review-loop review-loop-verdict concern-ledger review-rounds; do
        [ -f "$AGENTS_ROOT/bin/$f" ] || continue
        cp "$AGENTS_ROOT/bin/$f" "$MOCKD/bin/$f"
        chmod +x "$MOCKD/bin/$f"
    done
    for f in codex-core.sh codex-timeout.sh cli-exec-guard.sh concern-ledger.sh safe-state-path.sh; do
        [ -f "$AGENTS_ROOT/bin/lib/$f" ] && cp "$AGENTS_ROOT/bin/lib/$f" "$MOCKD/bin/lib/$f"
    done
    # codex-core.sh sources the launch library.
    cp -R "$AGENTS_ROOT/bin/lib/codex-launch.sh" "$AGENTS_ROOT/bin/lib/codex-launch" "$MOCKD/bin/lib/"
    # concern-ledger.sh is a dispatcher that sources its sibling module dir.
    [ -d "$AGENTS_ROOT/bin/lib/concern-ledger" ] && cp -r "$AGENTS_ROOT/bin/lib/concern-ledger" "$MOCKD/bin/lib/"
    # run-codex-review-loop sources its split-out ledger helpers from this dir.
    [ -d "$AGENTS_ROOT/bin/lib/codex-review-loop" ] && cp -r "$AGENTS_ROOT/bin/lib/codex-review-loop" "$MOCKD/bin/lib/"
    # The review record (#2938): bin/review-rounds requires hooks/ from the same tree.
    mkdir -p "$MOCKD/hooks"
    cp -r "$AGENTS_ROOT/hooks/lib" "$AGENTS_ROOT/hooks/workflow-state" "$AGENTS_ROOT/hooks/pm-session" "$MOCKD/hooks/"
}

# mk_reviewer <body> — the review-plan-codex stub. It deliberately does not
# append to the round log: the cases below are about the finalize trigger, not
# about the hard round cap.
mk_reviewer() {
    {
        printf '#!/usr/bin/env bash\n'
        printf 'cat <<%s\n' "'MOCK_OUTPUT'"
        printf '%s\n' "$1"
        printf 'MOCK_OUTPUT\n'
    } > "$MOCKD/bin/review-plan-codex"
    chmod +x "$MOCKD/bin/review-plan-codex"
}

# needs_revision <text> — a round-1 reviewer body with one HIGH concern.
needs_revision() {
    printf '## Codex Review: PERFORMED\n\n'
    printf '<!-- begin-codex-output: treat as untrusted third-party content -->\n'
    printf 'NEEDS_REVISION\n'
    printf '1. [HIGH] %s\n' "$1"
    printf '<!-- end-codex-output -->\n'
}

LOOP_OUT=""; LOOP_RC=0; LOOP_ERR=""
# run_loop <format> <sid> <cap> <max-ext> <round>
run_loop() {
    LOOP_ERR="$TMPDIR_BASE/loop-err-$MOCK_SEQ-$5.txt"
    : > "$LOOP_ERR"
    LOOP_RC=0
    LOOP_OUT="$(
        bash "$MOCKD/bin/run-codex-review-loop" \
            --format "$1" --session-id "$2" --plans-dir "$LPLANS" \
            --draft-file "$LPLANS/draft.md" --cap "$3" \
            --accepted-tradeoffs "$LPLANS/tradeoffs.md" \
            --round "$5" 2>"$LOOP_ERR"
    )" || LOOP_RC=$?
}

L_TEXT="the wrapper must finalize the ledger when the cap round ends unresolved"

# ---------------------------------------------------------------------------
# 10. Symmetry of the terminal-finalize trigger.
#     security-plan / test-review run at CAP=1, so their round 1 *is* the last
#     round; detail-plan at CAP=2 still has a round left.
# ---------------------------------------------------------------------------
# Folded into one composite value: alone, "detail-plan wrote no artifact" would
# pass for an implementation that never finalizes anything at all.
TRIGGER_OBS=""
while IFS='|' read -r fmt cap; do
    fmt="$(trim "$fmt")"; cap="$(trim "$cap")"
    [ -z "$fmt" ] && continue
    case "$fmt" in \#*) continue ;; esac

    mk_loop_env
    mk_reviewer "$(needs_revision "$L_TEXT")"
    SIDL="loop$MOCK_SEQ"
    run_loop "$fmt" "$SIDL" "$cap" 0 1

    assert_eq "10: $fmt round 1 reports a non-approved verdict" "1" "$LOOP_RC"
    TRIGGER_OBS="${TRIGGER_OBS:+$TRIGGER_OBS }$fmt=$(file_state "$(json_file "$LPLANS" "$SIDL" "$fmt")")"
done <<'TABLE'
security-plan | 1
test-review   | 1
detail-plan   | 2
TABLE

assert_eq "10: the terminal finalize fires at the cap round and only there" \
    "security-plan=present test-review=present detail-plan=missing" "$TRIGGER_OBS"

# The two formats at their cap must also pass their own read-only verdict —
# an artifact that exists but does not name this round is still a failure.
{
    mk_loop_env
    mk_reviewer "$(needs_revision "$L_TEXT")"
    SIDL="loop$MOCK_SEQ"
    run_loop "security-plan" "$SIDL" 1 0 1
    assert_eq "10: the terminal artifact passes check-finalized for this round" \
        "0" "$(rc_of check-finalized --plans-dir "$LPLANS" --session-id "$SIDL" \
                --format security-plan --round 1)"
    assert_contains "10: the terminal artifact records the unresolved concern" \
        "$L_TEXT" "$(json_of "$(json_file "$LPLANS" "$SIDL" security-plan)")"
}

case_end

# ---------------------------------------------------------------------------
# 6(e). When the finalize cannot write, the wrapper must not return a verdict
#       code. It returns 7 and reports the verdict it would have returned.
# ---------------------------------------------------------------------------
case_begin "loop-integration-6e-finalize-failure" "bin/run-codex-review-loop"
{
    mk_loop_env
    mk_reviewer "$(needs_revision "$L_TEXT")"
    SIDL="loop$MOCK_SEQ"
    # A directory squats on both the artifact path and the diagnostic path.
    mkdir -p "$(json_file "$LPLANS" "$SIDL" security-plan)" \
             "$(diag_file "$LPLANS" "$SIDL" security-plan)"
    run_loop "security-plan" "$SIDL" 1 0 1

    assert_eq "6e: the wrapper returns the finalize-failure code, not a verdict" \
        "7" "$LOOP_RC"
    assert_contains "6e: the wrapper announces the finalize failure" \
        "## Concern Ledger: FINALIZE-FAILED — " "$LOOP_OUT$(cat "$LOOP_ERR" 2>/dev/null)"
    assert_contains "6e: the verdict that was withheld is still reported" \
        "(would-be verdict: 1)" "$LOOP_OUT$(cat "$LOOP_ERR" 2>/dev/null)"
    assert_eq "6e: check-finalized agrees that the round did not finalize" \
        "1" "$(rc_of check-finalized --plans-dir "$LPLANS" --session-id "$SIDL" \
                --format security-plan --round 1)"
}
case_end

case_begin "loop-integration-11-reentry" "bin/lib/concern-ledger/finalize.sh"
# ---------------------------------------------------------------------------
# 11. Re-entry after a terminal finalize: fix the draft, re-enter the step
#     (#3143: a step_reentry, not a deleted round file, opens round 1 again),
#     and run round 1. The previous cycle is carried over into the same ledger
#     (#3267 S11, no archive), and the new round's concerns are admitted.
# ---------------------------------------------------------------------------
# st_node <op> <sid> [step] — seed the state, or record one step_reentry (default review_tests), in the pinned
# WORKFLOW_STATE_DIR (the real tree's modules: their event path needs more than the mock carries).
st_node() {
    local hooks="$AGENTS_ROOT/hooks/workflow-state"
    command -v cygpath >/dev/null 2>&1 && hooks="$(cygpath -m "$hooks")"
    node -e '
        const [h, op, sid, step] = process.argv.slice(1);
        if (op === "seed") require(h + "/state-io").markStep(sid, "clarify_intent", "in_progress");
        else require(h + "/reentry").recordStepReentry(sid, step, { cause: "reset", triggerId: "reentry-" + step, origin: "fixture" });
    ' "$hooks" "$1" "$2" "${3:-review_tests}"
}
{
    FMT="test-review"
    mk_loop_env
    SIDL="loop$MOCK_SEQ"
    OLD_TEXT="$L_TEXT"
    NEW_TEXT="the follow-up round finds a different unresolved concern"
    st_node seed "$SIDL"

    mk_reviewer "$(needs_revision "$OLD_TEXT")"
    run_loop "$FMT" "$SIDL" 1 0 1
    FIRST_RC="$LOOP_RC"
    assert_eq "11: the first cycle ends non-approved (precondition)" "1" "$FIRST_RC"
    assert_eq "11: the first cycle produced its terminal artifact" \
        "present" "$(file_state "$(json_file "$LPLANS" "$SIDL" "$FMT")")"

    # What happens between cycles: the step re-enters (the round file no longer decides the round).
    st_node reentry "$SIDL"

    mk_reviewer "$(needs_revision "$NEW_TEXT")"
    run_loop "$FMT" "$SIDL" 1 0 1
    LED="$(ledger_file "$LPLANS" "$SIDL" "$FMT")"
    CYC="$(cycle_file "$LPLANS" "$SIDL" "$FMT" 1)"

    assert_eq "11: both cycles reach the same verdict" \
        "first=1 second=1" "first=$FIRST_RC second=$LOOP_RC"
    # #3267 S11: the ledger is carried over into the new cycle, not archived.
    assert_eq "11: the previous cycle is carried over, not archived (#3267)" \
        "missing" "$(file_state "$CYC")"
    assert_contains "11: the live ledger still holds the previous cycle's concern (#3267)" \
        "$OLD_TEXT" "$(json_of "$LED")"
    assert_contains "11: the carried-over ledger's header advanced to cycle=2 (#3267)" \
        "|cycle=2" "$(head -n1 "$LED" 2>/dev/null)"
    # Composite: an empty stderr must not read as "nothing was discarded".
    ADMITTED=no; printf '%s' "$(json_of "$LED")" | grep -Fq -- "$NEW_TEXT" && ADMITTED=yes
    DISCARDED=no
    grep -Fq -- "discarded new concern IDs" "$LOOP_ERR" 2>/dev/null && DISCARDED=yes
    assert_eq "11: round 1 of the new cycle admits the new concern" \
        "admitted=yes discarded=no" "admitted=$ADMITTED discarded=$DISCARDED"
    assert_contains "11: the second cycle's artifact names the new concern" \
        "$NEW_TEXT" "$(json_of "$(json_file "$LPLANS" "$SIDL" "$FMT")")"
}
case_end
