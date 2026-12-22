#!/usr/bin/env bash
# tests/bin/feature-2932-route-time-hard-limit.sh
# Tests: bin/find-tests-for-source.sh, bin/lib/test-route-destination.sh, bin/lib/test-route-destination/time.sh
# Tags: TL2, bin, test-route, durations, heavy-judge, scope:issue-specific
# Issue #2932: under --with-time an append candidate whose own duration ledger says HARD is
# excluded like an over-size one; when time alone empties the viable set the row says
# `time-hard-limit`. WARN only advises. No ledger means the rows of today.
# TL3 gap: a ledger grown by real run-all runs on this host (mitigation: the fixture segment
# is written through the same repo-id / host-token functions the writer uses).
set -u

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# shellcheck source=../lib/harness.sh
source "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"

TMPBASE="$(make_tmp)"
readonly TMPBASE
trap 'rm -rf "$TMPBASE"' EXIT
harness_isolate "$TMPBASE/iso"
export CLAUDE_TRANSCRIPT_BASE_DIR="$TMPBASE/transcripts"
LEDGER_CACHE="$TMPBASE/cache-ledger"
EMPTY_CACHE="$TMPBASE/cache-empty"
export RUN_ALL_CACHE_DIR="$LEDGER_CACHE"
mkdir -p "$CLAUDE_TRANSCRIPT_BASE_DIR" "$LEDGER_CACHE" "$EMPTY_CACHE"
unset CLAUDE_CODE_SESSION_ID GIT_DIR GIT_WORK_TREE TEST_LANES_HELD TEST_LANES FIND_TESTS_CORPUS_CACHE \
  TEST_LANES_TTL TEST_LANES_HEARTBEAT TEST_LANES_WAIT_INTERVAL TEST_LANES_WAIT_CAP \
  TEST_MAX_LANES_PER_HOST RUN_ALL_LANES_LIB
# --- BEGIN temporary: retired TEST_MAX_JOBS_* keys warning, test jobs -> lanes migration added 2026-12-16 ---
# deletion-condition: the user confirms no .env, .env.local or shell profile on any of their hosts still sets a TEST_MAX_JOBS_* key
unset TEST_MAX_JOBS_PER_HOST TEST_MAX_JOBS_PER_RUN TEST_MAX_JOBS_MAINTENANCE
# --- END temporary: retired TEST_MAX_JOBS_* keys warning, test jobs -> lanes migration ---
# The real .env must never reach the retired-key check of a fixture run-all.
export RUN_ALL_RETIRED_KEYS_CMD=true

HELPER="$SCRIPT_CHECKOUT_ROOT/bin/find-tests-for-source.sh"
TIME_LIB="$SCRIPT_CHECKOUT_ROOT/bin/lib/test-route-destination/time.sh"
# shellcheck source=../../bin/lib/test-dup-group.sh
. "$SCRIPT_CHECKOUT_ROOT/bin/lib/test-dup-group.sh"
# shellcheck source=../../bin/lib/run-all-parallelism.sh
. "$SCRIPT_CHECKOUT_ROOT/bin/lib/run-all-parallelism.sh"
# shellcheck source=../../bin/lib/run-all-durations.sh
. "$SCRIPT_CHECKOUT_ROOT/bin/lib/run-all-durations.sh"

NEUTRAL_CWD="$TMPBASE/neutral"
REPO="$TMPBASE/repo"
EMPTY_PATH_DIR="$TMPBASE/empty-path"
mkdir -p "$NEUTRAL_CWD" "$EMPTY_PATH_DIR"
harness_git_init "$REPO"
mkdir -p "$REPO/tests/bin" "$REPO/src"
T="tests/bin"
HARD_MAX=100

