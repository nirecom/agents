#!/usr/bin/env bash
# Tests: bin/lib/codex-review-loop/verdict-dispatch.sh, bin/lib/codex-review-loop/baseline-pass.sh
# Tags: TL2, scope:issue-specific, issue-2929, review-baseline, security-code, cc-fallback, dropped, pwsh-not-required
# #2929: an ABSENT scanner in an ordinary delta round leaves the verdict to the open concern, but the round reviewed
# nothing: the recorded version stays and the edit is Dropped. #3337: a cap round that covered a part of the change
# is not downgraded to an approval over an open MEDIUM.
# TL3 gap: no real codex model and no real security-scanner subagent (its report is a fixture file).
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

case_begin "absent-delta-round-keeps-the-open-concern-verdict" "bin/lib/codex-review-loop/baseline-pass.sh"
for row in "5 1" "2 6"; do
    cap="${row% *}"
    new_env
    use_repo "us-delta-$cap"
    RL_CAP="$cap"
    RL_CODEX_BODY="$HIGH_BODY"
    run_loop
    assert_eq "cap $cap: precondition: round 1 raises a HIGH" "1" "$LAST_RC"
    SEEN="$(rec_blob reviewed.txt)"
    printf 'author-fix\n' >> "${RL_REPO:?}/reviewed.txt"
    brief
    scanned "$SCAN_NONE" ABSENT
    assert_eq "cap $cap: the exit is the open concern's" "${row#* }" "$LAST_RC"
    assert_eq "cap $cap: it is a delta round" "delta" "$(last_row scope)"
    assert_eq "cap $cap: the version does not advance" "$SEEN" "$(rec_blob reviewed.txt)"
    assert_eq "cap $cap: the change is Dropped" "state=pending path=reviewed.txt" "$(dropped_state)"
done
case_end

gate_cli() { node "$(np "$AGENTS_ROOT/tests/bin/feature-2929-loop-gaps/gate-cli.js")" "$1" "$SID" review_security "$(np "$RL_REPO")" 2>&1; }
MED_BODY="$TMPDIR_BASE/body-medium.txt"
mk_body "$MED_BODY" "$(anchored MEDIUM - reviewed.txt 5 correctness 'the retry has no limit')"

# #3337 Step 12: the cap downgrade of an open MEDIUM needs a round that covered the whole change.
# round_two_at_cap <repo-name> <lines added to big.txt> — round 1 raises the MEDIUM, round 2 is the last one.
round_two_at_cap() {
    new_env
    use_repo "$1"
    RL_CAP=2
    RL_EXTRA=(--base-state RECORDED)
    RL_CODEX_BODY="$MED_BODY"
    gate_cli seed
    printf '# Detail\n' > "$PLANS/$SID-detail.md"
    printf 'big\n' > "$RL_REPO/big.txt"
    git -C "${RL_REPO:?}" add big.txt
    run_loop
    LED="$(ledger_file "$PLANS" "$SID")"
    CID="$(id_for_text "$LED" 'the retry has no limit')"
    assert_eq "$1: precondition: round 1 raises the MEDIUM" "1 open" "$LAST_RC $(entry_field "$LED" "$CID" "$F_STATE")"
    for ((i = 0; i < $2; i++)); do printf 'big %s\n' "$i"; done >> "$RL_REPO/big.txt"
    mk_body "$MED_BODY.2" "$(anchored MEDIUM "$CID" reviewed.txt 5 correctness 'the retry has no limit')"
    RL_CODEX_BODY="$MED_BODY.2"
    export CODEX_REVIEW_MAX_DIFF_LINES=60
    run_loop
    unset CODEX_REVIEW_MAX_DIFF_LINES
}

case_begin "partial-cap-round-with-an-open-medium-does-not-approve" "bin/lib/codex-review-loop/verdict-dispatch.sh"
round_two_at_cap us-cap-partial 400
assert_eq "the exit is 2, not the cap downgrade" "2" "$LAST_RC"
assert_eq "the ledger stays open" "open" "$(entry_field "$LED" "$CID" "$F_STATE")"
assert_eq "the unread path is Dropped" "state=pending path=big.txt" "$(dropped_state)"
assert_eq "the accept applies for the Dropped path" "true dropped-pending" "$(gate_cli exit)"
assert_eq "the commit gate blocks before the approval" "blocked" "$(gate_cli gate)"
assert_eq "the accept sentinel is applied" "applied" "$(gate_cli accept)"
assert_eq "the commit gate passes after the approval" "open" "$(gate_cli gate)"
case_end

case_begin "complete-cap-round-with-an-open-medium-approves" "bin/lib/codex-review-loop/verdict-dispatch.sh"
round_two_at_cap us-cap-complete 10
assert_eq "the cap downgrade approves" "0" "$LAST_RC"
assert_not_contains "it closes the ledger" "|open|" "$(cat "$LED" 2>/dev/null)"
assert_eq "nothing is Dropped" "state=none" "$(dropped_state)"
case_end

sc_finish
