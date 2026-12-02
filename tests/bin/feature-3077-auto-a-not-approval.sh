#!/usr/bin/env bash
# tests/bin/feature-3077-auto-a-not-approval.sh
# Tests: bin/lib/concern-ledger/upstream-tag.sh, bin/lib/review-loop-upstream/list.sh, bin/review-loop-upstream
# Tags: TL2, review-loop, upstream-inconsistency, concern-ledger, issue-3077, scope:issue-specific, pwsh-not-required
# #3077 S2 (PM instruction 1): a decisions.tsv row choice=A with the automatic reason `auto-a` (what
# `list` writes for an effective-recommend-A row) is never an approval: cl_upstream_prior_choice does
# not resolve it, cl_upstream_accept refuses it, `accepted` (default, --all-cycles) does not print it,
# a re-list keeps prior_choice empty, and `return` (the B path) still waits for the workflow reset.
# These hold before the change as well; they guard the auto-a record the change adds.
# TL3 gap: the pause procedure passing a B row's b_return_step to `return` (prompt only, -wiring.sh);
# no gate reads a choice=B row (`return` checks only the step status): the workflow reset is the approval.
set -uo pipefail

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"
UP_ROOT="$(make_tmp)"
readonly UP_ROOT
trap 'cd / 2>/dev/null; rm -rf "$UP_ROOT"' EXIT
harness_isolate "$UP_ROOT/iso"
unset CLAUDE_CODE_SESSION_ID
cd "$UP_ROOT" || exit 1
. "$SCRIPT_CHECKOUT_ROOT/tests/bin/feature-2814-upstream/common.sh"

FMT=detail-plan
AUTO_REASON="auto-a"
yn() { if "$@"; then printf yes; else printf no; fi; }
# seed <sid> — plans, a round-1 ledger with C1 (DT1, effective B), one list; sets SH = C1's hash.
SH=""
seed() {
  up_write_plans "$1"
  up_ledger_r1 "$1" "$FMT" "1|HIGH|$DT1"
  up_report raw "$UP_ROOT/$1.md" "1|HIGH|$DT1"
  up list --session "$1" --format "$FMT" --round 1 --from-report "$UP_ROOT/$1.md"
  SH="$(up_hash_of "$UP_OUT" 1)"
}
# put_row <sid> <cycle> <id> <hash> <choice> <reason> — one decisions.tsv row in the existing 6 columns.
put_row() {
  mkdir -p "$(up_ctl "$1")"
  printf '%s\t%s\t%s\t%s\t%s\tledger=present\n' "$2" "$3" "$4" "$5" "$6" >> "$(dec_file "$1" "$FMT")"
}
# lib_prior <sid> <cycle> <id> <hash> — cl_upstream_prior_choice through the sourced library.
lib_prior() {
  run_with_timeout 30 bash -c '. "$1" >/dev/null 2>&1 || exit 9; cl_upstream_prior_choice "$2" "$3" "$4" "$5" "$6"' \
    _ "$UP_LIB" "$(up_ctl "$1")" "$FMT" "$2" "$3" "$4" 2>/dev/null
}
# lib_accept <sid> <id> — rc of cl_upstream_accept on the session's ledger.
lib_accept() {
  local rc=0
  run_with_timeout 30 bash -c '. "$1" >/dev/null 2>&1 || exit 9; cl_upstream_accept "$2" "$3" "fixture accept"' \
    _ "$UP_LIB" "$(up_ledger "$1" "$FMT")" "$2" >/dev/null 2>&1 || rc=$?
  printf '%s' "$rc"
}
# auto_lines <text> — lines carrying the auto reason as a whole tab field.
auto_lines() { printf '%s\n' "$1" | awk -F'\t' -v r="$AUTO_REASON" '{for(i=1;i<=NF;i++) if($i==r){n++; break}} END{print n+0}'; }

case_begin "prior-choice-does-not-resolve-auto-a" "bin/lib/concern-ledger/upstream-tag.sh"
seed pa
ck "prior: the listed hash is real (precondition)" "yes" "$(up_is_hash "$SH")"
put_row pa 1 C1 "$SH" A "$AUTO_REASON"
ck "prior: an auto-a row alone resolves nothing" "" "$(lib_prior pa 1 C1 "$SH")"
ck "prior: cl_upstream_accept refuses the concern (rc 4)" "4" "$(lib_accept pa C1)"
ck "prior: the ledger row stays open" "open" "$(up_state pa "$FMT" C1)"
seed pc
put_row pc 1 C1 "$SH" A "$AUTO_REASON"
put_row pc 1 C1 "$SH" C "follow the intent"
ck "prior control: a later C row on the same key resolves" "C" "$(lib_prior pc 1 C1 "$SH")"
put_row pc 1 C1 "$SH" A "$AUTO_REASON"
ck "prior: an auto-a row after a C is the latest decision and resolves nothing" "" "$(lib_prior pc 1 C1 "$SH")"
case_end