# mk <name-under-tests/bin> <tests-csv> [<filler lines>] — a bash test file.
mk() {
  local i
  printf '#!/usr/bin/env bash\n# Tests: %s\n# Tags: scope:common\necho fixture\n' "$2" > "$REPO/$T/$1"
  for ((i = 0; i < ${3:-0}; i++)); do printf 'echo %s\n' "$i" >> "$REPO/$T/$1"; done
}
for _f in src/th.sh src/mx.sh src/tw.sh src/tq.sh src/tn.sh src/mix.sh src/ad.sh src/ov.sh; do printf 'fixture\n' > "$REPO/$_f"; done
# #2685 S6 --add-lines: ad.sh is 94 lines (under HARD_MAX), ov.sh 124 lines (already over).
mk ad.sh "src/ad.sh" 90
mk ov.sh "src/ov.sh" 120
mk mixh.sh "src/mix.sh"
mk mixq.sh "src/mix.sh"
mk th.sh "src/th.sh"
mk mx-size.sh "src/mx.sh" 120
mk mx-time.sh "src/mx.sh"
mk tw.sh "src/tw.sh"
mk tq.sh "src/tq.sh"
mk tn.sh "src/tn.sh"

# The ledger: one segment of this host, every row PASS|completed. Medians 200/200/100/40, so
# the suite median is 150 and no relative criterion fires; tn.sh has no series at all.
LEDGER_RID="$(run_all_dur_repo_id "$REPO")"
LEDGER_TOK="$(run_all_dur_host_token)"
DUR_DIR="$LEDGER_CACHE/$RUN_ALL_DUR_DIRNAME"
mkdir -p "$DUR_DIR"
SEG="$DUR_DIR/dur.$RUN_ALL_DUR_SCHEMA.$LEDGER_TOK.20261101T000000-1.log"
printf '#os %s\n' "${RUN_ALL_DUR_OS_ATTR:-$(run_all_os_attr)}" > "$SEG"
for _row in "th.sh:200" "mx-time.sh:200" "tw.sh:100" "tq.sh:40" "mixh.sh:200" "mixq.sh:40"; do
  for _n in 1 2 3; do
    printf '%s|%s|PASS|completed|%s\n' "$LEDGER_RID" "${_row##*:}" "$T/${_row%%:*}" >> "$SEG"
  done
done

Q_TH="src/th.sh"; Q_MX="src/mx.sh"; Q_TW="src/tw.sh"
QUERIES=("$Q_TH" "$Q_MX" "$Q_TW")

# run_h <cache-dir> <with-time 0|1> <query>... — one helper run. Sets H_RC H_OUT H_ERR.
# H_EXTRA: more helper arguments (e.g. --add-lines <n>), put before the queries.
H_EXTRA=()
run_h() {
  local cache="$1" with="$2" q
  shift 2
  local -a args=(--root "$REPO" --hard-max "$HARD_MAX" ${H_EXTRA[@]+"${H_EXTRA[@]}"})
  for q in "$@"; do args+=(--sources "$q"); done
  [ "$with" = 1 ] && args+=(--with-time)
  H_RC=0
  (
    cd "$NEUTRAL_CWD" || exit 99
    export RUN_ALL_CACHE_DIR="$cache"
    bash "$RWT" 100 bash "$HELPER" "${args[@]}"
  ) >"$TMPBASE/h.out" 2>"$TMPBASE/h.err" || H_RC=$?
  H_OUT="$(cat "$TMPBASE/h.out")"
  H_ERR="$(cat "$TMPBASE/h.err")"
}

row() { printf '%s\n' "$1" | sed -n "$(($2 + 1))p"; }
col() { printf '%s\n' "$1" | cut -f "$2"; }

# files_of <list column> — the file paths of columns 6-8, sorted, comma-joined; `-` when empty.
files_of() {
  local colv="$1" e
  local -a outer=() inner=() res=()
  if [ -z "$colv" ] || [ "$colv" = "-" ]; then printf '%s' "$colv"; return 0; fi
  tdg_split_escaped_csv "$colv" outer 2>/dev/null
  for e in "${outer[@]}"; do
    inner=()
    tdg_split_escaped_csv "$e" inner 2>/dev/null
    res+=("${inner[0]}")
  done
  printf '%s\n' "${res[@]}" | LC_ALL=C sort | paste -sd, -
}

