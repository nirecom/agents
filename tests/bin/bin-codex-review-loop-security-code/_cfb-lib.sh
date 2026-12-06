# tests/bin/bin-codex-review-loop-security-code/_cfb-lib.sh
# Tests: bin/run-codex-review-loop
# Tags: concern-ledger, review-code-security, fail-closed, full-chain, TL2, scope:common
# Shared by chain-failure-branches.sh and the -fail-closed-4/-5 entrypoints;
# sourced after _fc-lib.sh, whose FC_ROOT shimmed tree these helpers drive.

CFB_CODEX="the failure branch must not be reported as a completed review"
CFB_SCAN="the scanner finding that the failed round still owes the author"

# cfb_env <n> — a fresh, empty plans dir: the state a real round 1 starts from.
# Rebinds PLANS/SID so the parent's run_loop drives this fixture through FC_ROOT.
cfb_env() {
    SID="cfb$1"
    PLANS="$TMPDIR_BASE/cfb-plans-$1"
    export WORKFLOW_STATE_DIR="$TMPDIR_BASE/cfb-workflow-$1"
    export WORKFLOW_PLANS_DIR="$PLANS"
    rm -rf "$PLANS" "$WORKFLOW_STATE_DIR"
    mkdir -p "$PLANS/workflow-state" "$WORKFLOW_STATE_DIR"
    printf 'none\n' > "$PLANS/tradeoffs.md"
    RL_REPO="$REPO"; RL_PATH="$FULL_PATH"; RL_ROOT="$FC_ROOT"
    RL_CODEX_BODY="$NONE_BODY"; RL_CODEX_EXIT=0
    RL_EXT_USED=0; RL_CAP=4; RL_MAXEXT=0; RL_EXTRA=()
}
cfb_json() { json_file "$PLANS" "$SID"; }
cfb_check() {
    bash "$CLI" check-finalized --plans-dir "$PLANS" \
        --session-id "$SID" --format "$LEDGER_FORMAT" --round "$1" >/dev/null 2>&1
    printf '%s' "$?"
}
cfb_body() {
    CFB_BODY="$TMPDIR_BASE/cfb-body-$1.txt"
    mk_body "$CFB_BODY" "$(anchored HIGH - "bin/retry.sh" "retry_once" "correctness" "$CFB_CODEX")"
    CFB_REPORT="$TMPDIR_BASE/cfb-report-$1.txt"
    mk_report "$CFB_REPORT" "$(anchored HIGH - "bin/auth.sh" "issue_token" "security" "$CFB_SCAN")"
}
# cfb_scan <round> <report> — the scanner half, which is also the step that ends
# the round: the same loop re-entered with the report already produced.
cfb_scan() {
    RL_EXTRA=(--prestaged-report "$2" --prestaged-producer security-scanner
              --prestaged-exec PERFORMED)
    run_loop --round "$1"
    RL_EXTRA=()
}
