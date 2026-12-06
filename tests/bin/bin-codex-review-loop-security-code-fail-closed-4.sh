#!/usr/bin/env bash
# tests/bin/bin-codex-review-loop-security-code-fail-closed-4.sh
# Tests: bin/run-codex-review-loop, bin/review-code-codex, bin/concern-ledger, bin/lib/concern-ledger.sh, bin/lib/codex-review-loop/format-params.sh, bin/lib/codex-review-loop/ref-kind-input.sh, agents/security-scanner.md
# Tags: concern-ledger, review-code, security-code, shared-ledger, exec-label, TL2, scope:common, pwsh-not-required, split-group
# Shared code-review ledger chain: an incomplete reviewer round is never credited.
# TL3 gap: the real codex CLI wording, the SKILL.md text, the security-scanner
# subagent (replayed as its report). Mitigation: a manual /review-code-security run.
set -uo pipefail

AGENTS_ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
SUITE_DIR="$(cd "$(dirname "$0")" && pwd)/bin-codex-review-loop-security-code"
SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
. "$AGENTS_ROOT/tests/lib/harness.sh" || exit 1

. "$SUITE_DIR/_lib.sh" || exit 1
sc_require "$SUITE_DIR/_fc-lib.sh"
. "$SUITE_DIR/_fc-lib.sh"
sc_require "$SUITE_DIR/_cfb-lib.sh"
. "$SUITE_DIR/_cfb-lib.sh"

case_begin "fail-closed-4" "bin/run-codex-review-loop"

echo ""
echo "--- E: an incomplete reviewer round on the security-code chain ---"

# ---------------------------------------------------------------------------
# E4. Existence is not completeness: a SKIPPED reviewer, a delta carried over
#     from the round before, and a file another producer wrote all put a file
#     on disk. A scanner-only round does close (single-primary+fallback), so
#     what must hold is narrower — none of the four may be recorded as the
#     reviewer's completed review, nor resolve a concern on its strength.
# ---------------------------------------------------------------------------

# e4_codex_state — the completeness the published round credits
# review-code-codex with, or the word for a round that never listed it.
e4_codex_state() {
    local j
    j="$(cfb_json)"
    [ -f "$j" ] || { printf 'no-artifact'; return; }
    if ! grep -Fq '"name": "review-code-codex"' "$j"; then printf 'absent-from-round'; return; fi
    grep -F '"name": "review-code-codex"' "$j" \
        | sed -n 's/.*"completeness": "\([A-Z-]*\)".*/\1/p' | head -n 1
}

# cfb_resolved_count — entries the ledger now calls resolved.
cfb_resolved_count() {
    local f
    f="$(ledger_file "$PLANS" "$SID")"
    if [ ! -f "$f" ]; then printf 'no-ledger'; return; fi
    grep -c '|resolved|' "$f" 2>/dev/null || true
}

while IFS='|' read -r E4_TAG E4_CODEX E4_EXTRA E4_WHY; do
    case "$E4_TAG" in ''|\#*) continue ;; esac

    cfb_env "4$E4_TAG"
    fc_shim none
    cfb_body "4$E4_TAG"
    E4_ROUND=1
    E4_DELTA="$(delta_file "$PLANS" "$SID" 1 review-code-codex)"

    case "$E4_TAG" in
        a) : ;;
        b) printf '## Codex Review: SKIPPED\n' > "$TMPDIR_BASE/cfb-e4-$E4_TAG.txt"
           bash "$CLI" stage --plans-dir "$PLANS" \
               --session-id "$SID" --format "$LEDGER_FORMAT" --round 1 \
               --producer review-code-codex --exec SKIPPED \
               --from-report "$TMPDIR_BASE/cfb-e4-$E4_TAG.txt" >/dev/null 2>&1 || true ;;
        c) RL_CODEX_BODY="$CFB_BODY"
           run_loop --round 1
           cp "$E4_DELTA" "$(delta_file "$PLANS" "$SID" 2 review-code-codex)"
           # #3143 S10: the scanner JOINs round 2 only once the record holds it.
           seed_row "$SID" "$LOOP_FORMAT" 2
           E4_ROUND=2 ;;
        d) RL_CODEX_BODY="$CFB_BODY"
           run_loop --round 1
           sed -i 's/^#producer|review-code-codex|/#producer|review-code-other|/' "$E4_DELTA" ;;
    esac

    cfb_scan "$E4_ROUND" "$CFB_REPORT"
    E4_JSON="$(cat "$(cfb_json)" 2>/dev/null || true)"

    assert_eq "E4 ($E4_TAG): $E4_WHY" "nonzero" "$(nonzero_word "$LAST_RC")"
    assert_contains "E4 ($E4_TAG): so the round it publishes is marked unconverged" \
        '"converged": false' "$E4_JSON"
    assert_eq "E4 ($E4_TAG): and the reviewer is not credited with a complete review of it" \
        "$E4_CODEX" "$(e4_codex_state)"
    [ "$E4_EXTRA" = "-" ] || assert_contains "E4 ($E4_TAG): the round records what really joined it" \
        "$E4_EXTRA" "$E4_JSON"
    assert_not_contains "E4 ($E4_TAG): no APPROVED verdict is printed for it" "APPROVED" "$LAST_OUT"
    assert_eq "E4 ($E4_TAG): and nothing is resolved on the strength of a review that did not happen" \
        "0" "$(cfb_resolved_count)"
done <<'INCOMPLETE'
a|absent-from-round|-|a round whose reviewer never staged is not the review it claims
b|ABSENT|-|a SKIPPED reviewer staged a delta but no review
c|absent-from-round|"flags": "stale"|last round's delta does not answer for this round
d|absent-from-round|"name": "review-code-other"|a delta another producer wrote is not this producer's
INCOMPLETE
case_end

sc_finish
