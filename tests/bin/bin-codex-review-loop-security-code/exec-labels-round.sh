# tests/bin/bin-codex-review-loop-security-code/exec-labels-round.sh
# Tests: bin/run-codex-review-loop
# Tags: concern-ledger, review-code, exec-label, stdout-contract, TL2, scope:common
# Sourced by the -producers-3 entrypoint after _exec-labels-lib.sh.

# ---------------------------------------------------------------------------
# L4. The loop's stdout still carries the reviewer's own text (containment, not
#     byte equality: the loop adds a verdict, but may drop nothing).
# ---------------------------------------------------------------------------
{
    LW=$(lwork)
    new_env
    mk_body "$LW/body.txt" "$LLINE"
    RL_CODEX_BODY="$LW/body.txt"
    run_loop
    DIRECT_OUT="$(run_codex_direct)"

    assert_contains "L4: the comparison baseline is a real review" \
        "## Codex Review: PERFORMED" "$DIRECT_OUT"
    assert_contains_block "L4: every line the reviewer printed reaches the caller" \
        "$DIRECT_OUT" "$LAST_OUT"
    assert_contains "L4: including the concern it raised" "$LTEXT" "$LAST_OUT"
    NS_STATE=absent
    printf '%s' "$LAST_OUT" | grep -Fq -- "NOT-STAGED" && NS_STATE=printed
    OUT_STATE=empty
    [ -n "$(trim "$LAST_OUT")" ] && OUT_STATE=present
    assert_eq "L4: a resolvable session prints output and no NOT-STAGED notice" \
        "stdout=present notice=absent" "stdout=$OUT_STATE notice=$NS_STATE"
    assert_eq "L4: an unresolved HIGH at round 1 is a revision request, not an error" \
        "1" "$LAST_RC"
}

# L5. The round the loop opens: nothing else opens one, so the loop alone decides
#     the number both producers share.
{
    LW=$(lwork)
    new_env
    mk_body "$LW/body.txt" "$LLINE"
    RL_CODEX_BODY="$LW/body.txt"
    run_loop
    assert_eq "L5a: the ledger is persisted without any external round opener" \
        "present" "$(file_state "$(ledger_file "$PLANS" "$SID")")"
    assert_eq "L5a: the round-number file is created at 1" \
        "1" "$(trim "$(cat "$(round_file "$PLANS" "$SID")" 2>/dev/null || true)")"
    assert_eq "L5a: the delta is staged under round 1" \
        "present" "$(file_state "$(delta_file "$PLANS" "$SID" 1 review-code-codex)")"
    assert_match "L5a: the concern reached the ledger" \
        '^C[0-9]+$' "$(id_for_text "$(ledger_file "$PLANS" "$SID")" "$LTEXT")"
}

# (b) A counter left behind by a previous skill invocation is resumed, not reset.
{
    LW=$(lwork)
    new_env
    mk_body "$LW/body.txt" "$LLINE"
    RL_CODEX_BODY="$LW/body.txt"
    # #3143 S10: the review record, not the counter file, holds the previous round. Cap 3
    # keeps round 2 below the cap, so round 2 is not terminal and keeps the counter this case reads.
    RL_CAP=3
    seed_row "$SID" "$LOOP_FORMAT" 1
    run_loop
    assert_eq "L5b: a recorded round is resumed as the next one, and staged into" \
        "round=2 r2=present r3=missing" \
        "round=$(trim "$(cat "$(round_file "$PLANS" "$SID")" 2>/dev/null || true)") r2=$(file_state "$(delta_file "$PLANS" "$SID" 2 review-code-codex)") r3=$(file_state "$(delta_file "$PLANS" "$SID" 3 review-code-codex)")"
}

# (c) An explicit --round pins the round instead of reading the counter.
{
    LW=$(lwork)
    new_env
    mk_body "$LW/body.txt" "$LLINE"
    RL_CODEX_BODY="$LW/body.txt"
    run_loop --round 1
    assert_eq "L5c: an explicit --round is the round staged into" \
        "present" "$(file_state "$(delta_file "$PLANS" "$SID" 1 review-code-codex)")"
    assert_eq "L5c: and no neighbouring round is written" \
        "missing" "$(file_state "$(delta_file "$PLANS" "$SID" 2 review-code-codex)")"
}

# (d) An unwritable plans dir is announced, never silently skipped.
{
    LW=$(lwork)
    new_env
    mk_body "$LW/body.txt" "$LLINE"
    RL_CODEX_BODY="$LW/body.txt"
    : > "$LW/notadir"
    PLANS="$LW/notadir/sub"
    run_loop
    assert_eq "L5d: an unusable plans dir fails closed instead of reviewing silently" \
        "nonzero" "$(nonzero_word "$LAST_RC")"
    LD_SAID=no
    case "$LAST_OUT$LAST_ERR" in *plans*|*NOT-STAGED*|*ledger*) LD_SAID=yes ;; esac
    assert_eq "L5d: and says which resource it could not use" "yes" "$LD_SAID"
}
