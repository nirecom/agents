#!/usr/bin/env bash
# tests/bin/bin-codex-review-loop-security-code-chain-4.sh
# Tests: bin/run-codex-review-loop, bin/review-code-codex, bin/concern-ledger, bin/lib/concern-ledger.sh, bin/lib/codex-review-loop/format-params.sh, bin/lib/codex-review-loop/ref-kind-input.sh, agents/security-scanner.md
# Tags: concern-ledger, review-code, security-code, shared-ledger, exec-label, TL2, scope:common, pwsh-not-required, split-group
# Shared code-review ledger chain: an unbound rewording splits, the next ref repairs it.
# TL3 gap: the real codex CLI wording, the SKILL.md text, the security-scanner
# subagent (replayed as its report). Mitigation: a manual /review-code-security run.
set -uo pipefail

AGENTS_ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
SUITE_DIR="$(cd "$(dirname "$0")" && pwd)/bin-codex-review-loop-security-code"
SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
. "$AGENTS_ROOT/tests/lib/harness.sh" || exit 1

. "$SUITE_DIR/_lib.sh" || exit 1
sc_require "$SUITE_DIR/_continuity-lib.sh"
. "$SUITE_DIR/_continuity-lib.sh"

case_begin "chain-4" "bin/run-codex-review-loop"

echo ""
echo "--- K: ID continuity, split and repair ---"

# ---------------------------------------------------------------------------
# K7c/K7d. No reference ID and reworded text: the same anchor triple must NOT
# hand the old ID over (the positional-inheritance ban), and the next round's
# reference ID must repair the split.
# ---------------------------------------------------------------------------
{
    KW=$(kwork)
    k_env
    k_round "$KW" 1 - "$KTEXT1"
    ID1="$(id_for_text "$LEDGER" "$KTEXT1")"
    assert_match "K7c: round 1 mints an ID (precondition)" '^C[0-9]+$' "$ID1"

    k_round "$KW" 2 - "$KTEXT2"

    ID2="$(id_for_text "$LEDGER" "$KTEXT2")"
    assert_eq "K7c: a same-slot line with no ref and new text gets a NEW ID" \
        "new" "$(id_class "$ID2" "$ID1")"
    assert_eq "K7c: the old entry is not resolved by the unbound line" \
        "open" "$(entry_field "$LEDGER" "$ID1" $F_STATE)"
    assert_eq "K7c: the old entry is flagged ambiguous instead" \
        "has" "$(flag_state "$LEDGER" "$ID1" ambiguous)"
    assert_eq "K7c: both entries are present after the split" "2" "$(entry_count "$LEDGER")"

    # (d) Round 3 declares the reference ID: the binding is repaired. A third
    # wording keeps one text per entry, so the lookup below is unambiguous.
    k_round "$KW" 3 "$ID1" "$KTEXT3"

    assert_eq "K7d: the declared reference ID binds the reworded concern back" \
        "same" "$(id_is "$LEDGER" "$KTEXT3" "$ID1")"
    assert_eq "K7d: the ambiguity flag is cleared once the binding is declared" \
        "absent" "$(flag_state "$LEDGER" "$ID1" ambiguous)"
    assert_eq "K7d: the duplicate minted in round 2 resolves" \
        "resolved" "$(entry_field "$LEDGER" "$ID2" $F_STATE)"
    assert_eq "K7d: no ID is reused or dropped from the ledger" \
        "2" "$(entry_count "$LEDGER")"
}
case_end

sc_finish
