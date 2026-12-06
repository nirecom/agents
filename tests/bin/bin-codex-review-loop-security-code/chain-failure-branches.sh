# tests/bin/bin-codex-review-loop-security-code/chain-failure-branches.sh
# Tests: bin/run-codex-review-loop, bin/concern-ledger
# Tags: concern-ledger, review-code-security, fail-closed, full-chain, TL2, scope:common
# Sourced after _fc-lib.sh and _cfb-lib.sh. full-chain-integration.sh proves the
# chain agrees when nothing goes wrong; this file and the -fail-closed-4/-5
# entrypoints cover the branches where one ledger call refuses and the caller must
# NOT be told the review is complete — legible from exit status and stdout alone.

echo ""
echo "--- E: the failure branches of the security-code chain ---"

# ---------------------------------------------------------------------------
# E1. The finalize branch, driven end to end. This is the refusal the chain is
#     built to make, so it establishes the shape E2/E4 are measured against.
# ---------------------------------------------------------------------------
{
    cfb_env 1
    fc_shim none
    cfb_body 1
    RL_CODEX_BODY="$CFB_BODY"
    run_loop --round 1
    assert_contains "E1: the loop reached the codex producer" \
        "## Codex Review: PERFORMED" "$LAST_OUT"
    assert_eq "E1: whose delta joined the round the loop opened" \
        "present" "$(file_state "$(delta_file "$PLANS" "$SID" 1 review-code-codex)")"

    fc_shim finalize
    cfb_scan 1 "$CFB_REPORT"

    assert_eq "E1: a refused finalize ends the round with the dedicated exit 7" "7" "$LAST_RC"
    CFB_SAID=no
    case "$LAST_OUT$LAST_ERR" in *FINALIZE*|*finalize*) CFB_SAID=yes ;; esac
    assert_eq "E1: and says so rather than claiming a verified close" "yes" "$CFB_SAID"
    assert_not_contains "E1: no APPROVED verdict is printed alongside it" "APPROVED" "$LAST_OUT"
    assert_eq "E1: no artifact is left behind to be mistaken for a finalized round" \
        "missing" "$(file_state "$(cfb_json)")"
    assert_eq "E1: and check-finalized refuses the round the chain could not end" \
        "1" "$(cfb_check 1)"
    assert_eq "E1: both producers' deltas survive the failed close" \
        "codex=present scanner=present" \
        "codex=$(file_state "$(delta_file "$PLANS" "$SID" 1 review-code-codex)") scanner=$(file_state "$(delta_file "$PLANS" "$SID" 1 security-scanner)")"

    fc_shim none
    cfb_scan 1 "$CFB_REPORT"
    assert_eq "E1: re-running the same step after the failure clears it" \
        "not-7" "$(if [ "$LAST_RC" -eq 7 ]; then printf '7'; else printf 'not-7'; fi)"
    assert_eq "E1: the recovered artifact answers for the round" "0" "$(cfb_check 1)"
    E1_JSON="$(cat "$(cfb_json)" 2>/dev/null || true)"
    assert_contains "E1: carrying the reviewer's concern" "$CFB_CODEX" "$E1_JSON"
    assert_contains "E1: and the scanner's, so neither producer was lost" "$CFB_SCAN" "$E1_JSON"
}

# ---------------------------------------------------------------------------
# E2. The stage branch at the reviewer step. Under single-primary+fallback the
#     scanner alone may still close the round, so the refusal is no longer "no
#     round at all" — it is that the round it does publish must never be
#     readable as the review the producer that could not stage would have given.
# ---------------------------------------------------------------------------
{
    cfb_env 2
    fc_shim none
    cfb_body 2

    fc_shim stage
    RL_CODEX_BODY="$CFB_BODY"
    run_loop --round 1

    assert_eq "E2: a reviewer that could not stage stops the round" "4" "$LAST_RC"
    assert_contains "E2: the reviewer's own output still reaches the author" \
        "## Codex Review: PERFORMED" "$LAST_OUT"
    assert_eq "E2: no delta was written for the producer that could not stage" \
        "missing" "$(file_state "$(delta_file "$PLANS" "$SID" 1 review-code-codex)")"

    # The scanner half then runs with a healthy CLI: nothing is injected twice,
    # and a round that lost a producer must still not close as verified.
    fc_shim none
    cfb_scan 1 "$CFB_REPORT"
    E2_JSON="$(cat "$(cfb_json)" 2>/dev/null || true)"
    assert_eq "E2: a round that lost a producer is not closed as verified" \
        "nonzero" "$(nonzero_word "$LAST_RC")"
    assert_contains "E2: the round it does publish is marked unconverged" \
        '"converged": false' "$E2_JSON"
    assert_not_contains "E2: and credits no review to the producer that could not stage" \
        "review-code-codex" "$E2_JSON"
    assert_not_contains "E2: so the concern that never reached the ledger is not published as reviewed" \
        "$CFB_CODEX" "$E2_JSON"
}
