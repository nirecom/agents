# tests/bin/bin-codex-review-loop-security-code/fail-closed.sh
# Tests: bin/run-codex-review-loop, bin/concern-ledger, bin/lib/concern-ledger.sh
# Tags: concern-ledger, fail-closed, stale-ledger, error-injection, TL2, scope:common
#
# The interesting failure is not "no ledger" but a stage or reduce that fails
# while a valid ledger from the round before is still on disk: nothing in the
# file says which round it describes. Failure is injected by shimming
# bin/concern-ledger inside a copied agents tree the loop is launched from —
# real error handling, not a stub. Sourced after _fc-lib.sh.

echo ""
echo "--- F: a stage, reduce or finalize that fails on a live ledger ---"

# ---------------------------------------------------------------------------
# F1. The reviewer half with stage refused. The loop is the caller that checks:
#     a round it could not stage may not be judged.
# ---------------------------------------------------------------------------
{
    fc_env 1
    fc_shim stage
    RL_CODEX_BODY="$(fc_body 1)"
    run_loop --round 2

    assert_eq "F1: the loop refuses to continue a round it could not stage" "4" "$LAST_RC"
    assert_contains "F1: and names the ledger it failed to write" \
        "ledger" "$LAST_ERR$LAST_OUT"
    assert_eq "F1: the previous round's ledger is left exactly as it was" \
        "unchanged" "$(fc_ledger_state)"
    assert_not_contains "F1: this round's finding is absent from it, as it must be" \
        "$FC_NEW" "$(cat "$FCLED" 2>/dev/null || true)"
    assert_eq "F1: and no artifact is written for a round that never happened" \
        "missing" "$(file_state "$(json_file "$PLANS" "$SID")")"
    assert_eq "F1: the round counter is not advanced past a round that failed" \
        "1" "$(trim "$(cat "$(round_file "$PLANS" "$SID")" 2>/dev/null || true)")"
}

# ---------------------------------------------------------------------------
# F2. The sibling operation, one line later: a reduce that fails after a
#     successful stage. The delta sits on disk unfolded (CPR-ORTH with F1).
# ---------------------------------------------------------------------------
{
    fc_env 2
    fc_shim reduce
    RL_CODEX_BODY="$(fc_body 2)"
    run_loop --round 2
    FC_DELTA="$(delta_file "$PLANS" "$SID" 2 review-code-codex)"

    assert_eq "F2: the round's delta really was staged (precondition)" \
        "present" "$(file_state "$FC_DELTA")"
    assert_contains "F2: the staged delta holds the finding this round produced" \
        "$FC_NEW" "$(cat "$FC_DELTA" 2>/dev/null || true)"
    assert_eq "F2: the loop refuses to judge a round whose fold was refused" "4" "$LAST_RC"
    assert_eq "F2: the previous round's ledger is not passed off as this round's" \
        "unchanged" "$(fc_ledger_state)"
    assert_eq "F2: and no artifact is produced from the unfolded round" \
        "missing" "$(file_state "$(json_file "$PLANS" "$SID")")"
    assert_eq "F2: the round's finding survives on disk to be folded later" \
        "present" "$(file_state "$FC_DELTA")"
}

