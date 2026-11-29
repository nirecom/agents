#!/usr/bin/env bash
# tests/bin/bin-run-tests-baseline-decide-shadow-fault-fail.sh
# Tests: bin/lib/run-tests-baseline-decide-shadow.sh
# Tags: run-tests, baseline, decide-shadow, cli, scope:common, pwsh-not-required, TL2
# #3068 in-run shadow (b): checks that even when the shadow fails via the seam RUN_TESTS_BASELINE_DECIDE_SHADOW_FAULT_FOR_TEST=fail,
# the CLI's exit, stdout and state keep the current code's values (variant expect), SUMMARY keeps
# skipped=failed, and no shadow file is left in TMP_BASE.
# Case bodies: bin-run-tests-baseline-decide-shadow-isolation/{fault,_lib}.sh.

set -uo pipefail
SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# shellcheck source=./feature-2431-run-tests-baseline/_cache.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/bin/feature-2431-run-tests-baseline/_cache.sh"
# shellcheck source=../lib/harness.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"
harness_isolate "$(make_tmp)"
SI_SUB="$SCRIPT_CHECKOUT_ROOT/tests/bin/bin-run-tests-baseline-decide-shadow-isolation"
# shellcheck source=./bin-run-tests-baseline-decide-shadow-isolation/_lib.sh
. "$SI_SUB/_lib.sh"
# shellcheck source=./bin-run-tests-baseline-decide-shadow-isolation/fault.sh
. "$SI_SUB/fault.sh"

case_begin "isolation-fault-fail-keeps-exit-stdout-state" "bin/lib/run-tests-baseline-decide-shadow.sh"
si_case_fault_fail
case_end

# #3071: a replaced branch word (RTB_LIVE_BR_OLD_*) stays an unrecorded COMPARED row when the shadow skips the run
# (budget-short / failed / timed-out), and the RUN direction is old-vs-decide only while a live layer is on and no
# live batch fell back. The driver sources the CLI's libs, fills three tests (b replaced when DRV_OVERRIDE=1),
# then calls the real compare (or _rtb_decide_shadow_prepare when DRV_MODE=prepare).
BW_DRIVER="$TMPROOT/bw-driver.sh"
cat >"$BW_DRIVER" <<'DRIVER'
set -uo pipefail
for _lib in ledger timeout worktree exec homeref branch rename compare classify live; do
  . "$1/bin/lib/run-tests-baseline-$_lib.sh" || exit 98
done
TESTS=(tests/a.sh tests/b.sh tests/c.sh) RUN_REL=() RUN_OLD=() B2="" HEAD_SHA=h LOGDIR="$DRV_LOGDIR" ROOT="$DRV_ROOT"
CLS=(preexisting broken broken) DET=(fails-at-base-exit-1 passes-at-base passes-at-base)
if [[ "${DRV_OVERRIDE:-0}" == 1 ]]; then
  RTB_LIVE_BR_OLD_WORD[1]=pass-after-other RTB_LIVE_BR_OLD_CLS[1]=passes-alone-on-branch RTB_LIVE_BR_OLD_DET[1]=$'exit-1\tthen-pass'
fi
RTB_LIVE_FELL_BACK="${DRV_FELL_BACK:-0}"
[[ -z "${DRV_CAP:-}" ]] || RTB_DECIDE_SHADOW_CAP_SECONDS="$DRV_CAP"
[[ -z "${DRV_SECONDS:-}" ]] || SECONDS="$DRV_SECONDS"
if [[ "${DRV_MODE:-}" == prepare ]]; then
  ORACLE_CLS[0]=undetermined ORACLE_DET[0]=root-decoy-hit-at-base
  _rtb_decide_shadow_prepare "$DRV_ROOT" "$DRV_ROOT/prepared.tsv"
else
  rtb_decide_shadow_compare_before_handoff
fi
DRIVER