# time_elems <time column> — its unescaped elements, sorted, comma-joined.
time_elems() {
  local colv="$1"
  local -a outer=()
  if [ -z "$colv" ] || [ "$colv" = "-" ]; then printf '%s' "$colv"; return 0; fi
  tdg_split_escaped_csv "$colv" outer 2>/dev/null
  printf '%s\n' "${outer[@]}" | LC_ALL=C sort | paste -sd, -
}

run_h "$LEDGER_CACHE" 1 "${QUERIES[@]}"; L_OUT="$H_OUT"; L_RC="$H_RC"; L_ERR="$H_ERR"
run_h "$EMPTY_CACHE" 1 "${QUERIES[@]}"; E_OUT="$H_OUT"; E_RC="$H_RC"; E_ERR="$H_ERR"
run_h "$EMPTY_CACHE" 0 "${QUERIES[@]}"; B_OUT="$H_OUT"; B_RC="$H_RC"

case_begin "time-hard-only-candidate-is-new-time-hard-limit" "bin/lib/test-route-destination.sh"
assert_eq "ledger run rc=$L_RC err=$L_ERR" "ledger run rc=0 err="
_r="$(row "$L_OUT" 0)"
assert_eq "$Q_TH -> $(col "$_r" 2)/$(col "$_r" 3)" "$Q_TH -> new/time-hard-limit"
assert_eq "$Q_TH target=$(col "$_r" 4)" "$Q_TH target=-"
assert_eq "$Q_TH viable=$(files_of "$(col "$_r" 7)")" "$Q_TH viable=-"
assert_eq "$Q_TH excluded=$(files_of "$(col "$_r" 8)")" "$Q_TH excluded=$T/th.sh"
case_end

# #2685 S6: size no longer excludes; time HARD still does and outranks size.
case_begin "time-hard-excluded-over-size-one-is-split-then-append" "bin/lib/test-route-destination.sh"
_r="$(row "$L_OUT" 1)"
assert_eq "$Q_MX -> $(col "$_r" 2)/$(col "$_r" 3)/$(col "$_r" 4)" "$Q_MX -> append/split-then-append/$T/mx-size.sh"
assert_eq "$Q_MX viable=$(files_of "$(col "$_r" 7)")" "$Q_MX viable=$T/mx-size.sh"
assert_eq "$Q_MX excluded=$(files_of "$(col "$_r" 8)")" "$Q_MX excluded=$T/mx-time.sh"
case_end

case_begin "time-warn-candidate-stays-viable" "bin/lib/test-route-destination.sh"
_r="$(row "$L_OUT" 2)"
assert_eq "$Q_TW -> $(col "$_r" 2)/$(col "$_r" 3)/$(col "$_r" 4)" "$Q_TW -> append/exact/$T/tw.sh"
assert_eq "$Q_TW viable=$(files_of "$(col "$_r" 7)")" "$Q_TW viable=$T/tw.sh"
assert_eq "$Q_TW excluded=$(col "$_r" 8)" "$Q_TW excluded=-"
case_end

run_h "$LEDGER_CACHE" 1 src/tn.sh src/tq.sh src/mix.sh; V_OUT="$H_OUT"; V_RC="$H_RC"; V_ERR="$H_ERR"

case_begin "time-unknown-and-quiet-candidates-stay-viable" "bin/lib/test-route-destination.sh"
assert_eq "viable run rc=$V_RC err=$V_ERR" "viable run rc=0 err="
_r="$(row "$V_OUT" 0)"
assert_eq "src/tn.sh (tier ?) -> $(col "$_r" 2)/$(col "$_r" 3)/$(col "$_r" 4)" "src/tn.sh (tier ?) -> append/exact/$T/tn.sh"
assert_eq "src/tn.sh excluded=$(col "$_r" 8)" "src/tn.sh excluded=-"
_r="$(row "$V_OUT" 1)"
assert_eq "src/tq.sh (tier -) -> $(col "$_r" 2)/$(col "$_r" 3)/$(col "$_r" 4)" "src/tq.sh (tier -) -> append/exact/$T/tq.sh"
assert_eq "src/tq.sh excluded=$(col "$_r" 8)" "src/tq.sh excluded=-"
case_end

