# tests/bin/feature-2068-round-counter-ssot/counter-ownership.sh
# Tests: bin/run-codex-review-loop, skills/make-detail-plan/scripts/run-codex-review-loop.sh
# Tags: codex-review-loop, round-counter, ssot, TL2, scope:issue-specific
# Sourced by tests/bin/feature-2068-round-counter-ssot.sh, whose ROOT fixture,
# reviewer stub and rcs_* helpers are reused.
#
# Ownership is only observable over a whole loop — one call cannot show whether
# the number was allocated once or twice. Each case drives the real stage wrapper
# repeatedly and reads the counter, the rounds the reviewer was handed, and the
# delta names together: three views that must agree.

echo ""
echo "--- ssot-A: who owns the round number, over a whole loop ---"

rcs_entries() { grep -cE '^C[0-9]+\|' "$1" 2>/dev/null || printf '0'; }
rcs_ids()     { grep -oE '^C[0-9]+' "$1" 2>/dev/null | tr '\n' ' ' | sed 's/ *$//'; }

# rcs_state seed|reentry — seed the workflow state, or record one detail step_reentry
# (#3143: what opens a new review cycle), in the pinned WORKFLOW_STATE_DIR.
rcs_state() {
    local hooks="$AGENTS_ROOT/hooks/workflow-state"
    command -v cygpath >/dev/null 2>&1 && hooks="$(cygpath -m "$hooks")"
    node -e '
        const [h, op, sid] = process.argv.slice(1);
        if (op === "seed") require(h + "/state-io").markStep(sid, "clarify_intent", "in_progress");
        else require(h + "/reentry").recordStepReentry(sid, "detail", { cause: "reset", triggerId: "rcs-" + sid, origin: "fixture" });
    ' "$hooks" "$1" "$RCS_SID"
}

# ---------------------------------------------------------------------------
# A1. Both real rounds of the cap-2 budget through the stage wrapper. The stage
#     wrapper is the path a skill takes, so running it (rather than the shared
#     wrapper directly) also proves the delegation still works. There is no
#     extension round any more (#3143): round 2 is the last one.
# ---------------------------------------------------------------------------
{
    rcs_env own
    rcs_state seed
    LEDGER="$(clf_ledger_path "$RCS_P" "$RCS_SID" "$FORMAT")"

    rcs_stage
    assert_eq "A1: round 1 continues" "1" "$RCS_RC"
    assert_eq "A1: and the shared wrapper records the round it allocated" \
        "1" "$(clf_read "$(rcs_counter)")"

    rcs_stage
    assert_eq "A1: round 2 is the cap and ends with the HIGH concern unresolved" "6" "$RCS_RC"

    # The three views of the same allocation.
    assert_eq "A1: the reviewer saw each round exactly once, in order" \
        "1 2" "$(rcs_rounds_seen)"
    assert_eq "A1: and every round left a delta of its own, none overwritten" \
        "1 2" "$(rcs_delta_rounds)"
    assert_eq "A1: the concern kept its identity across both rounds" \
        "1" "$(rcs_entries "$LEDGER")"
    assert_eq "A1: and was never renumbered off C1" "C1" "$(rcs_ids "$LEDGER")"
}

# ---------------------------------------------------------------------------
# A2. What the terminal leaves behind. The counter is deleted, and the final
#     round survives in last-round.txt because the orchestrator names the
#     terminal RAW from it. The review record, not the deleted counter, decides
#     the next round: only a step reentry opens a fresh cycle (#3143 S10).
# ---------------------------------------------------------------------------
{
    assert_eq "A2: the terminal retires the counter" "missing" "$(clf_file_state "$(rcs_counter)")"
    assert_eq "A2: and records the round the loop ended on" "2" "$(clf_read "$(rcs_last)")"

    # The shared wrapper directly: the stage wrapper's terminal guard (exit 8 on
    # unchanged input) would answer first and hide the round derivation.
    : > "$RCS_LOG"
    rcs_direct
    assert_eq "A2: without a reentry the deleted counter does not reopen the budget" \
        "2" "$RCS_RC"
    assert_eq "A2: and no reviewer was started past the cap" "" "$(rcs_rounds_seen)"

    rcs_state reentry
    rcs_direct
    assert_eq "A2: a step reentry starts the reviewer at round 1 again" \
        "1" "$(rcs_rounds_seen)"
    assert_eq "A2: so the cap is judged against the new cycle's rounds" \
        "1" "$(clf_read "$(rcs_counter)")"
}

# ---------------------------------------------------------------------------
# A3. Auto-numbering is the default. --round is optional now: with no counter on
#     disk the first round is 1, and the wrapper — not its caller — decides.
# ---------------------------------------------------------------------------
{
    rcs_env auto
    rcs_direct
    assert_eq "A3: the wrapper allocates round 1 with no --round given at all" \
        "1" "$(rcs_rounds_seen)"
    assert_eq "A3: and publishes it as the recorded counter" "1" "$(clf_read "$(rcs_counter)")"
    assert_eq "A3: the round it allocated is the round the delta is named for" \
        "1" "$(rcs_delta_rounds)"
    assert_eq "A3: with no complaint about a missing argument" "1" "$RCS_RC"
}
