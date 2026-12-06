#!/usr/bin/env bash
# tests/bin/bin-codex-review-loop-security-code-chain-3.sh
# Tests: bin/run-codex-review-loop, bin/review-code-codex, bin/concern-ledger, bin/lib/concern-ledger.sh, bin/lib/codex-review-loop/format-params.sh, bin/lib/codex-review-loop/ref-kind-input.sh, agents/security-scanner.md
# Tags: concern-ledger, review-code, security-code, shared-ledger, exec-label, TL2, scope:common, pwsh-not-required, split-group
# Shared code-review ledger chain: a verbatim restatement binds to the same ID.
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

case_begin "chain-3" "bin/run-codex-review-loop"

echo ""
echo "--- K: ID continuity, verbatim restatement ---"

# ---------------------------------------------------------------------------
# K7b. Verbatim-identical text binds with no reference ID at all.
# ---------------------------------------------------------------------------
{
    KW=$(kwork)
    k_env
    k_round "$KW" 1 - "$KTEXT1"
    ID1="$(id_for_text "$LEDGER" "$KTEXT1")"
    assert_match "K7b: round 1 mints an ID (precondition)" '^C[0-9]+$' "$ID1"

    k_round "$KW" 2 - "$KTEXT1"

    assert_eq "K7b: a verbatim restatement binds to the same ID without a ref" \
        "same" "$(id_is "$LEDGER" "$KTEXT1" "$ID1")"
    assert_eq "K7b: no duplicate entry is created" "1" "$(entry_count "$LEDGER")"
    assert_eq "K7b: the entry is not marked ambiguous when it bound cleanly" \
        "absent" "$(flag_state "$LEDGER" "$ID1" ambiguous)"
}
case_end

sc_finish
