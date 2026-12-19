# tests/bin/bin-concern-ledger-parse-allowlist/carryover-reduce-terminal.sh
# Tests: bin/lib/concern-ledger/reduce.sh, bin/lib/concern-ledger/parse.sh
# Tags: concern-ledger, carryover, accepted, reducer, issue-3267, TL2, scope:common, pwsh-not-required
# Sourced by tests/bin/bin-concern-ledger-parse-allowlist.sh after carryover-helpers.sh.
# #3267 S12: accepted is terminal unless the SEV rises; a fixed concern raised
# again reopens on a DISCRIM match and is numbered max+1 otherwise; the ambiguity
# test looks only at IDs minted in this reduce, not at FIRST == round.

case_begin "carryover-accepted-terminal" "bin/lib/concern-ledger/reduce.sh"
echo ""
echo "--- carryover 8: accepted is terminal at the same SEV, reopened when the SEV rises ---"
TA="the accepted residual about lock ordering"
for CASE in same rise; do
    W="$(mktemp -d "$CO_ROOT/acc-XXXXXX")"
    mk_ledger "$W/in.txt" detail-plan co-red 2
    add_text_entry "$W/in.txt" C1 MEDIUM accepted 1 2 "$TA"
    if [ "$CASE" = same ]; then SEV=MEDIUM; else SEV=HIGH; fi
    mk_numbered_report "$W/raw.txt" "1. [$SEV] $TA"
    reduce_round "$W/in.txt" "$W/out.txt" 3 detail-plan "$PP@COMPLETE@$W/raw.txt@numbered"
    if [ "$CASE" = same ]; then
        co_eq "8a: a same-SEV re-raise keeps C1 accepted" "accepted" "$(state_of "$W/out.txt" C1)"
        co_has "8a: the re-raise is flagged accepted" "accepted" "$(flags_of "$W/out.txt" C1)"
        co_eq "8a: LAST advances to the round" "3" "$(field "$W/out.txt" C1 5)"
        co_eq "8a: no new ID is minted" "1" "$(entry_count "$W/out.txt")"
    else
        co_eq "8b: a HIGH re-raise of a MEDIUM accept reopens C1" "open" "$(state_of "$W/out.txt" C1)"
        co_has "8b: the reopen is flagged" "reopened" "$(flags_of "$W/out.txt" C1)"
        co_eq "8b: the SEV rises to HIGH" "HIGH" "$(field "$W/out.txt" C1 2)"
    fi
done
case_end

case_begin "carryover-fixed-reraised" "bin/lib/concern-ledger/reduce.sh"
echo ""
echo "--- carryover 9: a fixed concern raised again — reopen or a new number ---"
TF="the fixed concern about the temp file leak"
TD="an unrelated concern about the exit code"
W="$(mktemp -d "$CO_ROOT/fix-XXXXXX")"
mk_ledger "$W/in.txt" detail-plan co-red 2
add_text_entry "$W/in.txt" C1 HIGH resolved 1 2 "$TF"
add_text_entry "$W/in.txt" C3 LOW rejected 1 2 "a rejected concern" rejected
mk_numbered_report "$W/same.txt" "1. [HIGH] $TF"
reduce_round "$W/in.txt" "$W/same-out.txt" 1 detail-plan "$PP@COMPLETE@$W/same.txt@numbered"
co_eq "9a: the same text (DISCRIM match) reopens C1" "C1 open" \
    "$(id_for_text "$W/same-out.txt" "$TF") $(state_of "$W/same-out.txt" C1)"
co_has "9a: the reopen is flagged" "reopened" "$(flags_of "$W/same-out.txt" C1)"

mk_numbered_report "$W/diff.txt" "1. [HIGH] $TD"
reduce_round "$W/in.txt" "$W/diff-out.txt" 1 detail-plan "$PP@COMPLETE@$W/diff.txt@numbered"
co_eq "9b: different text is numbered max+1" "C4" "$(id_for_text "$W/diff-out.txt" "$TD")"
co_eq "9b: the fixed C1 stays resolved" "resolved" "$(state_of "$W/diff-out.txt" C1)"
case_end

case_begin "carryover-carried-ids-not-ambiguous" "bin/lib/concern-ledger/reduce.sh"
echo ""
echo "--- carryover 10: carried-over IDs never make an absent entry ambiguous ---"
P="bin/lib/carry.sh"; A="carry_fn"; CAT="contract"
SLOT="$(cl cl_slot "$P" "$A" "$CAT")"
T1="the carried concern that the round no longer raises"
T2="the carried concern that the round raises again"
T3="a concern first raised in this round"
for CASE in carried minted; do
    W="$(mktemp -d "$CO_ROOT/amb-XXXXXX")"
    mk_ledger "$W/in.txt" review-security-shared co-amb 2
    add_entry "$W/in.txt" C1 HIGH open 1 2 "$SLOT" "$(cl cl_discrim "$T1")" review-code-codex review-code-codex - "$T1"
    add_entry "$W/in.txt" C2 HIGH open 1 2 "$SLOT" "$(cl cl_discrim "$T2")" review-code-codex review-code-codex - "$T2"
    if [ "$CASE" = carried ]; then T="$T2"; else T="$T3"; fi
    mk_delta_report "$W/raw.txt" "$(anchored HIGH - "$P" "$A" "$CAT" "$T")"
    reduce_round "$W/in.txt" "$W/out.txt" 1 review-security-shared \
        "review-code-codex@COMPLETE@$W/raw.txt" "security-scanner@COMPLETE@$NONE_REPORT"
    if [ "$CASE" = carried ]; then
        co_eq "10a: the re-raise binds to the carried C2" "C2" "$(id_for_text "$W/out.txt" "$T2")"
        co_eq "10a: the absent carried C1 resolves" "resolved" "$(state_of "$W/out.txt" C1)"
        co_lacks "10a: C1 is not flagged ambiguous" "ambiguous" "$(flags_of "$W/out.txt" C1)"
    else
        co_eq "10b (control): a concern minted this round is C3" "C3" "$(id_for_text "$W/out.txt" "$T3")"
        co_eq "10b (control): the same-slot absent C1 stays open" "open" "$(state_of "$W/out.txt" C1)"
        co_has "10b (control): C1 is flagged ambiguous" "ambiguous" "$(flags_of "$W/out.txt" C1)"
    fi
done
case_end
