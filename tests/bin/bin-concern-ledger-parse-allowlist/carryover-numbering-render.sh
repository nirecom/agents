# tests/bin/bin-concern-ledger-parse-allowlist/carryover-numbering-render.sh
# Tests: bin/lib/concern-ledger/core.sh, bin/lib/concern-ledger/render.sh, bin/concern-ledger
# Tags: concern-ledger, carryover, issue-3267, TL2, scope:common, pwsh-not-required
# Sourced by tests/bin/bin-concern-ledger-parse-allowlist.sh after carryover-helpers.sh.
# #3267 Test 3 (S11 numbering continues after a re-entry), Test 4 (S13 every
# state reaches render-prior and the carrier) and the round-2 reviewer input
# after a re-entry. Assumed interface: `concern-ledger max-id --plans-dir
# --session-id --format` prints the highest ID as C<N> or <N>.

case_begin "carryover-begin-round-keeps-numbering" "bin/lib/concern-ledger/core.sh"
echo ""
echo "--- carryover 1: begin-round keeps the ledger and the numbering continues ---"
S="co-num"
L="$(led "$S" detail-plan)"
T_FIXED="the outline names no rollback for the migration"
T_OPEN="the detail plan leaves the retry bound undefined"
T_NEW="the new cycle finds the cleanup step unordered"
mk_ledger "$L" detail-plan "$S" 1
add_text_entry "$L" C1 HIGH resolved 1 2 "$T_FIXED"
add_text_entry "$L" C2 MEDIUM open 1 2 "$T_OPEN"

clx begin-round "$S" detail-plan --round 1
co_eq "1a: begin-round on a plan format exits 0" "0" "$LAST_RC"
co_eq "1a: the header's cycle is bumped" "#concern-ledger-v2|detail-plan|$S|cycle=2" "$(head -n1 "$L" 2>/dev/null)"
co_eq "1a: both previous-cycle entries are carried over" "2" "$(entry_count "$L")"
ARCH="absent"; compgen -G "$(ctl_dir "$S")/*cycle1*" >/dev/null && ARCH="present"
co_eq "1a: no cycle archive is written" "absent" "$ARCH"
co_eq "1a: the fixed concern keeps its ID and state" "C1 resolved" "$(id_for_text "$L" "$T_FIXED") $(state_of "$L" C1)"

clx max-id "$S" detail-plan
co_eq "1b: max-id exits 0" "0" "$LAST_RC"
MAXN="${LAST_OUT//[[:space:]]/}"
co_eq "1b: max-id reports the carried-over maximum" "2" "${MAXN#C}"

mk_numbered_report "$CO_ROOT/num1.txt" "1. [MEDIUM] $T_NEW" "2. [MEDIUM] $T_OPEN"
reduce_round "$L" "$CO_ROOT/num1-out.txt" 1 detail-plan "$PP@COMPLETE@$CO_ROOT/num1.txt@numbered"
co_eq "1c: the first new concern of the new cycle is C3, not C1" "C3" "$(id_for_text "$CO_ROOT/num1-out.txt" "$T_NEW")"
co_eq "1c: the re-raised open concern keeps C2" "C2" "$(id_for_text "$CO_ROOT/num1-out.txt" "$T_OPEN")"
case_end

case_begin "carryover-render-prior-every-state" "bin/lib/concern-ledger/render.sh"
echo ""
echo "--- carryover 2: render-prior shows every state in one form ---"
S="co-prior"
L="$(led "$S" detail-plan)"
mk_ledger "$L" detail-plan "$S" 2
add_text_entry "$L" C1 HIGH open 1 2 "prior open concern"
add_text_entry "$L" C2 MEDIUM resolved 1 2 "prior fixed concern"
add_text_entry "$L" C3 LOW rejected 1 2 "prior rejected concern" rejected
add_text_entry "$L" C4 MEDIUM accepted 1 2 "prior accepted concern"
add_text_entry "$L" C5 HIGH open 1 2 "prior reopened concern" reopened

clx render-prior "$S" detail-plan
co_eq "2: render-prior exits 0" "0" "$LAST_RC"
co_has "2: an open concern is OPEN" "- C1 [HIGH] OPEN prior open concern" "$LAST_OUT"
co_has "2: a resolved concern is FIXED" "- C2 [MEDIUM] FIXED prior fixed concern" "$LAST_OUT"
co_has "2: a rejected concern is REJECTED" "- C3 [LOW] REJECTED prior rejected concern" "$LAST_OUT"
co_has "2: an accepted concern is ACCEPTED" "- C4 [MEDIUM] ACCEPTED prior accepted concern" "$LAST_OUT"
co_has "2: a reopened concern is OPEN" "- C5 [HIGH] OPEN prior reopened concern" "$LAST_OUT"
case_end

