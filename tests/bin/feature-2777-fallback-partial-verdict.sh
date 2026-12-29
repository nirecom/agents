#!/usr/bin/env bash
# Tests: bin/lib/codex-review-loop/verdict-dispatch.sh, bin/lib/codex-review-loop/fallback-coverage.sh, bin/lib/codex-review-loop/prestaged-pass.sh
# Tags: TL2, scope:issue-specific, issue-2777, issue-3373, codex-review-loop, cc-fallback, prestaged, verdict, concern-ledger, pwsh-not-required
# #2777: a fallback review that covered only part of the change must not close a concern it did not judge.
# The path-kind rounds (test-review) go through the loop in feature-2777-fallback-partial-verdict-path.sh.
# TL3 gap: no real security-scanner or test-reviewer subagent (every report is a fixture file).
set -uo pipefail

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
AGENTS_ROOT="$SCRIPT_CHECKOUT_ROOT"
SUITE_DIR="$AGENTS_ROOT/tests/bin/bin-codex-review-loop-security-code"
# shellcheck source=../lib/harness.sh
. "$AGENTS_ROOT/tests/lib/harness.sh" || exit 1
# shellcheck source=bin-codex-review-loop-security-code/_lib.sh
. "$SUITE_DIR/_lib.sh" || exit 1
# shellcheck source=bin-codex-review-loop-security-code/_baseline-lib.sh
. "$SUITE_DIR/_baseline-lib.sh" || exit 1
harness_isolate "$TMPDIR_BASE/iso"

VD_LIB="$AGENTS_ROOT/bin/lib/codex-review-loop"

# scan_report LINES... — a scanner report whose delta holds LINES, under $TMPDIR_BASE/scan.md.
scan_report() {
    { printf 'status: complete\n\n## Concern Delta\n\n'; printf '%s\n' "$@"; } > "$TMPDIR_BASE/scan.md"
}
# join EXEC ROUND — that scan joins the round codex just reviewed.
join() { run_loop --prestaged-report "$(np "$TMPDIR_BASE/scan.md")" --prestaged-producer security-scanner --prestaged-exec "$1" --round "$2"; }
LOW_TEXT='the name is unclear'

# The reproduction goes first: a LOW stays open after a partial scan, in every round.
case_begin "a-partial-scan-with-an-open-low-neither-approves-nor-closes-it" "bin/lib/codex-review-loop/prestaged-pass.sh"
new_env
seed_row "$SID" security-code 1
run_loop
assert_eq "precondition: codex raises nothing in round 2" "0" "$LAST_RC"
scan_report "$(anchored LOW - reviewed.txt 5 naming "$LOW_TEXT")"
join PARTIAL 2
LED="$(ledger_file "$PLANS" "$SID")"
CID="$(id_for_text "$LED" "$LOW_TEXT")"
assert_match "precondition: the LOW reached the ledger" '^C[0-9]+$' "$CID"
assert_eq "the last round escalates" "2" "$LAST_RC"
assert_eq "the last round leaves the LOW open" "open" "$(entry_field "$LED" "$CID" "$F_STATE")"
new_env
run_loop
join PARTIAL 1
LED="$(ledger_file "$PLANS" "$SID")"
assert_eq "round 1 hands back another round" "1" "$LAST_RC"
assert_eq "round 1 leaves the LOW open" "open" "$(entry_field "$LED" "$(id_for_text "$LED" "$LOW_TEXT")" "$F_STATE")"
case_end

case_begin "a-complete-scan-with-an-open-low-still-approves" "bin/lib/codex-review-loop/prestaged-pass.sh"
new_env
run_loop
scan_report "$(anchored LOW - reviewed.txt 5 naming "$LOW_TEXT")"
join COMPLETE 1
assert_eq "a complete scan with only a LOW approves" "0" "$LAST_RC"
case_end

# prestaged_row KIND EXEC JOIN SCOPE H M L ROUND CAP — the shared dispatch with the real verdict engine; the two
# ledger writers only report that they ran. Prints "<exit> closed" or "<exit> kept".
prestaged_row() (
    INPUT_KIND="$1" PRESTAGED_MODE=1 PRESTAGED_EXEC="$2" ROUND_EXPLICIT="$3" BL_ROW_SCOPE="$4"
    HIGH_N="$5" MED_N="$6" LOW_N="$7" ROUND="$8" CAP="$9"
    RISK_SIGNAL="" FINAL_EXIT=unset DID=kept TMP_OUT="$TMPDIR_BASE/vd-out.txt" LEDGER="$TMPDIR_BASE/vd-ledger.txt"
    : > "$TMP_OUT"
    : > "$LEDGER"
    # shellcheck source=../../bin/lib/codex-review-loop/verdict-dispatch.sh
    . "$VD_LIB/verdict-dispatch.sh"
    # shellcheck source=/dev/null
    if [ -f "$VD_LIB/fallback-coverage.sh" ]; then . "$VD_LIB/fallback-coverage.sh"; fi
    close_ledger_on_approve() { DID=closed; }
    finalize_ledger() { return 0; }
    dispatch_prestaged_verdict
    printf '%s %s' "$FINAL_EXIT" "$DID"
)

