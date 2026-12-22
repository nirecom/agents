#!/usr/bin/env bash
# tests/bin/feature-2411-route-language-shapes.sh
# Tests: bin/find-tests-for-source.sh
# Tags: TL2, bin, test-route, test-language-registry, scope:issue-specific, dup-group-keep:time-hard-limit
# Issue #2411: the new file name shape of each language. The language filter cases are in
# feature-2411-route-language.sh.
# TL3 gap: /write-tests and /review-tests reading the new columns in a live run
# (mitigation: tests/bin/feature-2075-append-destination-skill-static.sh).
set -u

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# shellcheck source=../lib/harness.sh
source "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"

TMPBASE="$(make_tmp)"
readonly TMPBASE
trap 'rm -rf "$TMPBASE"' EXIT
harness_isolate "$TMPBASE/iso"
# shellcheck source=feature-2411-route-language/common.sh
. "$(dirname "${BASH_SOURCE[0]}")/feature-2411-route-language/common.sh"
# shellcheck source=feature-2411-route-language/shapes.sh
. "$(dirname "${BASH_SOURCE[0]}")/feature-2411-route-language/shapes.sh"

# #2455: with both flags on and a ledger that has rows, neither the external commands nor the
# subshells of one run may follow the number of test files.
# shellcheck source=../../bin/lib/run-all-parallelism.sh
. "$SCRIPT_CHECKOUT_ROOT/bin/lib/run-all-parallelism.sh"
# shellcheck source=../../bin/lib/run-all-durations.sh
. "$SCRIPT_CHECKOUT_ROOT/bin/lib/run-all-durations.sh"
WT_PROBE="$SCRIPT_CHECKOUT_ROOT/tests/lib/subshell-probe.sh"
WT_SHIM="$TMPBASE/wt-shim"
mkdir -p "$WT_SHIM"
# `sh`, not bash: a bash shim would load the BASH_ENV probe itself.
for _c in awk sort wc grep sed git node mktemp cygpath sha256sum shasum md5sum cksum mkdir rm mv sleep uname \
  hostname date cat touch stat head tail tr cut dirname basename; do
  _real="$(type -P "$_c")" || continue
  printf '#!/bin/sh\nprintf "%%s\\n" %s >>"$WT_CMD_LOG"\nexec "%s" "$@"\n' "$_c" "$_real" > "$WT_SHIM/$_c"
  chmod +x "$WT_SHIM/$_c"
done

# wt_repo <n> — n test files sharing src/common.sh, so every one is a candidate, and a ledger of
# three rows each: t2.sh is time HARD, the rest are quick.
wt_repo() {
  local r="$TMPBASE/wt-$1" d="$TMPBASE/wt-cache-$1/$RUN_ALL_DUR_DIRNAME" i j rid tok
  harness_git_init "$r"
  mkdir -p "$r/tests/bin" "$r/src" "$d"
  printf 'fixture\n' > "$r/src/common.sh"
  rid="$(RUN_ALL_DUR_REPO_ID=""; run_all_dur_repo_id "$r")"
  tok="$(run_all_dur_host_token)"
  for ((i = 1; i <= $1; i++)); do
    if [ "$i" -eq 1 ]; then j="src/common.sh"; else j="src/common.sh, src/u$i.sh"; fi
    printf '#!/usr/bin/env bash\n# Tests: %s\n# Tags: scope:common\necho fixture\n' "$j" > "$r/tests/bin/t$i.sh"
    for j in 1 2 3; do
      printf '%s|%s|PASS|completed|tests/bin/t%s.sh\n' "$rid" "$([ "$i" -eq 2 ] && echo 200 || echo 5)" "$i"
    done
  done > "$d/dur.$RUN_ALL_DUR_SCHEMA.$tok.20261101T000000-1.log"
}

# wt_run <n> <flag> <query> — sets WT_RC WT_OUT, and WT_CMDS / WT_SUBS: `<count> <name>` tallies.
wt_run() {
  export WT_CMD_LOG="$TMPBASE/wt-cmd.log"
  : > "$WT_CMD_LOG"; : > "$TMPBASE/wt-sub.log"
  WT_RC=0
  (
    cd "$NEUTRAL_CWD" || exit 99
    bash "$RWT" 100 env "PATH=$WT_SHIM:$PATH" "RUN_ALL_CACHE_DIR=$TMPBASE/wt-cache-$1" \
      "BASH_ENV=$WT_PROBE" "SUBSHELL_PROBE_LOG=$TMPBASE/wt-sub.log" \
      bash "$HELPER" --root "$TMPBASE/wt-$1" "$2" "$3" --with-language --with-time
  ) >"$TMPBASE/wt.out" 2>"$TMPBASE/wt.err" || WT_RC=$?
  WT_OUT="$(cat "$TMPBASE/wt.out")"
  WT_CMDS="$(LC_ALL=C sort "$WT_CMD_LOG" | uniq -c)"
  WT_SUBS="$(sed 's|.*/bin/|bin/|' "$TMPBASE/wt-sub.log" | LC_ALL=C sort | uniq -c)"
}
# wt_diff <a> <b> — the tally lines only one side has, on one line.
wt_diff() { diff <(printf '%s\n' "$1") <(printf '%s\n' "$2") | grep '^[<>]' | tr -s ' \n' ' ' | cut -c 1-900; }

wt_repo 30
wt_repo 120

case_begin "with-time-forks-do-not-follow-the-test-file-count" "bin/find-tests-for-source.sh"
for _q in "--sources src/common.sh" "--test-file tests/bin/t1.sh"; do
  wt_run 30 "${_q%% *}" "${_q#* }"; _rc30="$WT_RC"; _o30="$WT_OUT"; _c30="$WT_CMDS"; _s30="$WT_SUBS"
  wt_run 120 "${_q%% *}" "${_q#* }"
  assert_eq "$_q rc=$_rc30/$WT_RC" "$_q rc=0/0"
  # Positive controls: the ledger is read, and both counters see something.
  for _o in "$_o30" "$WT_OUT"; do
    case "$(col "$_o" 11)" in
      *t2.sh:HARD:median:3*) pass "$_q: the time column carries the ledger's median row" ;;
      *) fail "$_q: the ledger was not read" "time column: $(col "$_o" 11 | cut -c 1-200)" ;;
    esac
  done
  case "$_c30" in *" awk"*) pass "$_q: the shim counts awk" ;; *) fail "$_q: the shim sees no awk" "[$_c30]" ;; esac
  case "$_s30" in
    *"bin/find-tests-for-source.sh:"*) pass "$_q: the probe counts the helper's own subshells" ;;
    *) fail "$_q: the probe sees no subshell of the helper" "[$_s30]" ;;
  esac
  if [ "$_c30" = "$WT_CMDS" ]; then
    pass "$_q: external command launches identical for 30 and 120 test files"
  else
    fail "$_q: external command launches follow the test file count" "$(wt_diff "$_c30" "$WT_CMDS")"
  fi
  if [ "$_s30" = "$WT_SUBS" ]; then
    pass "$_q: subshells identical for 30 and 120 test files"
  else
    fail "$_q: subshells follow the test file count" "$(wt_diff "$_s30" "$WT_SUBS")"
  fi
done
case_end

echo ""
echo "Results: $PASS passed, $FAIL failed, $SKIP skipped"
if [ "$FAIL" -gt 0 ]; then
  exit 1
fi
exit 0