case_begin "carryover-carrier-keeps-every-state" "bin/lib/concern-ledger/render.sh"
echo ""
echo "--- carryover 3: the carrier keeps FIXED / ACCEPTED beside REJECTED ---"
S="co-carrier"
L="$(led "$S" detail-plan)"
T1="carrier fixed concern"; T2="carrier accepted concern"; T3="carrier rejected concern"; T4="carrier open concern"
mk_ledger "$L" detail-plan "$S" 2
add_text_entry "$L" C1 MEDIUM resolved 1 2 "$T1"
add_text_entry "$L" C2 MEDIUM accepted 1 2 "$T2"
add_text_entry "$L" C3 LOW open 1 2 "$T3"
add_text_entry "$L" C4 HIGH open 1 2 "$T4"

clx render-concerns-log "$S" detail-plan
co_eq "3: the first render exits 0" "0" "$LAST_RC"
clx reject "$S" detail-plan --id C3 --reason "not applicable here"
co_eq "3: the LOW reject exits 0" "0" "$LAST_RC"
clx render-concerns-log "$S" detail-plan
co_eq "3: the re-render exits 0" "0" "$LAST_RC"
CAR="$(cat "$(carrier "$S" detail-plan)" 2>/dev/null)"
co_has "3: the fixed concern is carried as FIXED" "- $(cl cl_discrim "$T1") [MEDIUM] FIXED $T1" "$CAR"
co_has "3: the accepted concern is carried as ACCEPTED" "- $(cl cl_discrim "$T2") [MEDIUM] ACCEPTED $T2" "$CAR"
co_has "3: the rejected line keeps its shape" "- $(cl cl_discrim "$T3") [LOW] REJECTED $T3 — reason: not applicable here" "$CAR"
co_has "3: the open concern keeps the open shape" "- $(cl cl_discrim "$T4") [HIGH] $T4" "$CAR"
case_end

# Integration through the CLI: cycle 1 rejects one concern and is approved, the
# step is re-entered, round 1 of cycle 2 reduces a new report, and the reviewer
# input for round 2 (render-prior and the carrier) still holds FIXED and REJECTED.
case_begin "carryover-round2-input-after-reentry" "bin/concern-ledger"
echo ""
echo "--- carryover 11: round 2 after a re-entry shows FIXED and REJECTED to the reviewer ---"
S="co-round2"
L="$(led "$S" detail-plan)"
T_FIX="the plan skips the lock release on the error path"
T_REJ="the plan should also cover the unused legacy flag"
T_NEW="the re-entered plan leaves the new probe unbounded"
mk_ledger "$L" detail-plan "$S" 1
add_text_entry "$L" C1 HIGH open 1 1 "$T_FIX"
add_text_entry "$L" C2 LOW open 1 1 "$T_REJ"
clx render-concerns-log "$S" detail-plan
co_eq "11: the cycle-1 carrier render exits 0" "0" "$LAST_RC"
clx reject "$S" detail-plan --id C2 --reason "out of scope for this plan"
co_eq "11: the cycle-1 reject exits 0" "0" "$LAST_RC"
clx close-on-approve "$S" detail-plan
co_eq "11: the cycle-1 approval exits 0" "0" "$LAST_RC"

clx begin-round "$S" detail-plan --round 1
co_eq "11: the re-entry begin-round exits 0" "0" "$LAST_RC"
mk_numbered_report "$CO_ROOT/r2-round1.txt" "1. [MEDIUM] $T_NEW"
reduce_round "$L" "$CO_ROOT/r2-round1-out.txt" 1 detail-plan "$PP@COMPLETE@$CO_ROOT/r2-round1.txt@numbered"
co_eq "11: round 1 numbers the new concern C3" "C3" "$(id_for_text "$CO_ROOT/r2-round1-out.txt" "$T_NEW")"
cp "$CO_ROOT/r2-round1-out.txt" "$L" 2>/dev/null

clx render-prior "$S" detail-plan
co_eq "11: the round-2 render-prior exits 0" "0" "$LAST_RC"
co_has "11: render-prior shows the approved concern as FIXED" "- C1 [HIGH] FIXED $T_FIX" "$LAST_OUT"
co_has "11: render-prior shows the rejected concern as REJECTED" "- C2 [LOW] REJECTED $T_REJ" "$LAST_OUT"
co_has "11: render-prior shows the round-1 concern as OPEN" "- C3 [MEDIUM] OPEN $T_NEW" "$LAST_OUT"
clx render-concerns-log "$S" detail-plan
co_eq "11: the round-2 carrier render exits 0" "0" "$LAST_RC"
CAR="$(cat "$(carrier "$S" detail-plan)" 2>/dev/null)"
co_has "11: the carrier holds the FIXED line" "- $(cl cl_discrim "$T_FIX") [HIGH] FIXED $T_FIX" "$CAR"
co_has "11: the carrier holds the REJECTED line with its reason" \
    "- $(cl cl_discrim "$T_REJ") [LOW] REJECTED $T_REJ — reason: out of scope for this plan" "$CAR"
case_end