case_begin "hard-and-quiet-candidates-exclude-only-the-hard-one" "bin/lib/test-route-destination.sh"
_r="$(row "$V_OUT" 2)"
assert_eq "src/mix.sh -> $(col "$_r" 2)/$(col "$_r" 3)/$(col "$_r" 4)" "src/mix.sh -> append/exact/$T/mixq.sh"
assert_eq "src/mix.sh viable=$(files_of "$(col "$_r" 7)")" "src/mix.sh viable=$T/mixq.sh"
assert_eq "src/mix.sh excluded=$(files_of "$(col "$_r" 8)")" "src/mix.sh excluded=$T/mixh.sh"
case_end

case_begin "no-ledger-rows-equal-the-baseline" "bin/find-tests-for-source.sh"
assert_eq "baseline rc=$B_RC" "baseline rc=0"
assert_eq "no-ledger --with-time rc=$E_RC err=$E_ERR" "no-ledger --with-time rc=0 err="
assert_eq "baseline $Q_TH -> $(col "$(row "$B_OUT" 0)" 2)/$(col "$(row "$B_OUT" 0)" 3)" "baseline $Q_TH -> append/exact"
assert_eq "baseline $Q_MX target=$(col "$(row "$B_OUT" 1)" 4)" "baseline $Q_MX target=$T/mx-time.sh"
if [ -n "$E_OUT" ] && [ "$(printf '%s\n' "$E_OUT" | cut -f 1-8)" = "$B_OUT" ]; then
  pass "no ledger: columns 1-8 under --with-time equal the run without the flag"
else
  fail "no ledger columns 1-8" "differ from the run without the flag"
fi
case_end

case_begin "with-time-adds-a-last-time-column" "bin/find-tests-for-source.sh"
assert_eq "field counts=$(printf '%s\n' "$L_OUT" | awk -F'\t' '{print NF}' | sort -u | paste -sd, -)" "field counts=9"
assert_eq "$Q_TH time=$(time_elems "$(col "$(row "$L_OUT" 0)" 9)")" "$Q_TH time=$T/th.sh:HARD:median:3"
assert_eq "$Q_MX time=$(time_elems "$(col "$(row "$L_OUT" 1)" 9)")" \
  "$Q_MX time=$T/mx-size.sh:?:-:0,$T/mx-time.sh:HARD:median:3"
assert_eq "$Q_TW time=$(time_elems "$(col "$(row "$L_OUT" 2)" 9)")" "$Q_TW time=$T/tw.sh:WARN:median:3"
case_end

# The tier lookup, driven straight from the sourced lib with PATH emptied and the command
# hash cleared, so any external command (a fork) inside trd_time_tier breaks the answer.
# shellcheck disable=SC2016 # expanded by the driver shell
TIER_DRIVER='
set -u
. "$1/bin/lib/test-route-destination.sh" || exit 3
[ -f "$1/bin/lib/test-route-destination/time.sh" ] || { echo "time.sh absent" >&2; exit 4; }
. "$1/bin/lib/test-route-destination/time.sh" || exit 5
TRD_ROOT="$2"
trd_time_prepare "$2" || exit 6
shift 3
_saved="$PATH"
for p in "$@"; do
  TRD_TIME_TIER=""
  PATH="$EMPTY_PATH_DIR"; hash -r
  trd_time_tier "$p" >"$TIER_OUT" 2>/dev/null
  PATH="$_saved"; hash -r
  IFS= read -r got <"$TIER_OUT" || got=""
  [ -n "$got" ] || got="${TRD_TIME_TIER-}"
  printf "%s=%s\n" "$p" "$got"
