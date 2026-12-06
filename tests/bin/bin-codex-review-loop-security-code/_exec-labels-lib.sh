# tests/bin/bin-codex-review-loop-security-code/_exec-labels-lib.sh
# Tests: bin/run-codex-review-loop
# Tags: concern-ledger, review-code, exec-label, stdout-contract, TL2, scope:common
# Shared by the exec-labels-stdout.sh and exec-labels-round.sh fragments;
# sourced by the -producers-1/-3 entrypoints after _lib.sh.

echo ""
echo "--- L: exec labels, verbatim stdout, loop-owned round ---"

LPATH="bin/run-codex-review-loop"
LANCHOR="resolve_round"
LCAT="correctness"
LTEXT="the loop must stage the delta for the round it opened itself"
LLINE="$(anchored HIGH - "$LPATH" "$LANCHOR" "$LCAT" "$LTEXT")"

lwork() { mktemp -d "$TMPDIR_BASE/lab-XXXXXX"; }