# ---------------------------------------------------------------------------
# F3. The prestaged scanner half with stage refused. Its purpose is to end the
#     round with a verified artifact, so a stage it never checked would turn the
#     verification into a statement about the previous round.
# ---------------------------------------------------------------------------
{
    fc_env 3
    seed_row "$SID" "$LOOP_FORMAT" 2
    fc_shim stage
    fc_scan_run "$(fc_report 3)"
    FC_JSON="$(json_file "$PLANS" "$SID")"

    assert_eq "F3: a refused stage does not end the round successfully" \
        "nonzero" "$(nonzero_word "$LAST_RC")"
    assert_eq "F3: no verified artifact is produced for a round that was never staged" \
        "missing" "$(file_state "$FC_JSON")"
    assert_eq "F3: and check-finalized refuses the round the scanner never joined" \
        "1" "$(fc_check2)"
    assert_not_contains "F3: the scanner's finding is not published as verified" \
        "$FC_NEW" "$(cat "$FC_JSON" 2>/dev/null || true)"
    assert_not_contains "F3: nor is the earlier round's concern re-published as this round's" \
        "$FC_TEXT" "$(cat "$FC_JSON" 2>/dev/null || true)"
    assert_eq "F3: no delta was written for this round, which is what stage would have done" \
        "missing" "$(file_state "$(delta_file "$PLANS" "$SID" 2 security-scanner)")"
    assert_eq "F3: the seeded ledger is untouched" "unchanged" "$(fc_ledger_state)"
}

# ---------------------------------------------------------------------------
# F4. Same entry point, reduce refused. Here the delta IS on disk, so the loss
#     is purely the fold — and a finalize that followed would read the pre-fold
#     file.
# ---------------------------------------------------------------------------
{
    fc_env 4
    # The scanner JOINs the round the reviewer pass opened, so the record holds round 2.
    seed_row "$SID" "$LOOP_FORMAT" 2
    fc_shim reduce
    fc_scan_run "$(fc_report 4)"
    FC_JSON4="$(json_file "$PLANS" "$SID")"
    FC_SDELTA="$(delta_file "$PLANS" "$SID" 2 security-scanner)"

    assert_eq "F4: a refused reduce does not end the round successfully" \
        "nonzero" "$(nonzero_word "$LAST_RC")"
    assert_eq "F4: the previous round's artifact is not refreshed to look like this round's" \
        "missing" "$(file_state "$FC_JSON4")"
    assert_not_contains "F4: and no tally is published for a round that was never folded" \
        "UNRESOLVED=" "$LAST_OUT"
    FC_SAID=no
    case "$LAST_OUT$LAST_ERR" in *reduce*|*ledger*|*NOT-STAGED*) FC_SAID=yes ;; esac
    assert_eq "F4: the loop names the refusal instead of ending quietly" "yes" "$FC_SAID"
    assert_eq "F4: the delta was staged, so the finding did reach disk" \
        "present" "$(file_state "$FC_SDELTA")"
    assert_contains "F4: and the delta still holds it after the failed round" \
        "$FC_NEW" "$(cat "$FC_SDELTA" 2>/dev/null || true)"
    assert_eq "F4: check-finalized still refuses the unfolded round" "1" "$(fc_check2)"
}

# ---------------------------------------------------------------------------
# F5. The finalize itself refused. This is the operation the chain does check,
#     and the dedicated exit code is what makes the refusal legible.
# ---------------------------------------------------------------------------
{
    fc_env 5
    fc_shim none
    RL_CODEX_BODY="$(fc_body 5)"
    run_loop --round 2
    assert_eq "F5: with a working CLI the round is staged (precondition)" \
        "present" "$(file_state "$(delta_file "$PLANS" "$SID" 2 review-code-codex)")"

    fc_shim finalize
    fc_scan_run "$(fc_report 5)"

    assert_eq "F5: a refused finalize ends the round with the dedicated exit 7" "7" "$LAST_RC"
    assert_eq "F5: and no artifact is left behind to be mistaken for one" \
        "missing" "$(file_state "$(json_file "$PLANS" "$SID")")"
    FC_F5=no
    case "$LAST_OUT$LAST_ERR" in *finalize*|*FINALIZE*) FC_F5=yes ;; esac
    assert_eq "F5: the failure is named rather than implied by the exit code alone" "yes" "$FC_F5"
    assert_eq "F5: the round's delta survives the failed finalize" \
        "present" "$(file_state "$(delta_file "$PLANS" "$SID" 2 security-scanner)")"
    assert_eq "F5: and check-finalized refuses the round that was never finalized" \
        "1" "$(fc_check2)"
}