# rows KIND — reads "label~EXEC JOIN SCOPE H M L ROUND CAP~want" from stdin.
rows() {
    local kind="$1" label args want
    while IFS='~' read -r label args want; do
        # shellcheck disable=SC2086  # the arguments are eight words
        assert_eq "$kind: $label" "$want" "$(prestaged_row "$kind" $args)"
    done
}

verdict_table() {
    cat <<'TABLE'
COMPLETE, a LOW, a round is left~COMPLETE 0 delta 0 0 1 2 3~0 closed
COMPLETE, a MEDIUM, the last round~COMPLETE 0 delta 0 1 0 3 3~0 closed
COMPLETE, a HIGH, the last round~COMPLETE 0 delta 1 0 0 3 3~6 kept
PARTIAL, a LOW, round 1~PARTIAL 0 full 0 0 1 1 3~1 kept
PARTIAL, a LOW, a round is left~PARTIAL 0 delta 0 0 1 2 3~1 kept
PARTIAL, a MEDIUM, a round is left~PARTIAL 0 delta 0 1 0 2 3~1 kept
PARTIAL, a HIGH, a round is left~PARTIAL 0 delta 1 0 0 2 3~1 kept
PARTIAL, a LOW, the last round~PARTIAL 0 delta 0 0 1 3 3~2 kept
PARTIAL, a MEDIUM, the last round~PARTIAL 0 delta 0 1 0 3 3~2 kept
PARTIAL, a HIGH, the last round~PARTIAL 0 delta 1 0 0 3 3~6 kept
PARTIAL, a LOW, extra-delta~PARTIAL 0 extra-delta 0 0 1 4 3~2 kept
PARTIAL, nothing open, round 1~PARTIAL 0 full 0 0 0 1 3~0 closed
PARTIAL, nothing open, a round is left~PARTIAL 0 delta 0 0 0 2 3~0 closed
PARTIAL, nothing open, the last round~PARTIAL 0 delta 0 0 0 3 3~0 closed
PARTIAL, nothing open, extra-delta~PARTIAL 0 extra-delta 0 0 0 4 3~0 closed
ABSENT, nothing open, round 1~ABSENT 0 full 0 0 0 1 3~1 kept
ABSENT, nothing open, a round is left~ABSENT 0 delta 0 0 0 2 3~1 kept
ABSENT, a LOW, a round is left~ABSENT 0 delta 0 0 1 2 3~1 kept
ABSENT, nothing open, the last round~ABSENT 0 delta 0 0 0 3 3~2 kept
ABSENT, a MEDIUM, the last round~ABSENT 0 delta 0 1 0 3 3~2 kept
ABSENT, a HIGH, the last round~ABSENT 0 delta 1 0 0 3 3~6 kept
ABSENT, nothing open, extra-delta~ABSENT 0 extra-delta 0 0 0 4 3~2 kept
TABLE
}

case_begin "the-verdict-table-of-a-ref-kind-fallback-round" "bin/lib/codex-review-loop/fallback-coverage.sh"
rows ref < <(verdict_table)
case_end

# A JOIN scan follows a codex review of the same input: ABSENT alone is no reason to refuse.
case_begin "a-join-scan-follows-the-same-rule-except-a-clean-absent" "bin/lib/codex-review-loop/verdict-dispatch.sh"
rows ref <<'TABLE'
JOIN PARTIAL, nothing open~PARTIAL 1 delta 0 0 0 2 3~0 closed
JOIN PARTIAL, a LOW, a round is left~PARTIAL 1 delta 0 0 1 2 3~1 kept
JOIN PARTIAL, a LOW, the last round~PARTIAL 1 delta 0 0 1 3 3~2 kept
JOIN ABSENT, nothing open~ABSENT 1 delta 0 0 0 2 3~0 closed
JOIN ABSENT, nothing open, the last round~ABSENT 1 delta 0 0 0 3 3~0 closed
JOIN ABSENT, a LOW, a round is left~ABSENT 1 delta 0 0 1 2 3~1 kept
JOIN ABSENT, a MEDIUM, the last round~ABSENT 1 delta 0 1 0 3 3~2 kept
JOIN COMPLETE, a LOW~COMPLETE 1 delta 0 0 1 2 3~0 closed
TABLE
case_end

case_begin "a-join-partial-scan-keeps-the-concern-of-the-codex-review-open" "bin/lib/codex-review-loop/prestaged-pass.sh"
new_env
RL_CODEX_BODY="$TMPDIR_BASE/body-low.txt"
mk_body "$RL_CODEX_BODY" "$(anchored HIGH - reviewed.txt 5 correctness 'the retry has no limit')"
run_loop
assert_eq "precondition: codex asks for a revision" "1" "$LAST_RC"
scan_report "$(anchored LOW - reviewed.txt 9 naming "$LOW_TEXT")"
join PARTIAL 1
LED="$(ledger_file "$PLANS" "$SID")"
assert_eq "the JOIN keeps the round open" "1" "$LAST_RC"
assert_eq "the concern codex raised stays open" "open" "$(entry_field "$LED" "$(id_for_text "$LED" 'the retry has no limit')" "$F_STATE")"
assert_eq "the LOW of the partial scan stays open" "open" "$(entry_field "$LED" "$(id_for_text "$LED" "$LOW_TEXT")" "$F_STATE")"
case_end

sc_finish
