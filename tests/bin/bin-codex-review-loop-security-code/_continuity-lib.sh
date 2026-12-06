# tests/bin/bin-codex-review-loop-security-code/_continuity-lib.sh
# Tests: bin/run-codex-review-loop
# Tags: concern-ledger, review-code, id-continuity, shared-ledger, TL2, scope:common
# Round drivers shared by continuity.sh and the -chain-3/-4 entrypoints; sourced
# after _lib.sh.

KPATH="bin/lib/concern-ledger.sh"
KANCHOR="cl_bind"
KCAT="correctness"
KTEXT1="cl_bind must not inherit an ID from slot position alone"
KTEXT2="binding by bucket position would re-attach C1 to an unrelated finding"
KTEXT3="the round-3 restatement is worded differently again so each ID has one text"

kwork() { mktemp -d "$TMPDIR_BASE/con-XXXXXX"; }

# complete_round <round> — the scanner half of the round as the fallback path
# performs it: the SAME loop re-entered with an explicitly empty report. Without
# it the completeness gate (correctly) refuses to let absence resolve anything.
complete_round() {
    RL_EXTRA=(--prestaged-report "$SCAN_NONE" --prestaged-producer security-scanner
              --prestaged-exec PERFORMED)
    run_loop --round "$1"
    RL_EXTRA=()
}

# k_round <workdir> <round> <ref> <text> — one full round: reviewer then scanner.
k_round() {
    mk_body "$1/b$2.txt" "$(anchored HIGH "$3" "$KPATH" "$KANCHOR" "$KCAT" "$4")"
    RL_CODEX_BODY="$1/b$2.txt"
    run_loop --round "$2"
    complete_round "$2"
}

k_env() {
    new_env
    RL_CAP=5
    RL_MAXEXT=0
    LEDGER="$(ledger_file "$PLANS" "$SID")"
}
