#!/usr/bin/env bash
# tests/bin/feature-2079-ledger-migration-parse.sh
# Tests: bin/lib/run-all-durations-consolidate.sh, bin/lib/run-all-durations.sh
# Tags: TL2, scope:issue-specific, ledger, host-identity, migration, durations, baseline, consolidate, retention, concurrency
# Dispatcher for the #2079 S7b n22 parse tables; split from feature-2079-ledger-migration.sh (#2723).
# TL3 gap (what this test does NOT catch):
# - a real Windows host switching between Git Bash, MSYS2 and a Windows update mid-week, or refusing a rename of a file another process holds open (stubbed mv)
# - several real run-all processes migrating or consolidating one shared ~/.claude/run-all at once
# - a real bin/run-tests-baseline run, or a pre-#2079 writer appending, over a real months-old ledger grown by real runs
# Mitigation: WORKFLOW_USER_VERIFIED preflight on a Windows host with an existing ledger.

set -uo pipefail
SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# shellcheck source=../lib/harness.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"
unset CLAUDE_CODE_SESSION_ID RUN_ALL_CACHE_DIR
. "$SCRIPT_CHECKOUT_ROOT/tests/bin/feature-2079-ledger-migration/_lib.sh"
for part in "$LM_PARTS"/*-cases.sh; do . "$part"; done

case_begin "n22-segment-name-table" "bin/lib/run-all-durations-consolidate.sh"
run_parse_name_cases
case_end

case_begin "n22-record-line-table" "bin/lib/run-all-durations-consolidate.sh"
run_parse_line_cases
case_end

case_begin "n22-header-line-table" "bin/lib/run-all-durations-consolidate.sh"
run_parse_header_cases
case_end

# #2455: the per-path key and row checks. The libraries are loaded in this shell from here on.
export RUN_ALL_CACHE_DIR="$LM_TMP/key-cache"
. "$SCRIPT_CHECKOUT_ROOT/bin/lib/run-all-parallelism.sh"
. "$SCRIPT_CHECKOUT_ROOT/bin/lib/run-all-durations.sh"
# shellcheck source=../lib/subshell-probe.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/subshell-probe.sh"
RUN_ALL_DUR_REPO_ID="abcdefgh12345678"
RUN_ALL_DUR_OS_ATTR="fixture"
RUN_ALL_DUR_SEGMENT="$LM_TMP/key-seg.log"
RUN_ALL_DUR_WRITE_OK=1

# `<label>|<key of root-relative path, - when rejected>|<append writes the row: 1/0>|<%b-escaped path>`.
KEY_ROWS='tab inside|-|0|t/a\tb.sh
tab first|-|0|\tt/a.sh
tab last|-|0|t/a.sh\t
CR inside|-|0|t/a\rb.sh
CR last|-|0|t/a.sh\r
tab and CR|-|0|t/a\t\rb.sh
pipe|-|0|t/a\0174b.sh
plain|t/plain.sh|1|t/plain.sh
letters t and r|t/trt/rr.sh|1|t/trt/rr.sh
space|t/a b.sh|1|t/a b.sh
non-ASCII|t/'$'\xe3\x83\x86\xe3\x82\xb9\xe3\x83\x88''.sh|1|t/'$'\xe3\x83\x86\xe3\x82\xb9\xe3\x83\x88''.sh
glob characters|t/a[t]*?.sh|1|t/a[t]*?.sh
backslash-t is two characters|t/a/tb.sh|1|t/a\\tb.sh
backslash-r is two characters|t/a/rb.sh|1|t/a\\rb.sh'

case_begin "n22-key-into-byte-table" "bin/lib/run-all-durations.sh"
while IFS='|' read -r _label _want _wrote _esc; do
  printf -v _p '%b' "$_esc"
  RUN_ALL_DUR_KEY_OUT="stale"
  run_all_dur_key_into "/fxroot/$_p" "/fxroot"; _rc=$?
  if [ "$_want" = "-" ]; then ck "key_into $_label: rejected" "1:" "$_rc:$RUN_ALL_DUR_KEY_OUT"
  else ck "key_into $_label: accepted" "0:$_want" "$_rc:$RUN_ALL_DUR_KEY_OUT"; fi
done <<<"$KEY_ROWS"
case_end

case_begin "n22-append-byte-table" "bin/lib/run-all-durations.sh"
while IFS='|' read -r _label _want _wrote _esc; do
  printf -v _p '%b' "$_esc"
  printf '#os fixture\n' >"$RUN_ALL_DUR_SEGMENT"
  run_all_dur_append "$_p" 7 PASS completed; _rc=$?
  _exp='#os fixture'
  [ "$_wrote" = 1 ] && _exp="$_exp"$'\n'"abcdefgh12345678|7|PASS|completed|$_p"
  ck "append $_label: rows written=$_wrote" "0:$_exp" "$_rc:$(cat "$RUN_ALL_DUR_SEGMENT")"
done <<<"$KEY_ROWS"
case_end

# key_probe <function> <args...> — the function over 3 calls; sets KP_N and KP_AT (the first place).
key_probe() {
  local log="$LM_TMP/subshell.log"
  : >"$log"
  subshell_probe_on "$log"
  "$@" >/dev/null 2>&1; "$@" >/dev/null 2>&1; "$@" >/dev/null 2>&1
  subshell_probe_off
  subshell_probe_count "$log"; KP_N="$SUBSHELL_PROBE_N"
  KP_AT=""; IFS= read -r KP_AT <"$log" || true
}
key_forker() { case "$1" in *"$(printf '\t')"*|*"$(printf '\r')"*) ;; esac; }

case_begin "n22-key-and-append-create-no-subshell" "bin/lib/run-all-durations.sh"
key_probe key_forker "t/plain.sh"
ck "positive control: the probe sees 2 builtin command substitutions per call" 6 "$KP_N"
key_probe run_all_dur_key_into "/fxroot/t/plain.sh" "/fxroot"
ck "run_all_dur_key_into: subshells in 3 calls (first at ${KP_AT##*/})" 0 "$KP_N"
key_probe run_all_dur_append "t/plain.sh" 7 PASS completed
ck "run_all_dur_append: subshells in 3 calls (first at ${KP_AT##*/})" 0 "$KP_N"
case_end

echo ""
echo "Total: PASS=$PASS FAIL=$FAIL"
[ "$FAIL" -eq 0 ]