# bw_run <label> [VAR=val...] — the driver in its own cache; sets BW_RC, BW_ERR, BW_LOG (the divergence log), BW_DIR.
bw_run() {
  BW_DIR="$TMPROOT/bw-$1"; shift
  rm -rf "$BW_DIR"; mkdir -p "$BW_DIR/cache" "$BW_DIR/logs"
  BW_RC=0
  (cd "$TMPROOT" && env -u RUN_TESTS_BASELINE_DECIDE_SHADOW_FAULT_FOR_TEST -u RTB_LIVE_LAYERS_DEFAULT -u RTB_BUDGET_TOTAL \
    -u RUN_TESTS_BASELINE_DECIDE_LIVE RUN_TESTS_BASELINE_DECIDE_SHADOW=on RUN_ALL_CACHE_DIR="$BW_DIR/cache" \
    DRV_LOGDIR="$BW_DIR/logs/run" DRV_ROOT="$BW_DIR" "$@" bash "$SI_RWT" 60 bash "$BW_DRIVER" "$SCRIPT_CHECKOUT_ROOT" \
    2>"$BW_DIR/stderr") || BW_RC=$?
  BW_ERR="$(cat "$BW_DIR/stderr")"
  BW_LOG="$(find "$BW_DIR/cache/baseline/decide-shadow" -maxdepth 1 -name 'divergence-*.tsv' 2>/dev/null | head -n 1)"
}
# bw_has <what> <exact line> — passes when the divergence log has that line.
bw_has() {
  if [[ -n "$BW_LOG" ]] && grep -qxF -- "$2" "$BW_LOG"; then pass "$1"
  else fail "$1" "line [$2] not in log [$BW_LOG]: $(cat "$BW_LOG" 2>/dev/null); stderr: $BW_ERR"; fi
}
T=$'\t'
BW_B_ROW="$(printf 'COMPARED\ttests/b.sh\tpasses-alone-on-branch\texit-1\\tthen-pass branch-word=pass-after-other\tbroken\tpasses-at-base\tunrecorded\tnull\tnull\t-')"

case_begin "branch-word-unrecorded-on-skip" "bin/lib/run-tests-baseline-decide-shadow.sh"
while IFS='|' read -r reason envs; do
  [[ -n "$reason" && "${reason#\#}" == "$reason" ]] || continue
  read -r -a extra <<<"$envs"
  bw_run "skip-$reason" DRV_OVERRIDE=1 "${extra[@]}"
  bw_has "$reason: the replaced branch word is an unrecorded COMPARED row (detail escaped)" "$BW_B_ROW"
  bw_has "$reason: an untouched test is NO_COMPARISON $reason" "$(printf 'NO_COMPARISON\ttests/a.sh\t%s' "$reason")"
  bw_has "$reason: so is the other one" "$(printf 'NO_COMPARISON\ttests/c.sh\t%s' "$reason")"
  if grep -qE "^SUMMARY${T}compared=1${T}matched=0${T}recorded=0${T}unrecorded=1${T}no_comparison=2${T}skipped=$reason${T}elapsed_ms=[0-9]+\$" "$BW_LOG" 2>/dev/null
  then pass "$reason: SUMMARY counts the row as compared and unrecorded"; else fail "$reason: SUMMARY" "$(grep '^SUMMARY' "$BW_LOG" 2>/dev/null)"; fi
  if [[ "$BW_ERR" == *"decide shadow: compared=1 unrecorded=1 no_comparison=2 log="* ]]; then pass "$reason: the stderr line has the same counts"
  else fail "$reason: stderr counts" "$BW_ERR"; fi
  if [[ "$(grep -c '^COMPARED' "$BW_LOG" 2>/dev/null)" -eq 1 ]]; then pass "$reason: exactly one COMPARED row"; else fail "$reason: COMPARED rows" "$(cat "$BW_LOG")"; fi
