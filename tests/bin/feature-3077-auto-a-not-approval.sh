#!/usr/bin/env bash
# tests/bin/feature-3077-auto-a-not-approval.sh
# Tests: bin/lib/concern-ledger/upstream-tag.sh, bin/lib/review-loop-upstream/list.sh, bin/review-loop-upstream
# Tags: TL2, review-loop, upstream-inconsistency, concern-ledger, issue-3077, scope:issue-specific, pwsh-not-required, issue-3038, review-cycle, return-journal, plans-dir, migration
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
# cyc_of <sid> [fmt] — the derived review cycle (#3038 S3-6: review-cycle.js), "rc=<n>" when it fails.
UP_CYC="$SCRIPT_CHECKOUT_ROOT/bin/lib/review-loop-upstream/review-cycle.js"
cyc_of() {
  local out rc=0
  out="$(run_with_timeout 30 node "$UP_CYC" --session "$1" --format "${2:-$FMT}" 2>/dev/null)" || rc=$?
  if [ "$rc" -eq 0 ]; then printf '%s' "${out%$'\r'}"; else printf 'rc=%s' "$rc"; fi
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
up_mark rb detail in_progress
# #3038 S3-5: the cycle is derived from the stream (review-cycle.js), never read from a cycle file.
W0="$(sum_of "$(up_ledger rb "$FMT")") $(cyc_of rb) $(sum_of "$(dec_file rb "$FMT")")"
ck "return: the derived cycle reads before the return (precondition)" "1" "$(cyc_of rb)"
up return --session rb --to detail --from-format "$FMT" </dev/null
ck "return: exits 3 without the workflow reset" "3" "$UP_RC"
ck_has "return: stderr asks for the reset" "WORKFLOW_RESET_FROM_detail" "$UP_ERR"
ck "return: ledger, cycle and decisions.tsv are unchanged" "$W0" \
  "$(sum_of "$(up_ledger rb "$FMT")") $(cyc_of rb) $(sum_of "$(dec_file rb "$FMT")")"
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
up_mark rr detail in_progress
W0="$(sum_of "$(up_ledger rr "$FMT")") $(cyc_of rr) $(sum_of "$(dec_file rr "$FMT")")"
ck "return with a B row: the derived cycle reads before the return (precondition)" "1" "$(cyc_of rr)"
up return --session rr --to detail --from-format "$FMT" </dev/null
ck "return with a B row: exits 3 without the workflow reset, as with auto-a only" "3" "$UP_RC"
ck_has "return with a B row: stderr asks for the reset" "WORKFLOW_RESET_FROM_detail" "$UP_ERR"
ck "return with a B row: ledger, cycle and decisions.tsv are unchanged" "$W0" \
  "$(sum_of "$(up_ledger rr "$FMT")") $(cyc_of rr) $(sum_of "$(dec_file rr "$FMT")")"
ck "return with a B row: no return journal is left" "no" "$(yn test -e "$C/$FMT-upstream-return.tsv")"
up_mark rr detail pending
up return --session rr --to detail --from-format "$FMT" </dev/null
ck "return with a B row: after the reset the same return exits 0" "0" "$UP_RC"
case_end

# #3038 T4b (detail S3-8): cmd_return keeps only `op` and `done` rows in its journal; a re-run resumes
# from them, an older journal with `target` rows still resumes, and the old cycle file is never read
# and is removed. T6 (S5-1): return finalizes a round-bearing ledger with WORKFLOW_PLANS_DIR unset.
# ready <sid> — the state exists before list (the cycle is derived from it), one listed C1, detail reset.
ready() { up_mark "$1" detail in_progress; seed "$1"; up_mark "$1" detail pending; }
# journal <sid> <row>... — a return journal left by an interrupted run (one TSV row per argument).
journal() { local s="$1"; shift; printf '%s\n' "$@" > "$(up_ctl "$s")/$FMT-upstream-return.tsv"; }
JSON_OF() { printf '%s/%s-unresolved-concerns.json' "$(up_ctl "$1")" "$FMT"; }
TAB=$'\t'

case_begin "return-resumes-from-done-rows" "bin/review-loop-upstream"
ready ri
journal ri "op${TAB}$FMT${TAB}detail" "done${TAB}$FMT${TAB}finalized"
up return --session ri --to detail --from-format "$FMT" </dev/null
ck "resume: a journal without target rows resumes (exit 0)" "0" "$UP_RC"
ck "resume: the done finalize stage is not repeated" "no" "$(yn test -e "$(JSON_OF ri)")"
ck "resume: the pending clear stage runs (ledger removed)" "no" "$(yn test -e "$(up_ledger ri "$FMT")")"
ck "resume: the journal is removed at the end" "no" "$(yn test -e "$(up_ctl ri)/$FMT-upstream-return.tsv")"
ready rd
L0="$(sum_of "$(up_ledger rd "$FMT")")"
journal rd "op${TAB}$FMT${TAB}detail" "done${TAB}$FMT${TAB}finalized" "done${TAB}$FMT${TAB}cleared" "done${TAB}$FMT${TAB}returned"
up return --session rd --to detail --from-format "$FMT" </dev/null
ck "resume: a format already marked returned is left alone (exit 0)" "0" "$UP_RC"
ck "resume: its ledger is untouched" "$L0" "$(sum_of "$(up_ledger rd "$FMT")")"
up return --session rd --to detail --from-format "$FMT" </dev/null
ck "resume: a second run after completion still exits 0" "0" "$UP_RC"
case_end

case_begin "return-resumes-old-target-journal" "bin/review-loop-upstream"
ready ro
L0="$(sum_of "$(up_ledger ro "$FMT")")"
journal ro "op${TAB}$FMT${TAB}detail" "target${TAB}$FMT${TAB}2" "done${TAB}$FMT${TAB}finalized" "done${TAB}$FMT${TAB}cleared"
up return --session ro --to detail --from-format "$FMT" </dev/null
ck "old journal: a journal with target rows from the old version resumes (exit 0)" "0" "$UP_RC"
ck "old journal: the done stages are not repeated (ledger untouched)" "$L0" "$(sum_of "$(up_ledger ro "$FMT")")"
ck "old journal: no cycle file is written" "no" "$(yn test -e "$(up_ctl ro)/$FMT-review-cycle.txt")"
ck "old journal: the journal is removed" "no" "$(yn test -e "$(up_ctl ro)/$FMT-upstream-return.tsv")"
case_end

case_begin "return-drops-old-cycle-file" "bin/review-loop-upstream"
ready rc
printf 'not-a-cycle\n' > "$(up_ctl rc)/$FMT-review-cycle.txt"
printf '5\n' > "$(up_ctl rc)/security-plan-review-cycle.txt"
up return --session rc --to detail --from-format "$FMT" </dev/null
ck "old cycle file: an unreadable old file is not read (exit 0)" "0" "$UP_RC"
ck "old cycle file: removed by the return" "no" "$(yn test -e "$(up_ctl rc)/$FMT-review-cycle.txt")"
ck "old cycle file: removed for every returned format" "no" "$(yn test -e "$(up_ctl rc)/security-plan-review-cycle.txt")"
case_end

case_begin "return-finalizes-without-plans-dir" "bin/review-loop-upstream"
# T6: HOME is a temp dir and WORKFLOW_PLANS_DIR is cleared on the one return call only.
UP_HOME="$UP_ROOT/home"
mkdir -p "$UP_HOME"
ready rp
UP_RC=0
UP_OUT="$(run_with_timeout 60 env -u WORKFLOW_PLANS_DIR HOME="$UP_HOME" bash "$UP_CLI" return --session rp --to detail --from-format "$FMT" </dev/null 2>"$UP_ROOT/up.err")" || UP_RC=$?
UP_ERR="$(cat "$UP_ROOT/up.err" 2>/dev/null)"
ck "no plans dir: return exits 0 (finalize gets the plans dir)" "0" "$UP_RC"
ck_lacks "no plans dir: no finalize failure" "finalize of" "$UP_ERR"
ck "no plans dir: the unresolved-concerns artifact is written" "yes" "$(yn test -s "$(JSON_OF rp)")"
ready rs
up return --session rs --to detail --from-format "$FMT" </dev/null
ck "plans dir set: return exits 0" "0" "$UP_RC"
ck "plans dir set: the same artifact is written" "yes" "$(yn test -s "$(JSON_OF rs)")"
case_end

echo ""
echo "Total: $PASS passed, $FAIL failed, $SKIP skipped"
[ "$FAIL" -eq 0 ]
