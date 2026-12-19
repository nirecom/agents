# tests/bin/bin-concern-ledger-parse-allowlist/carryover-approve-accept.sh
# Tests: bin/concern-ledger, bin/lib/concern-ledger/core.sh, bin/lib/codex-review-loop/review-wrapper-control.sh
# Tags: concern-ledger, carryover, accepted, issue-3267, TL2, scope:common, pwsh-not-required
# Sourced by tests/bin/bin-concern-ledger-parse-allowlist.sh after carryover-helpers.sh.
# #3267 Test 5 and S14: approval keeps the ledger and closes its entries; the
# user's accepts (three sources) turn open entries into accepted.
# Assumed interface: `concern-ledger close-on-approve --plans-dir --session-id
# --format [--downgraded-medium N]`; every subcommand applies newer accepts first
# (tally is the probe here), recording accepted_through=<ISO> in the header.

# accept_probe <label> <sid> <fmt> <want-state> — tally (which applies accepts) and check C1.
accept_probe() {
    clx tally "$2" "$3"
    co_eq "$1: tally exits 0" "0" "$LAST_RC"
    co_eq "$1: C1 becomes $4" "$4" "$(state_of "$(led "$2" "$3")" C1)"
}
# seed_open <sid> <fmt> [header-extra] — one open MEDIUM (C1) and one rejected LOW (C2).
seed_open() {
    local f; f="$(led "$1" "$2")"
    mk_ledger "$f" "$2" "$1" 1 "${3:-}"
    add_text_entry "$f" C1 MEDIUM open 1 2 "accept probe concern of $2"
    add_text_entry "$f" C2 LOW rejected 1 2 "rejected probe concern of $2" rejected
}

case_begin "carryover-close-on-approve" "bin/concern-ledger"
echo ""
echo "--- carryover 4: close-on-approve keeps the ledger and closes its entries ---"
S="co-approve"
L="$(led "$S" detail-plan)"
mk_ledger "$L" detail-plan "$S" 1
add_text_entry "$L" C1 HIGH open 1 2 "approve open high"
add_text_entry "$L" C2 MEDIUM open 1 2 "approve reopened medium" reopened
add_text_entry "$L" C3 LOW rejected 1 2 "approve rejected low" rejected
clx close-on-approve "$S" detail-plan
co_eq "4a: close-on-approve exits 0" "0" "$LAST_RC"
co_eq "4a: the ledger stays after approval" "present" "$([ -f "$L" ] && echo present || echo absent)"
co_eq "4a: open and reopened become resolved; rejected stays" \
    "resolved resolved rejected" "$(state_of "$L" C1) $(state_of "$L" C2) $(state_of "$L" C3)"

S="co-approve-dm"
L="$(led "$S" detail-plan)"
mk_ledger "$L" detail-plan "$S" 1
add_text_entry "$L" C1 MEDIUM open 1 2 "downgraded medium left open"
add_text_entry "$L" C2 LOW open 1 2 "low left open"
clx close-on-approve "$S" detail-plan --downgraded-medium 1
co_eq "4b: close-on-approve with a downgraded MEDIUM exits 0" "0" "$LAST_RC"
co_eq "4b: the remaining MEDIUM becomes accepted" "accepted" "$(state_of "$L" C1)"
co_has "4b: the MEDIUM is flagged cap-downgrade" "cap-downgrade" "$(flags_of "$L" C1)"
case_end

case_begin "carryover-accept-sources" "bin/lib/concern-ledger/core.sh"
echo ""
echo "--- carryover 5: each accept source closes the matching format's entries ---"
S="co-acc-ann"
seed_open "$S" test-review
mk_state "$S" '{"at":"2026-12-02T00:00:00.000Z","kind":"step_annotation","step":"review_tests","key":"warnings_accepted_reason","value":"accepted by the user"}'
accept_probe "5a warnings_accepted_reason" "$S" test-review accepted
co_eq "5a: the rejected entry stays rejected" "rejected" "$(state_of "$(led "$S" test-review)" C2)"
co_match "5a: the header records accepted_through" '\|accepted_through=[0-9]{4}-' "$(head -n1 "$(led "$S" test-review)" 2>/dev/null)"