done <<'TABLE'
# reason|driver env
budget-short|DRV_SECONDS=590
failed|RUN_TESTS_BASELINE_DECIDE_SHADOW_FAULT_FOR_TEST=fail
timed-out|RUN_TESTS_BASELINE_DECIDE_SHADOW_FAULT_FOR_TEST=hang DRV_CAP=1
TABLE
case_end

case_begin "branch-word-none-skip-counts" "bin/lib/run-tests-baseline-decide-shadow.sh"
bw_run skip-none DRV_OVERRIDE=0 RUN_TESTS_BASELINE_DECIDE_SHADOW_FAULT_FOR_TEST=fail
bw_has "no replaced word: tests/b.sh is NO_COMPARISON failed" "$(printf 'NO_COMPARISON\ttests/b.sh\tfailed')"
if [[ "$(grep -c '^COMPARED' "$BW_LOG" 2>/dev/null)" -eq 0 && "$BW_ERR" == *"compared=0 unrecorded=0 no_comparison=3 log="* ]]
then pass "no replaced word: zero compared, three no comparison"; else fail "no replaced word counts" "$BW_ERR"; fi
case_end

case_begin "shadow-direction-fell-back" "bin/lib/run-tests-baseline-decide-shadow.sh"
# path: skip = budget-short skip log, node = the real node CLI. Only on + no fallback is old-vs-decide.
while IFS='|' read -r label path envs want; do
  [[ -n "$label" && "${label#\#}" == "$label" ]] || continue
  read -r -a extra <<<"$envs"
  [[ "$path" == skip ]] && extra+=(DRV_SECONDS=590)
  bw_run "dir-$path-${label// /-}" DRV_OVERRIDE=1 "${extra[@]}"
  if [[ -n "$BW_LOG" ]] && grep -qE "^RUN${T}[0-9]+${T}h${T}-${T}format=v2${T}direction=$want\$" "$BW_LOG"; then pass "direction ($path): $label -> $want"
  else fail "direction ($path): $label" "want $want; log: $(cat "$BW_LOG" 2>/dev/null); stderr: $BW_ERR"; fi
  [[ "$path" == node ]] && bw_has "direction ($path): $label: node writes the replaced word as unrecorded" "$BW_B_ROW"
done <<'TABLE'
# label|path|driver env|direction
switch unset, no fallback|skip|DRV_FELL_BACK=0|old-vs-decide
switch on, a batch fell back|skip|RUN_TESTS_BASELINE_DECIDE_LIVE=on DRV_FELL_BACK=1|decide-vs-old
switch off|skip|RUN_TESTS_BASELINE_DECIDE_LIVE=off DRV_FELL_BACK=0|decide-vs-old
switch on, no fallback|node|RUN_TESTS_BASELINE_DECIDE_LIVE=on DRV_FELL_BACK=0|old-vs-decide
switch unset, a batch fell back|node|DRV_FELL_BACK=1|decide-vs-old
switch off|node|RUN_TESTS_BASELINE_DECIDE_LIVE=off DRV_FELL_BACK=0|decide-vs-old
TABLE
case_end

case_begin "shadow-prepare-11-columns" "bin/lib/run-tests-baseline-decide-shadow.sh"
bw_run prepare DRV_OVERRIDE=1 DRV_MODE=prepare
got="$(awk -F '\t' '{ printf "%s:%s:%s:%s:%s:%s;", NF, $5, $6, $9, $10, $11 }' "$BW_DIR/prepared.tsv" 2>/dev/null)"
want='11:undetermined:root-decoy-hit-at-base:::;11:broken:passes-at-base:pass-after-other:passes-alone-on-branch:exit-1\tthen-pass;11:broken:passes-at-base:::;'
if [[ "$BW_RC" -eq 0 && "$got" == "$want" ]]; then pass "prepare: 11 columns, old branch word / class / escaped detail in 9-11"
else fail "prepare columns" "want [$want] got [$got] rc=$BW_RC stderr: $BW_ERR"; fi
case_end

echo ""
echo "Total: $PASS passed, $FAIL failed"
[ "$FAIL" -eq 0 ]
