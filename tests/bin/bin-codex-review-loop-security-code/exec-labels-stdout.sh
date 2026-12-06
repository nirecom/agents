# tests/bin/bin-codex-review-loop-security-code/exec-labels-stdout.sh
# Tests: bin/run-codex-review-loop, bin/review-code-codex
# Tags: concern-ledger, review-code, exec-label, stdout-contract, TL2, scope:common
# Sourced by tests/bin/bin-codex-review-loop-security-code-producers-1.sh
# after _exec-labels-lib.sh. The execution-label mapping (L1-L3); the stdout
# contract and the loop-owned round are in exec-labels-round.sh.

# ---------------------------------------------------------------------------
# L1. Execution label mapping. Every row also asserts the stdout marker that
#     drives the mapping, so a mis-built fixture cannot read as a mapping result.
# ---------------------------------------------------------------------------
while IFS='|' read -r name scenario want_exec want_marker; do
    name="$(trim "$name")"; scenario="$(trim "$scenario")"
    want_exec="$(trim "$want_exec")"; want_marker="$(trim "$want_marker")"
    [ -z "$name" ] && continue
    case "$name" in \#*) continue ;; esac

    LW=$(lwork)
    new_env
    mk_body "$LW/body.txt" "$LLINE"
    RL_CODEX_BODY="$LW/body.txt"
    case "$scenario" in
        PERFORMED)    ;;
        TRUNCATED)    RL_REPO="$REPO_BIG" ;;
        BASE-SUSPECT) RL_EXTRA=(--base-state SUSPECT) ;;
        *) fail "L1: unknown scenario token '$scenario' in row $name"; continue ;;
    esac
    run_loop
    assert_contains "L1: $name — the reviewer emitted the expected label" \
        "$want_marker" "$LAST_OUT"
    assert_eq "L1: $name — staged exec label" \
        "$want_exec" "$(staging_field "$(delta_file "$PLANS" "$SID" 1 review-code-codex)" 5)"
done <<'TABLE'
performed-only     | PERFORMED    | PERFORMED | ## Codex Review: PERFORMED
truncated-scope    | TRUNCATED    | PARTIAL   | ## Codex Review Scope: TRUNCATED
base-suspect-scope | BASE-SUSPECT | PARTIAL   | ## Codex Review Scope: BASE-SUSPECT
TABLE

# L2. The two statuses that end the round instead of labelling it. On the old
#     carrier they staged ABSENT; the loop owns the round now, so an execution
#     that produced no review must leave the round unconsumed instead.
while IFS='|' read -r name scenario want_marker; do
    name="$(trim "$name")"; scenario="$(trim "$scenario")"; want_marker="$(trim "$want_marker")"
    [ -z "$name" ] && continue
    LW=$(lwork)
    new_env
    mk_body "$LW/body.txt" "$LLINE"
    RL_CODEX_BODY="$LW/body.txt"
    case "$scenario" in
        SKIPPED) RL_PATH="$NO_CODEX_PATH"
                 printf '## Codex Review: SKIPPED — codex CLI unavailable\n' > "$LW/body.txt" ;;
        FAILED)  RL_CODEX_EXIT=3
                 printf '## Codex Review: FAILED — reviewer aborted\n' > "$LW/body.txt" ;;
    esac
    run_loop
    assert_contains "L2: $name — the reviewer says why it produced no review" \
        "$want_marker" "$LAST_OUT"
    assert_eq "L2: $name — the loop reports codex-unusable rather than a verdict" "3" "$LAST_RC"
    assert_eq "L2: $name — nothing is staged and the round is given back" \
        "delta=missing counter=missing" \
        "delta=$(file_state "$(delta_file "$PLANS" "$SID" 1 review-code-codex)") counter=$(file_state "$(round_file "$PLANS" "$SID")")"
done <<'TABLE2'
codex-skipped | SKIPPED | ## Codex Review: SKIPPED
codex-failed  | FAILED  | ## Codex Review: FAILED
TABLE2

# L3. completeness = min(exec, parse): a TRUNCATED scope demotes the round even
#     though the delta itself parsed cleanly.
{
    LW=$(lwork)
    new_env
    mk_body "$LW/body.txt" "$LLINE"
    RL_CODEX_BODY="$LW/body.txt"
    RL_REPO="$REPO_BIG"
    run_loop
    DF="$(delta_file "$PLANS" "$SID" 1 review-code-codex)"
    assert_eq "L3: a well-formed delta still parses COMPLETE" "COMPLETE" "$(staging_field "$DF" 6)"
    assert_eq "L3: completeness is the min of exec and parse" "PARTIAL" "$(staging_field "$DF" 3)"
    assert_eq "L3: the staging header records the producer name" \
        "review-code-codex" "$(staging_field "$DF" 2)"
    assert_eq "L3: the staging header records the round" "1" "$(staging_field "$DF" 7)"
}