S="co-acc-legacy"
seed_open "$S" test-review
mk_state "$S" '{"at":"2026-12-02T00:00:00.000Z","kind":"accept_answer_used","accept":"review-tests-warnings"}'
accept_probe "5b legacy accept_answer_used" "$S" test-review accepted

S="co-acc-rra"
seed_open "$S" detail-plan
seed_open "$S" security-plan
mk_state "$S" '{"at":"2026-12-02T00:00:00.000Z","kind":"review_residual_accept","step":"detail","formats":["detail-plan"],"reason":"user accepted"}'
accept_probe "5c review_residual_accept" "$S" detail-plan accepted
accept_probe "5c a format the accept does not name" "$S" security-plan open

S="co-acc-m6"
seed_open "$S" detail-plan
mk_state "$S"
mk_marker "$S" detail-plan-exit6-accepted.txt "2026-12-02T00:00:00.000Z"
accept_probe "5d exit6 marker" "$S" detail-plan accepted
case_end

case_begin "carryover-security-code-accept-shared-ledger" "bin/lib/codex-review-loop/review-wrapper-control.sh"
echo ""
echo "--- carryover 6: security-code accepts reach the review-security-shared ledger ---"
for SRC in event marker; do
    S="co-sec-$SRC"
    L="$(led "$S" review-security-shared)"
    mk_ledger "$L" review-security-shared "$S" 1
    add_entry "$L" C1 HIGH open 1 2 "$(cl cl_slot bin/x.sh fn contract)" "$(cl cl_discrim "residual high")" \
        review-code-codex review-code-codex - "residual high"
    if [ "$SRC" = event ]; then
        mk_state "$S" '{"at":"2026-12-02T00:00:00.000Z","kind":"review_residual_accept","step":"review_security","formats":["security-code"],"reason":"user accepted"}'
    else
        mk_state "$S"
        mk_marker "$S" security-code-exit6-accepted.txt "2026-12-02T00:00:00.000Z"
    fi
    co_eq "6 $SRC: _rwc_open_high reports 0 after the accept" "0" "$(rwc_open_high "$S" "$L")"
    co_eq "6 $SRC: the HIGH is accepted in the shared ledger" "accepted" "$(state_of "$L" C1)"
    clx tally "$S" review-security-shared
    co_match "6 $SRC: tally counts no open HIGH" '^open_high=0 ' "$LAST_OUT"
done
case_end

case_begin "carryover-non-accepts-leave-open" "bin/lib/concern-ledger/core.sh"
echo ""
echo "--- carryover 7: non-accepts and stale accepts leave entries open ---"
S="co-acc-reentry"
seed_open "$S" detail-plan
mk_state "$S" '{"at":"2026-12-02T00:00:00.000Z","kind":"reentry_approval","step":"write_code","reason":"continue"}'
accept_probe "7a reentry_approval is not an accept" "$S" detail-plan open

S="co-acc-old"
seed_open "$S" detail-plan "|accepted_through=2026-12-05T00:00:00.000Z"
mk_state "$S" '{"at":"2026-12-02T00:00:00.000Z","kind":"review_residual_accept","step":"detail","formats":["detail-plan"],"reason":"user accepted"}'
accept_probe "7b an accept older than accepted_through" "$S" detail-plan open

S="co-acc-through"
L="$(led "$S" security-plan)"
mk_ledger "$L" security-plan "$S" 1 "|accepted_through=2026-01-01T00:00:00.000Z"
add_text_entry "$L" C1 HIGH open 1 2 "through high"
mk_state "$S"
clx begin-round "$S" security-plan --round 1
co_eq "7c: begin-round reads a header with accepted_through" "0" "$LAST_RC"
co_eq "7c: the cycle is bumped and accepted_through kept" \
    "#concern-ledger-v2|security-plan|$S|cycle=2|accepted_through=2026-01-01T00:00:00.000Z" "$(head -n1 "$L" 2>/dev/null)"
clx tally "$S" security-plan
co_match "7c: tally still counts the open HIGH" '^open_high=1 open_medium=0 ' "$LAST_OUT"
case_end
