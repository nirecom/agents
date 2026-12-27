#!/usr/bin/env bash
# Tests: bin/lib/review-code-codex/input-out.sh, bin/lib/codex-review-loop/baseline-pass.sh
# Tags: TL2, scope:issue-specific, issue-2929, review-baseline, security-code, cc-fallback, delta-review, dropped-pending, pwsh-not-required
# #2929 security review C2/C3: the scanner's FALLBACK_INPUT names what the budget left out and makes the round
# PARTIAL, so a concern on an unsent path is never closed by silence.
# It needs no codex CLI. The REAL loop and review-code-codex run; only the codex CLI is a mock.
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
assert_eq "a round over the whole input stays PERFORMED" "PERFORMED" "$(staging_field "$(delta_file "$PLANS" "$SID" 3 security-scanner)" 5)"
assert_eq "and approves once the scanner no longer raises it" "0" "$LAST_RC"
case_end

# #3337: a file over the limit is never cut; the input leaves it out whole and names it.
case_begin "single-path-over-budget-is-dropped-whole" "bin/lib/codex-review-loop/baseline-pass.sh"
new_env
use_repo fi-cut
RL_CAP=5
RL_EXTRA=(--base-state RECORDED)
big_lines cutline >> "$RL_REPO/reviewed.txt"
export CODEX_REVIEW_MAX_DIFF_LINES=60
brief
unset CODEX_REVIEW_MAX_DIFF_LINES
assert_eq "the brief is written" "0" "$LAST_RC"
assert_contains "the input names the path over the limit" "Dropped, not shown (1): reviewed.txt" "$FB_TEXT"
assert_not_contains "no part of its diff is shown" "cutline" "$FB_TEXT"
scanned "$SCAN_NONE"
assert_eq "a path that is not shown makes the round PARTIAL" "PARTIAL" "$(staging_field "$(delta_file "$PLANS" "$SID" 1 security-scanner)" 5)"
assert_eq "it is pending for the next round" "state=pending path=reviewed.txt" "$(dropped_state)"
case_end

# #3337: a diff that codex would get in groups goes to the one scanner as one input, and leaves nothing out.
case_begin "a-diff-of-several-groups-is-one-whole-input" "bin/lib/review-code-codex/input-out.sh"
new_env
use_repo fi-groups
RL_CAP=5
RL_EXTRA=(--base-state RECORDED)
for f in one two three; do for i in $(seq 1 40); do printf '%s-%s\n' "$f" "$i"; done > "$RL_REPO/$f.txt"; done
git -C "${RL_REPO:?}" add one.txt two.txt three.txt
export CODEX_REVIEW_MAX_DIFF_LINES=60
brief
unset CODEX_REVIEW_MAX_DIFF_LINES
for f in one two three; do assert_contains "$f.txt is shown to its last line" "+$f-40" "$FB_TEXT"; done
assert_not_contains "nothing is left out" "Dropped, not shown" "$FB_TEXT"
scanned "$SCAN_NONE"
assert_eq "the round stays PERFORMED" "PERFORMED" "$(staging_field "$(delta_file "$PLANS" "$SID" 1 security-scanner)" 5)"
assert_eq "no path is pending" "state=none" "$(dropped_state)"
case_end

case_begin "brief-needs-no-codex-cli" "bin/lib/review-code-codex/input-out.sh"
new_env
use_repo fi-nocodex
RL_PATH="$NO_CODEX_PATH"
assert_eq "precondition: no codex on PATH" "absent" "$(PATH="$RL_PATH"; command -v codex >/dev/null 2>&1 && echo present || echo absent)"
printf 'no-codex-edit\n' >> "$RL_REPO/reviewed.txt"
brief
assert_eq "the brief exits 0" "0" "$LAST_RC"
assert_contains "the input shows the change" "no-codex-edit" "$FB_TEXT"
scanned "$SCAN_NONE"
assert_eq "the round completes on it" "0" "$LAST_RC"
assert_eq "its version is recorded" "$(git -C "${RL_REPO:?}" hash-object reviewed.txt)" "$(rec_blob reviewed.txt)"
case_end

case_begin "input-out-without-a-change-says-so" "bin/lib/review-code-codex/input-out.sh"
new_env
use_repo fi-empty
printf 'TOKEN=secret-2929\n' > "$RL_REPO/.env"
for row in "with a withheld path only|.env" "with no change at all|"; do
    [ -n "${row#*|}" ] || rm -f "${RL_REPO:?}/.env"
    IN="$TMPDIR_BASE/input-out.md"
    rm -f "$IN"
    OUT="$(cd "$RL_REPO" && PATH="$NO_CODEX_PATH" HOME="$TMPDIR_BASE" bash "$CODEX_BIN" --repo-root "$RL_REPO" --base HEAD --base-state RECORDED --input-out "$IN" 2>/dev/null)"
    TEXT="$(cat "$IN" 2>/dev/null)"
    assert_contains "${row%%|*}: the input is written" "## Codex Review: INPUT-WRITTEN" "$OUT"
    assert_contains "${row%%|*}: it says there is no change to show" "(no change to show)" "$TEXT"
    assert_not_contains "${row%%|*}: no secret content" "secret-2929" "$TEXT"
    if [ -n "${row#*|}" ]; then
        assert_contains "${row%%|*}: the path is named with the Read ban" ".env" "$(printf '%s\n' "$TEXT" | grep -F 'do not Read')"
    else
        assert_not_contains "${row%%|*}: nothing is withheld" "do not Read" "$TEXT"
    fi
done
case_end

sc_finish