done
'
T_RC=0
( cd "$REPO" || exit 99
  export RUN_ALL_CACHE_DIR="$LEDGER_CACHE" EMPTY_PATH_DIR TIER_OUT="$TMPBASE/tier.one"
  bash "$RWT" 60 bash -c "$TIER_DRIVER" _ "$SCRIPT_CHECKOUT_ROOT" "$REPO" - \
    "$T/th.sh" "$T/tw.sh" "$T/tq.sh" "$T/tn.sh"
) >"$TMPBASE/tier.out" 2>"$TMPBASE/tier.err" || T_RC=$?
T_OUT="$(cat "$TMPBASE/tier.out")"
T_ERR="$(cat "$TMPBASE/tier.err")"

case_begin "time-tier-lookup-is-fork-free" "bin/lib/test-route-destination/time.sh"
assert_eq "driver rc=$T_RC err=$T_ERR" "driver rc=0 err="
assert_eq "$(printf '%s\n' "$T_OUT" | paste -sd' ' -)" \
  "$T/th.sh=HARD $T/tw.sh=WARN $T/tq.sh=- $T/tn.sh=?"
case_end

# #2455: the lookup over a judged corpus of any path, driven through trd_time_prepare with
# thj_judge replaced by a file of ready rows (time.sh loads the real one only when undeclared).
# mode `table`: one `<stdout>:<TRD_TIME_TIER>:<TRD_TIME_ROW, tabs as />` line per query file line.
# mode `cost`: `<CPU us per lookup of the queried path> <lookups timed> <TRD_TIME_ROW, tabs as />`.
LOOKUP_DRIVER="$TMPBASE/lookup-driver.sh"
cat > "$LOOKUP_DRIVER" <<'LOOKUPDRIVER'
set -u
. "$1/bin/lib/test-route-destination.sh" || exit 3
. "$1/tests/lib/subshell-probe.sh" || exit 3
thj_judge() { cat "$LK_ROWS" >"$3"; }
. "$1/bin/lib/test-route-destination/time.sh" || exit 5
trd_time_prepare "$2" || exit 6
tab=$'\t'
# ms <TIMEFORMAT output file> — user+sys CPU in ms, in MS.
ms() { local u s; read -r u s <"$1"; u="${u//[.,]/}"; s="${s//[.,]/}"; MS=$((10#$u + 10#$s)); }
if [ "$3" = table ]; then
  : >"$LK_TMP.sub"
  subshell_probe_on "$LK_TMP.sub"
  while IFS= read -r q; do
    trd_time_tier "$q" >"$LK_TMP.one"
    IFS= read -r got <"$LK_TMP.one" || got=""
    printf '%s:%s:%s\n' "$got" "$TRD_TIME_TIER" "${TRD_TIME_ROW//$tab//}"
  done <"$LK_QUERIES"
  subshell_probe_count "$LK_TMP.sub"; lookups="$SUBSHELL_PROBE_N"
  : "$(printf control)"
  subshell_probe_off
  subshell_probe_count "$LK_TMP.sub"
  printf 'subshells: lookups=%s control=%s\n' "$lookups" "$((SUBSHELL_PROBE_N - lookups))"
else
  # Doubles the batch until it spans many timer ticks: one lookup when it is slow, many when fast.
  IFS= read -r q <"$LK_QUERIES"
  TIMEFORMAT='%3U %3S'
  n=1
  while :; do
    { time for ((i = 0; i < n; i++)); do trd_time_tier "$q" >/dev/null; done; } 2>"$LK_TMP.t"; ms "$LK_TMP.t"
    [ "$MS" -lt 500 ] && [ "$n" -lt 65536 ] || break
    n=$((n * 2))
  done
  printf '%s %s %s\n' "$((MS * 1000 / n))" "$n" "${TRD_TIME_ROW//$tab//}"
fi
LOOKUPDRIVER
# lookup_run <mode> <rows-file> <queries-file> — sets LK_RC LK_OUT LK_ERR.
lookup_run() {
  LK_RC=0
  ( cd "$REPO" || exit 99
    export LK_ROWS="$2" LK_QUERIES="$3" LK_TMP="$TMPBASE/lk"
    bash "$RWT" 100 bash "$LOOKUP_DRIVER" "$SCRIPT_CHECKOUT_ROOT" "$REPO" "$1"
  ) >"$TMPBASE/lk.out" 2>"$TMPBASE/lk.err" || LK_RC=$?
  LK_OUT="$(cat "$TMPBASE/lk.out")"; LK_ERR="$(cat "$TMPBASE/lk.err")"
}

# Rows are `<path>|<tier>|<basis>|<samples>`. Where a path holds a pattern character, the row
# that the pattern reading would match stands before the literal one.
LK_TABLE='t/first.sh|HARD|median|3
t/aXb.sh|-|-|1
t/a.b.sh|WARN|median|2
t/starZ.sh|-|-|1
t/star*.sh|HARD|timeout-floor|4
t/q1.sh|-|-|1
t/q?.sh|WARN|median|5
t/seta.sh|-|-|1
t/set[ab].sh|HARD|median|6
t/open[x.sh|WARN|median|7
t/par(x.sh|HARD|median|8
t/pp.sh|-|-|1
t/p+.sh|WARN|median|9
t/end$.sh|HARD|median|10
t/^top.sh|WARN|median|11
t/w1.sh|-|-|1
t/w\d.sh|HARD|median|12
t/with space.sh|WARN|median|13
t/'$'\xe3\x83\x86\xe3\x82\xb9\xe3\x83\x88''.sh|HARD|median|14
t/long-name.sh|HARD|median+timeout-floor|15
t/last.sh|WARN|median|16'
LK_WANT=""
: >"$TMPBASE/lk.rows"; : >"$TMPBASE/lk.q"
printf '#heavy-judge reason=ok host=fixture suite_median=5 suite_files=21\n' >"$TMPBASE/lk.rows"
while IFS='|' read -r _p _t _b _n; do
  printf '%s\t%s\t%s\t%s\t9\t0\tabs\n' "$_p" "$_t" "$_b" "$_n" >>"$TMPBASE/lk.rows"
  printf '%s\n' "$_p" >>"$TMPBASE/lk.q"
  LK_WANT="$LK_WANT$_p => $_t:$_t:$_t/$_b/$_n"$'\n'
done <<<"$LK_TABLE"
# Not in the rows: a path that is only a part of one, one with more around it, and patterns.
for _p in "t/long-name" "long-name.sh" "t/long-name.sh.bak" "x/t/long-name.sh" "t/long" "t/*" "t/last?sh" \
  "t/[l]ast.sh" "t/.*" "t/(last|first).sh" "HARD" ""; do
  printf '%s\n' "$_p" >>"$TMPBASE/lk.q"
  LK_WANT="$LK_WANT$_p => ?:?:?/-/0"$'\n'
done
lookup_run table "$TMPBASE/lk.rows" "$TMPBASE/lk.q"

case_begin "time-tier-lookup-is-a-literal-whole-path-match" "bin/lib/test-route-destination/time.sh"
assert_eq "driver rc=$LK_RC err=$LK_ERR" "driver rc=0 err="
_i=0
while IFS= read -r _w; do
  [ -n "$_w" ] || continue
  assert_eq "${_w%% => *} => $(row "$LK_OUT" "$_i")" "$_w"
  _i=$((_i + 1))
done <<<"$LK_WANT"
assert_eq "$(row "$LK_OUT" "$_i")" "subshells: lookups=0 control=1"
case_end

# lookup_cost <rows> — times the last-path lookup over that many judged paths; sets LC_US and LC_INFO.
lookup_cost() {
  local i n row f="$TMPBASE/lk-cost.rows"
  printf '#heavy-judge reason=ok\n' >"$f"
  for ((i = 1001; i < 1000 + $1; i++)); do
    printf 'tests/bin/feature-%s-some-fixture-test-name.sh\t-\t-\t3\t9\t0\t-\n' "$i"
  done >>"$f"
  printf 'tests/bin/feature-last.sh\tHARD\tmedian\t7\t200\t0\tabs\n' >>"$f"
  printf 'tests/bin/feature-last.sh\n' >"$TMPBASE/lk-cost.q"
  lookup_run cost "$f" "$TMPBASE/lk-cost.q"
  read -r LC_US n row <<<"$LK_OUT"
  LC_US="${LC_US:-0}"
  LC_INFO="$1 rows: rc=$LK_RC err=$LK_ERR row=$row"
}
# 8x apart; the agents repo holds about 2300 test files.
lookup_cost 250; _us_small="$LC_US"; _info_small="$LC_INFO"
lookup_cost 2000

case_begin "time-tier-lookup-of-the-last-path-is-not-quadratic" "bin/lib/test-route-destination/time.sh"
assert_eq "$_info_small" "250 rows: rc=0 err= row=HARD/median/7"
assert_eq "$LC_INFO" "2000 rows: rc=0 err= row=HARD/median/7"
# Linear grows 8x, quadratic 64x; the limit 22x is their geometric middle. Measured on Windows:
# 7.5-8.2x for a linear lookup and 61-62x for the quadratic one, so 2.7x of margin on either side.
_growth="$_us_small -> $LC_US us CPU per lookup for 8x the rows"
if [ "$_us_small" -gt 0 ] && [ "$LC_US" -gt 0 ] && [ "$LC_US" -le "$((_us_small * 22))" ]; then
  pass "last-path lookup cost grows at most 22x: $_growth ($((LC_US / _us_small))x)"
else
  fail "last-path lookup cost growth" "over 22x, or not measured: $_growth"
fi
case_end

# An unreadable ledger: a node stub that fails only for the test-time limits thj_judge reads
# (every other node call reaches the real node), so the judge reports reason=unreadable.
U_BIN="$TMPBASE/limits-fail-bin"
mkdir -p "$U_BIN"
printf '#!/bin/sh\ncase " $* " in *" test-time "*|*" --test-time-params "*) exit 1 ;; esac\nexec "%s" "$@"\n' "$(command -v node)" > "$U_BIN/node"
chmod +x "$U_BIN/node"
_saved_path="$PATH"
export PATH="$U_BIN:$PATH"
run_h "$LEDGER_CACHE" 1 "${QUERIES[@]}"; U_OUT="$H_OUT"; U_RC="$H_RC"; U_ERR="$H_ERR"
export PATH="$_saved_path"

case_begin "unreadable-ledger-rows-equal-the-baseline" "bin/lib/test-route-destination/time.sh"
assert_eq "unreadable --with-time rc=$U_RC err=$U_ERR" "unreadable --with-time rc=0 err="
if [ -n "$U_OUT" ] && [ "$(printf '%s\n' "$U_OUT" | cut -f 1-8)" = "$B_OUT" ]; then
  pass "unreadable ledger: no HARD exclusion, columns 1-8 equal the run without the flag"
else
  fail "unreadable ledger columns 1-8" "differ from the run without the flag: ${U_OUT:0:300}"
fi
assert_eq "$Q_TH time=$(time_elems "$(col "$(row "$U_OUT" 0)" 9)")" "$Q_TH time=$T/th.sh:?:-:0"
assert_eq "$Q_TW time=$(time_elems "$(col "$(row "$U_OUT" 2)" 9)")" "$Q_TW time=$T/tw.sh:?:-:0"
case_end

# #2685 S6 --add-lines <n>: the head viable candidate's lines + n over HARD_MAX is split-then-append.
# rvt <row> — "<verdict>/<reason>/<target>/<target lines> viable=<files> excluded=<files>".
rvt() { printf '%s/%s/%s/%s viable=%s excluded=%s' "$(col "$1" 2)" "$(col "$1" 3)" "$(col "$1" 4)" "$(col "$1" 5)" "$(files_of "$(col "$1" 7)")" "$(files_of "$(col "$1" 8)")"; }
A_RES=""
for _n in none 0 6 7; do
  H_EXTRA=(); [ "$_n" = none ] || H_EXTRA=(--add-lines "$_n")
  run_h "$EMPTY_CACHE" 0 src/ad.sh src/ov.sh
  A_RES="$A_RES[$_n rc=$H_RC err=$H_ERR] $(rvt "$(row "$H_OUT" 0)") | $(rvt "$(row "$H_OUT" 1)")"$'\n'
done
H_EXTRA=(--add-lines 7)
run_h "$LEDGER_CACHE" 1 "$Q_TH" "$Q_MX"; AT_OUT="$H_OUT"; AT_RC="$H_RC"; AT_ERR="$H_ERR"
H_EXTRA=()
ad_line() { printf '%s\n' "$A_RES" | grep -F "[$1 rc="; }
A_EXACT="append/exact/$T/ad.sh/94 viable=$T/ad.sh excluded=-"
A_SPLIT="append/split-then-append/$T/ad.sh/94 viable=$T/ad.sh excluded=-"
A_OVER="append/split-then-append/$T/ov.sh/124 viable=$T/ov.sh excluded=-"

case_begin "add-lines-within-hard-max-is-exact" "bin/lib/test-route-destination.sh"
assert_eq "flag omitted: $(ad_line none)" "flag omitted: [none rc=0 err=] $A_EXACT | $A_OVER"
assert_eq "--add-lines 0: $(ad_line 0)" "--add-lines 0: [0 rc=0 err=] $A_EXACT | $A_OVER"
assert_eq "--add-lines 6 (94+6 = HARD_MAX, not over): $(ad_line 6)" "--add-lines 6 (94+6 = HARD_MAX, not over): [6 rc=0 err=] $A_EXACT | $A_OVER"
case_end

case_begin "add-lines-over-hard-max-is-split-then-append" "bin/lib/test-route-destination.sh"
assert_eq "--add-lines 7 (94+7 over): $(ad_line 7)" "--add-lines 7 (94+7 over): [7 rc=0 err=] $A_SPLIT | $A_OVER"
case_end

case_begin "add-lines-time-hard-outranks-size" "bin/lib/test-route-destination.sh"
assert_eq "ledger --add-lines 7 rc=$AT_RC err=$AT_ERR" "ledger --add-lines 7 rc=0 err="
_r="$(row "$AT_OUT" 0)"
assert_eq "$Q_TH -> $(col "$_r" 2)/$(col "$_r" 3) excluded=$(files_of "$(col "$_r" 8)")" "$Q_TH -> new/time-hard-limit excluded=$T/th.sh"
_r="$(row "$AT_OUT" 1)"
assert_eq "$Q_MX -> $(col "$_r" 2)/$(col "$_r" 3)/$(col "$_r" 4) excluded=$(files_of "$(col "$_r" 8)")" "$Q_MX -> append/split-then-append/$T/mx-size.sh excluded=$T/mx-time.sh"
_reasons="$(printf '%s\n%s\n%s\n' "$L_OUT" "$AT_OUT" "$A_RES" | grep -c 'size-hard-limit')"
assert_eq "rows saying size-hard-limit=$_reasons" "rows saying size-hard-limit=0"
case_end

case_begin "add-lines-bad-value-is-usage-error" "bin/find-tests-for-source.sh"
for _bad in -1 abc ""; do
  _a=(--root "$REPO" --sources src/ad.sh --add-lines)
  [ -n "$_bad" ] && _a+=("$_bad")
  _rc=0
  ( cd "$NEUTRAL_CWD" || exit 99; bash "$RWT" 60 bash "$HELPER" "${_a[@]}" ) >"$TMPBASE/bad.out" 2>"$TMPBASE/bad.err" || _rc=$?
  assert_eq "--add-lines [${_bad:-<missing>}] rc=$_rc stdout=$(cat "$TMPBASE/bad.out")" "--add-lines [${_bad:-<missing>}] rc=2 stdout="
done
case_end

echo ""
echo "Results: $PASS passed, $FAIL failed, $SKIP skipped"
if [ "$FAIL" -gt 0 ]; then
  exit 1
fi
exit 0