case_begin "relist-keeps-prior-choice-empty" "bin/lib/review-loop-upstream/list.sh"
seed pl
put_row pl 1 C1 "$SH" A "$AUTO_REASON"
up list --session pl --format "$FMT" --round 1 --from-report "$UP_ROOT/pl.md"
ck "relist: list exits 0 and lists C1 again" "0 1" "$UP_RC $(up_rows "$UP_OUT")"
ck "relist: prior_choice (column 9) stays empty" "" "$(up_col 9 "$UP_OUT")"
ck "relist: the concern is still open in the ledger" "open" "$(up_state pl "$FMT" C1)"
case_end

case_begin "accepted-omits-auto-a" "bin/review-loop-upstream"
seed ac
put_row ac 1 C1 "$SH" A "$AUTO_REASON"
up accepted --session ac --format "$FMT"
ck "accepted: exits 0" "0" "$UP_RC"
ck "accepted: the default output carries no auto-a row" "0" "$(auto_lines "$UP_OUT")"
ck "accepted: the default output is empty with only an auto-a row" "" "$UP_OUT"
up accepted --session ac --format "$FMT" --all-cycles
ck "accepted --all-cycles: no auto-a row either" "0 0" "$UP_RC $(auto_lines "$UP_OUT")"
put_row ac 1 C1 "$SH" C "follow the intent"
up accepted --session ac --format "$FMT"
ck "accepted control: a C row is printed, the auto-a row is not" "1 0" "$(up_rows "$UP_OUT") $(auto_lines "$UP_OUT")"
case_end

case_begin "return-ignores-auto-a" "bin/review-loop-upstream"
# The B path: an auto-a row is not a B decision, so `return` still refuses until the reset (exit 3).
seed rb
put_row rb 1 C1 "$SH" A "$AUTO_REASON"
C="$(up_ctl rb)"
W0="$(sum_of "$(up_ledger rb "$FMT")") $(sum_of "$C/$FMT-review-cycle.txt") $(sum_of "$(dec_file rb "$FMT")")"
up_mark rb detail in_progress
up return --session rb --to detail --from-format "$FMT" </dev/null
ck "return: exits 3 without the workflow reset" "3" "$UP_RC"
ck_has "return: stderr asks for the reset" "WORKFLOW_RESET_FROM_detail" "$UP_ERR"
ck "return: ledger, cycle and decisions.tsv are unchanged" "$W0" \
  "$(sum_of "$(up_ledger rb "$FMT")") $(sum_of "$C/$FMT-review-cycle.txt") $(sum_of "$(dec_file rb "$FMT")")"
ck "return: no return journal is left" "no" "$(yn test -e "$C/$FMT-upstream-return.tsv")"
up_mark rb detail pending
up return --session rb --to detail --from-format "$FMT" </dev/null
ck "return control: after the reset the same return exits 0" "0" "$UP_RC"
case_end

case_begin "return-b-row-is-not-approval-either" "bin/review-loop-upstream"
# Paired with return-ignores-auto-a: a choice=B row does not stand in for the reset either.
seed rr
put_row rr 1 C1 "$SH" B "fix the intent"
C="$(up_ctl rr)"
W0="$(sum_of "$(up_ledger rr "$FMT")") $(sum_of "$C/$FMT-review-cycle.txt") $(sum_of "$(dec_file rr "$FMT")")"
up_mark rr detail in_progress
up return --session rr --to detail --from-format "$FMT" </dev/null
ck "return with a B row: exits 3 without the workflow reset, as with auto-a only" "3" "$UP_RC"
ck_has "return with a B row: stderr asks for the reset" "WORKFLOW_RESET_FROM_detail" "$UP_ERR"
ck "return with a B row: ledger, cycle and decisions.tsv are unchanged" "$W0" \
  "$(sum_of "$(up_ledger rr "$FMT")") $(sum_of "$C/$FMT-review-cycle.txt") $(sum_of "$(dec_file rr "$FMT")")"
ck "return with a B row: no return journal is left" "no" "$(yn test -e "$C/$FMT-upstream-return.tsv")"
up_mark rr detail pending
up return --session rr --to detail --from-format "$FMT" </dev/null
ck "return with a B row: after the reset the same return exits 0" "0" "$UP_RC"
case_end

echo ""
echo "Total: $PASS passed, $FAIL failed, $SKIP skipped"
[ "$FAIL" -eq 0 ]
