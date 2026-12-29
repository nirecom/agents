#!/usr/bin/env bash
# Tests: bin/lib/review-code-codex/input-out.sh, bin/lib/codex-review-loop/baseline-pass.sh
# Tags: TL2, scope:issue-specific, issue-2929, review-baseline, security-code, cc-fallback, delta-review, dropped-pending, pwsh-not-required
# #2929 security review C2/C3: the scanner's FALLBACK_INPUT names what the budget left out and makes the round
# PARTIAL, so a concern on an unsent path is never closed by silence.
# The REAL loop and review-code-codex run; only the codex CLI is a mock.
# Several groups, only a file over the limit, no codex CLI and an empty input:feature-2929-security-code-scanner-groups.sh.
# Same paths as the codex round: feature-2929-security-code-input-parity.sh.
# Withheld paths of the loop's input: feature-2929-security-code-baseline.sh.
# TL3 gap: no real codex model and no real security-scanner subagent (its report is a fixture file).
set -uo pipefail

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
AGENTS_ROOT="$SCRIPT_CHECKOUT_ROOT"
SUITE_DIR="$AGENTS_ROOT/tests/bin/bin-codex-review-loop-security-code"
# shellcheck source=../lib/harness.sh
. "$AGENTS_ROOT/tests/lib/harness.sh" || exit 1
# shellcheck source=bin-codex-review-loop-security-code/_lib.sh
. "$SUITE_DIR/_lib.sh" || exit 1
harness_isolate "$TMPDIR_BASE/iso"
# shellcheck source=bin-codex-review-loop-security-code/_baseline-lib.sh
. "$SUITE_DIR/_baseline-lib.sh" || exit 1

SCAN_BIG="$TMPDIR_BASE/scan-big.txt"
mk_report "$SCAN_BIG" "$(anchored HIGH - big.txt 1 security 'the big file runs its input')"
# staged_level <round> — how the scanner's report of the round is staged; PERFORMED and COMPLETE are the same level.
staged_level() {
    local got
    got="$(staging_field "$(delta_file "$PLANS" "$SID" "$1" security-scanner)" 5)"
    case "$got" in PERFORMED | COMPLETE) echo whole ;; *) echo "$got" ;; esac
}
big_lines() { local i; for ((i = 0; i < 400; i++)); do printf '%s %s\n' "$1" "$i"; done; }

case_begin "over-budget-brief-is-partial-and-closes-nothing" "bin/lib/codex-review-loop/baseline-pass.sh"
new_env
use_repo fi-budget
RL_CAP=6
RL_EXTRA=(--base-state RECORDED)
printf 'first\n' > "$RL_REPO/big.txt"
git -C "${RL_REPO:?}" add big.txt
brief
scanned "$SCAN_BIG"
assert_eq "precondition: round 1 raises the HIGH on big.txt" "1" "$LAST_RC"
LED="$(ledger_file "$PLANS" "$SID")"
CID="$(id_for_text "$LED" 'the big file runs its input')"
assert_eq "precondition: it is open" "open" "$(entry_field "$LED" "$CID" "$F_STATE")"
BIG1="$(rec_blob big.txt)"
printf 'small-own-edit\n' >> "$RL_REPO/reviewed.txt"
big_lines bigdrop >> "$RL_REPO/big.txt"
export CODEX_REVIEW_MAX_DIFF_LINES=60
brief
unset CODEX_REVIEW_MAX_DIFF_LINES
assert_contains "the input names the path the budget dropped" "Dropped, not shown (1): big.txt" "$FB_TEXT"
assert_not_contains "the dropped content is not in the input" "bigdrop 0" "$FB_TEXT"
assert_contains "the path that fits is shown" "small-own-edit" "$FB_TEXT"
scanned "$SCAN_NONE"
assert_eq "the scanner's PERFORMED is staged as PARTIAL" "PARTIAL" "$(staging_field "$(delta_file "$PLANS" "$SID" 2 security-scanner)" 5)"
assert_eq "the concern on the unsent path stays open" "open" "$(entry_field "$LED" "$CID" "$F_STATE")"
assert_eq "the round does not approve over it" "1" "$LAST_RC"
assert_eq "the unsent path is pending for the next round" "state=pending path=big.txt" "$(dropped_state)"
assert_eq "its recorded version does not advance" "$BIG1" "$(rec_blob big.txt)"
brief
assert_contains "the next brief shows the unsent path" "bigdrop 0" "$FB_TEXT"
assert_not_contains "the whole input is not partial" "Dropped, not shown" "$FB_TEXT"
scanned "$SCAN_NONE"
assert_eq "a round over the whole input stays whole" "whole" "$(staged_level 3)"
assert_eq "and approves once the scanner no longer raises it" "0" "$LAST_RC"
case_end

sc_finish
