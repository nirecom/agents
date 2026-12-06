# tests/bin/bin-codex-review-loop-security-code/continuity.sh
# Tests: bin/run-codex-review-loop, bin/concern-ledger, bin/review-loop-summarize-concerns
# Tags: concern-ledger, review-code, id-continuity, shared-ledger, TL2, scope:common
# Sourced by tests/bin/bin-codex-review-loop-security-code-chain-2.sh after
# _continuity-lib.sh: ID continuity across rounds driven end-to-end through the
# loop, plus re-reading the persisted ledger from an unrelated session.

echo ""
echo "--- K: ID continuity across rounds, cross-session re-read ---"

# ---------------------------------------------------------------------------
# K7a. A declared reference ID survives a complete rewording of the text.
# ---------------------------------------------------------------------------
{
    KW=$(kwork)
    k_env
    k_round "$KW" 1 - "$KTEXT1"
    ID1="$(id_for_text "$LEDGER" "$KTEXT1")"
    assert_match "K7a: round 1 mints an ID (precondition)" '^C[0-9]+$' "$ID1"

    k_round "$KW" 2 "$ID1" "$KTEXT2"

    assert_eq "K7a: the reworded concern keeps its reference ID" \
        "same" "$(id_is "$LEDGER" "$KTEXT2" "$ID1")"
    assert_eq "K7a: no second entry is minted for the same concern" \
        "1" "$(entry_count "$LEDGER")"
    assert_eq "K7a: the entry stays open across the rounds" \
        "open" "$(entry_field "$LEDGER" "$ID1" $F_STATE)"
    assert_eq "K7a: FIRST_ROUND still points at the first sighting" \
        "1" "$(entry_field "$LEDGER" "$ID1" $F_FIRST)"
    assert_eq "K7a: LAST_ROUND advances to the current round" \
        "2" "$(entry_field "$LEDGER" "$ID1" $F_LAST)"

    # K8. Another session, sharing only the file, can render the ledger.
    SUMMARY="$(cd "$TMPDIR_BASE" && env -u PLANS_DIR -u SESSION_ID \
        -u CLAUDE_CODE_SESSION_ID -u CONCERN_LEDGER_ROUND HOME="$TMPDIR_BASE" \
        bash "$SUMMARIZE" --ledger "$LEDGER" --budget-remaining 0 2>/dev/null || true)"
    assert_contains "K8: a fresh session renders the persisted ledger" "$ID1" "$SUMMARY"
    assert_contains "K8: the rendered summary carries the concern text" "$KTEXT2" "$SUMMARY"
    assert_not_contains "K8: the ledger is not reported as unavailable" \
        "concern ledger not available" "$SUMMARY"

    # K9. The counter and the ledger are two artifacts of one continuity: the
    # round numbers the ledger recorded must be the ones the loop counted. Read
    # off the same two rounds as K7a; K8 above only reads.
    assert_eq "K9: the round counter agrees with the last round the ledger saw" \
        "counter=2 last=2" \
        "counter=$(trim "$(cat "$(round_file "$PLANS" "$SID")" 2>/dev/null || true)") last=$(entry_field "$LEDGER" "$ID1" $F_LAST)"
    assert_eq "K9: each round left one codex delta behind" \
        "r1=present r2=present" \
        "r1=$(file_state "$(delta_file "$PLANS" "$SID" 1 review-code-codex)") r2=$(file_state "$(delta_file "$PLANS" "$SID" 2 review-code-codex)")"
    assert_eq "K9: and one scanner delta per round beside it" \
        "r1=present r2=present" \
        "r1=$(file_state "$(delta_file "$PLANS" "$SID" 1 security-scanner)") r2=$(file_state "$(delta_file "$PLANS" "$SID" 2 security-scanner)")"
    assert_eq "K9: no round 3 artifact was created by a two-round review" \
        "missing" "$(file_state "$(delta_file "$PLANS" "$SID" 3 review-code-codex)")"
}
