#!/usr/bin/env bash
# tests/run-all.sh — Run all (or specified) test scripts in parallel; exit 77 (per file and for the whole run) = nothing executed, all SKIP.
# Tests: tests/run-all.sh
# Tags: bin, env, config, tests, scope:common
# Usage: tests/run-all.sh [--lanes N] [--deadline SECS] [--print-plan] [--all | <glob-or-file> ...]
# Env:   FEATURE_644_PHASE, RUN_ALL_DEADLINE, RUN_ALL_PROGRESS, RUN_ALL_REAP
# Exit:  0 pass / 1 fail / 77 nothing passed / 2 argument error / 3 deadline abort / 4 no test lane
#        5 registry, report or settings lib unreadable / 6 target's .agents.json tests section not ok / 130 interrupted
# See docs/architecture/claude-code/test-runner-parallelism.md for the full contract.

set -uo pipefail

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
# --all / no argument sweeps RUN_ALL_TARGET_ROOT (#2473; default this checkout) per its .agents.json;
# a non-empty TESTS_DIR overrides it and skips the settings file. Target tests reach this checkout's helpers via AGENTS_TEST_HARNESS_DIR.
TARGET_ROOT="${RUN_ALL_TARGET_ROOT:-$SCRIPT_CHECKOUT_ROOT}" TESTS_DIR_OVERRIDE="${TESTS_DIR:-}"; unset RUN_ALL_TARGET_ROOT; export -n RUN_ALL_DUR_DIR # never inherited by the tests
command -v cygpath >/dev/null 2>&1 && TARGET_ROOT="$(cygpath -u "$TARGET_ROOT")"
TESTS_DIR="${TESTS_DIR:-$TARGET_ROOT/tests}"
export AGENTS_TEST_HARNESS_DIR="$SCRIPT_CHECKOUT_ROOT/tests/lib"
REGISTRY_LIB="${RUN_ALL_REGISTRY_LIB:-$SCRIPT_CHECKOUT_ROOT/bin/lib/test-language-registry.sh}"
# shellcheck source=/dev/null
{ [ -f "$REGISTRY_LIB" ] && . "$REGISTRY_LIB" && tlr_load; } || { echo "[run-all] test language registry not readable: $REGISTRY_LIB (RUN_ALL_REGISTRY_LIB)" >&2; exit 5; }
# A runner copied alone (a fixture) finds the report layer beside the registry loader it was pointed at.
REPORT_LIB="${RUN_ALL_REPORT_LIB:-$SCRIPT_CHECKOUT_ROOT/bin/lib/run-all-report.sh}"
[ -n "${RUN_ALL_REPORT_LIB:-}" ] || [ -f "$REPORT_LIB" ] || REPORT_LIB="${REGISTRY_LIB%/*}/run-all-report.sh"
# shellcheck source=/dev/null
{ [ -f "$REPORT_LIB" ] && . "$REPORT_LIB"; } || { echo "[run-all] report library not readable: $REPORT_LIB (RUN_ALL_REPORT_LIB)" >&2; exit 5; }

export FEATURE_644_PHASE="${FEATURE_644_PHASE:-0}"

# Job control: each child gets its own process group, torn down with one signal.
set -m 2>/dev/null || true
case "$-" in *m*) PGROUP_KILL=1 ;; *) PGROUP_KILL=0 ;; esac

usage_error() { echo "[run-all] $1" >&2; exit 2; }

# --- option prefix ---------------------------------------------------------
LANES_SET=0; LANES_RAW=""
DEADLINE_SET=0; DEADLINE_RAW=""
WANT_ALL=0; PRINT_PLAN=0

while [ $# -gt 0 ]; do
  case "$1" in
    --all)        WANT_ALL=1; shift ;;
    --print-plan) PRINT_PLAN=1; shift ;;
    --lanes)      [ $# -ge 2 ] || usage_error "option $1 requires a value"
                  LANES_SET=1; LANES_RAW="$2"; shift 2 ;;
    --lanes=*)    LANES_SET=1; LANES_RAW="${1#--lanes=}"; shift ;;
    --deadline)   [ $# -ge 2 ] || usage_error "option $1 requires a value"
                  DEADLINE_SET=1; DEADLINE_RAW="$2"; shift 2 ;;
    --deadline=*) DEADLINE_SET=1; DEADLINE_RAW="${1#--deadline=}"; shift ;;
    --)           shift; break ;;
    -*)           usage_error "unknown option: $1" ;;
    *)            break ;;
  esac
done

[ "$DEADLINE_SET" -eq 0 ] && [ -n "${RUN_ALL_DEADLINE+x}" ] && { DEADLINE_SET=1; DEADLINE_RAW="$RUN_ALL_DEADLINE"; }

MAX_LANES_PER_RUN="" # empty = no per-run limit
[ "$LANES_SET" -eq 1 ] && { { [[ "$LANES_RAW" =~ ^[0-9]{1,4}$ ]] && [ "$((10#$LANES_RAW))" -ge 1 ] && [ "$((10#$LANES_RAW))" -le 1024 ]; } 2>/dev/null || usage_error "invalid lanes value '$LANES_RAW' (expected an integer 1-1024)"; MAX_LANES_PER_RUN="$((10#$LANES_RAW))"; }

# --- BEGIN temporary: retired TEST_MAX_JOBS_* keys warning, test jobs -> lanes migration added 2026-12-16 ---
# deletion-condition: the user confirms no .env, .env.local or shell profile on any of their hosts still sets a TEST_MAX_JOBS_* key
# shellcheck source=/dev/null
[ -z "${TEST_LANES_HELD:-}" ] && [ -f "$SCRIPT_CHECKOUT_ROOT/bin/lib/test-host-retired-keys.sh" ] && . "$SCRIPT_CHECKOUT_ROOT/bin/lib/test-host-retired-keys.sh" && thl_warn_retired_keys "$SCRIPT_CHECKOUT_ROOT"
unset TEST_MAX_JOBS_PER_HOST TEST_MAX_JOBS_PER_RUN TEST_MAX_JOBS_MAINTENANCE
# --- END temporary: retired TEST_MAX_JOBS_* keys warning, test jobs -> lanes migration ---

DEADLINE=0
if [ "$DEADLINE_SET" -eq 1 ]; then
  case "$DEADLINE_RAW" in
    ''|*[!0-9]*) usage_error "invalid deadline value '$DEADLINE_RAW' (expected a positive integer of seconds)" ;;
    *) { [ "$DEADLINE_RAW" -ge 1 ]; } 2>/dev/null ||
         usage_error "invalid deadline value '$DEADLINE_RAW' (expected a positive integer of seconds)"
       DEADLINE="$DEADLINE_RAW" ;;
  esac
fi

PROGRESS=1
case "${RUN_ALL_PROGRESS:-on}" in off|OFF|0|false) PROGRESS=0 ;; esac
say() { [ "$PROGRESS" -eq 1 ] && printf '[run-all] %s\n' "$1" >&2; return 0; }

# --- work list -------------------------------------------------------------
# #1836: exclude self — the glob matches this script too.
SELF_BASE="${BASH_SOURCE[0]##*/}"; SELF_PATH=""

# Basename check is a fast gate before the canonicalising subshell.
is_self() {
  local d
  [ "${1##*/}" = "$SELF_BASE" ] || return 1
  if [ -z "$SELF_PATH" ]; then
    case "${BASH_SOURCE[0]}" in */*) d="${BASH_SOURCE[0]%/*}" ;; *) d="." ;; esac
    SELF_PATH="$(cd "$d" 2>/dev/null && pwd -P)/$SELF_BASE"
  fi
  case "$1" in */*) d="${1%/*}" ;; *) d="." ;; esac
  d="$(cd "$d" 2>/dev/null && pwd -P)" || return 1
  [ "$d/$SELF_BASE" = "$SELF_PATH" ]
}

WORK=(); UNSUP=()   # UNSUP: files no supported registry entry covers — listed, never run
MISSING=()          # MISSING: explicit arguments naming no regular file — reported UNRUNNABLE, never run
ADDED_FILE=0   # set by add_work once a regular file (self included) is taken in
add_work() {
  [ -f "$1" ] || return 0
  ADDED_FILE=1
  is_self "$1" && return 0
  if tlr_match "$1" && [ "$TLR_STATUS" = supported ]; then WORK+=("$1"); else UNSUP+=("$1"); fi
  return 0
}

# Empty IFS: pathname expansion without word splitting, so spaced patterns glob sans eval.
expand_pattern() {
  local IFS='' f
  ADDED_FILE=0
  for f in $1; do add_work "$f"; done
  # An argument that contributed no regular file (missing path, empty glob, directories only) is missing.
  [ "$ADDED_FILE" -eq 1 ] || MISSING+=("$1")
  return 0
}

if [ "$WANT_ALL" -eq 1 ] || [ $# -eq 0 ]; then
  RSF_LIB="${RUN_ALL_SETTINGS_LIB:-$SCRIPT_CHECKOUT_ROOT/bin/lib/repo-settings.sh}"
  [ -n "${RUN_ALL_SETTINGS_LIB:-}" ] || [ -f "$RSF_LIB" ] || RSF_LIB="${REGISTRY_LIB%/*}/repo-settings.sh"
  # shellcheck source=/dev/null
  { [ -f "$RSF_LIB" ] && . "$RSF_LIB"; } || { echo "[run-all] repo settings library not readable: $RSF_LIB (RUN_ALL_SETTINGS_LIB)" >&2; exit 5; }
  # Direct files of each entrypoint dir only (sub-dirs, support dirs, fixtures excluded).
  rsf_sweep_dirs_into "$TARGET_ROOT" "$TESTS_DIR_OVERRIDE"; rc=$?; [ "$rc" -ne 2 ] || exit 5
  [ "$rc" -eq 0 ] || { echo "[run-all] $TARGET_ROOT/.agents.json: tests section $RSF_TESTS_STATE; run /migrate in that repo first" >&2; exit 6; }
  TESTS_DIR="$RSF_SWEEP_TESTS_DIR"
  for d in ${RSF_SWEEP_DIRS[@]+"${RSF_SWEEP_DIRS[@]}"}; do
    tlr_list_dir_into "$d" supported && for f in ${TLR_LIST[@]+"${TLR_LIST[@]}"}; do [ "${f##*/}" = run-all.sh ] || add_work "$f"; done
    tlr_list_dir_into "$d" recognized-only && for f in ${TLR_LIST[@]+"${TLR_LIST[@]}"}; do tlr_match "$f" && [ "$TLR_STATUS" != supported ] && UNSUP+=("$f"); done
  done
else
  for pattern in "$@"; do expand_pattern "$pattern"; done
fi
# A suite-unit language runs once per suite root (tlr_dedupe_suites keeps one file per root).
tlr_dedupe_suites_into ${WORK[@]+"${WORK[@]}"}; WORK=(${TLR_LIST[@]+"${TLR_LIST[@]}"})
TOTAL=${#WORK[@]}

WORKDIR="$(mktemp -d 2>/dev/null)" || usage_error "cannot create a temporary work directory"

CLEANUP_DONE=0; INFLIGHT=()
declare -a ENTRY_PID ENTRY_START ENTRY_RC ENTRY_ST ENTRY_MISS ENTRY_TO DONE_FLAG LANE TIER KEY

signal_tree() {
  local sig="$1" pid="$2" kid
  if [ "$PGROUP_KILL" = "1" ]; then
    kill -"$sig" "-$pid" 2>/dev/null
  else
    for kid in $(ps -eo pid=,ppid= 2>/dev/null | awk -v p="$pid" '$2 == p { print $1 }'); do
      [ "$kid" = "$pid" ] || signal_tree "$sig" "$kid"
    done
  fi
  kill -"$sig" "$pid" 2>/dev/null
  return 0
}

# Bounded teardown: TERM, one grace second, then KILL — no polling to stall on.
cleanup_all() {
  local i pid pids=""
  [ "$CLEANUP_DONE" -eq 1 ] && return 0
  CLEANUP_DONE=1; trap '' INT TERM # a second Ctrl-C must not skip the lane release
  for i in ${INFLIGHT[@]+"${INFLIGHT[@]}"}; do
    pid="${ENTRY_PID[$i]:-}"
    [ -n "$pid" ] && pids="$pids $pid"
  done
  if [ -n "$pids" ]; then
    for pid in $pids; do signal_tree TERM "$pid"; done
    sleep 1
    for pid in $pids; do signal_tree KILL "$pid"; done
  fi
  command -v run_all_dur_close >/dev/null 2>&1 && run_all_dur_close
  [ -n "${WORKDIR:-}" ] && rm -rf "$WORKDIR" 2>/dev/null
  [ "${LANES_LIB_OK:-0}" -eq 1 ] && thl_release_all
  return 0
}
trap 'cleanup_all; exit 130' INT TERM
trap 'cleanup_all' EXIT
# --- serial lane (reader side) ---------------------------------------------
# Reader window is the registry's headerMaxLines, the same limit authors are held to.
SERIAL_COUNT=0
scan_serial_batch() { # args: <header.commentPrefix>TAB<file>, matched as a fixed string
  printf '%s\n' "$@" | awk -v M="$TLR_HEADER_MAX_LINES" '{ t = index($0, "\t"); p = substr($0, 1, t - 1) " Serial:"; f = substr($0, t + 1); n = 0
    while (n++ < M + 0 && (getline l < f) > 0) { if (index(l, p) == 1 && substr(l, length(p) + 1) ~ /^[ \t]*[^ \t]/) { print f; break } } close(f) }' >>"$WORKDIR/serial.list" 2>/dev/null
  return 0
}

detect_serial() {
  local i line batch=()
  for ((i = 0; i < TOTAL; i++)); do LANE[$i]=parallel; done
  [ "$TOTAL" -gt 0 ] || return 0
  : >"$WORKDIR/serial.list"
  # Batched so the argument vector stays clear of the 32KB Windows limit.
  for ((i = 0; i < TOTAL; i++)); do
    tlr_comment_prefix "${WORK[$i]}" >/dev/null; batch+=("$TLR_COMMENT_PREFIX"$'\t'"${WORK[$i]}")
    if [ "${#batch[@]}" -ge 200 ]; then scan_serial_batch "${batch[@]}"; batch=(); fi
  done
  [ "${#batch[@]}" -gt 0 ] && scan_serial_batch "${batch[@]}"
  while IFS= read -r line; do
    for ((i = 0; i < TOTAL; i++)); do
      if [ "${WORK[$i]}" = "$line" ] && [ "${LANE[$i]}" != serial ]; then
        LANE[$i]=serial; SERIAL_COUNT=$((SERIAL_COUNT + 1))
      fi
    done
  done <"$WORKDIR/serial.list"
  return 0
}
detect_serial

# --- duration ledger -------------------------------------------------------
# Submission order is Longest-Processing-Time-first over historical durations (rationale:
# docs/architecture/claude-code/test-runner-parallelism.md).
PARALLELISM_LIB_OK=0; DUR_LIB_OK=0; LANES_LIB_OK=0; LEDGER_INITED=0
UNMEASURED=99

load_run_all_libs() {
  local plib="${RUN_ALL_PARALLELISM_LIB:-$SCRIPT_CHECKOUT_ROOT/bin/lib/run-all-parallelism.sh}"
  local dlib="${RUN_ALL_DURATIONS_LIB:-$SCRIPT_CHECKOUT_ROOT/bin/lib/run-all-durations.sh}"
  # shellcheck source=/dev/null
  [ -f "$plib" ] && . "$plib" 2>/dev/null &&
    command -v run_all_cache_dir >/dev/null 2>&1 && PARALLELISM_LIB_OK=1
  [ "$PARALLELISM_LIB_OK" -eq 1 ] || return 0
  local llib="${RUN_ALL_LANES_LIB:-$SCRIPT_CHECKOUT_ROOT/bin/lib/test-host-lanes.sh}"
  # shellcheck source=/dev/null
  [ -f "$llib" ] && . "$llib" 2>/dev/null && command -v thl_run_all_lease >/dev/null 2>&1 && LANES_LIB_OK=1
  # shellcheck source=/dev/null
  [ -f "$dlib" ] && . "$dlib" 2>/dev/null &&
    command -v run_all_dur_lookup >/dev/null 2>&1 && DUR_LIB_OK=1
  [ "$DUR_LIB_OK" -eq 1 ] && UNMEASURED="$RUN_ALL_DUR_TIER_UNMEASURED"
  return 0
}
load_run_all_libs

# Keys are computed for every index even when the run is too small to reorder: the key
# is what the writer records at completion, not just what the sort consumed.
init_tiers() {
  local i id secs
  for ((i = 0; i < TOTAL; i++)); do TIER[$i]="$UNMEASURED"; KEY[$i]=""; done
  { [ "$DUR_LIB_OK" -eq 1 ] && [ "$TOTAL" -gt 0 ]; } || return 0
  for ((i = 0; i < TOTAL; i++)); do
    run_all_dur_key_into "${WORK[$i]}" "$SCRIPT_CHECKOUT_ROOT" || true
    KEY[$i]="$RUN_ALL_DUR_KEY_OUT"
    printf '%s\t%s\n' "$i" "$RUN_ALL_DUR_KEY_OUT"
  done >"$WORKDIR/dur.keys" 2>/dev/null
  [ -f "$WORKDIR/dur.keys" ] || return 0
  run_all_dur_lookup "$SCRIPT_CHECKOUT_ROOT" "$WORKDIR/dur.keys" "$WORKDIR/dur.secs"
  [ -f "$WORKDIR/dur.secs" ] || return 0
  while IFS="$(printf '\t')" read -r id secs; do
    case "$id" in ''|*[!0-9]*) continue ;; esac
    [ "$id" -lt "$TOTAL" ] || continue
    [ -n "$secs" ] || continue
    run_all_dur_tier_into "$secs" && TIER[$id]="$RUN_ALL_DUR_TIER_OUT"
  done <"$WORKDIR/dur.secs"
  return 0
}
init_tiers

# Bucket sort on the tier, unmeasured first then longest-first, stable inside a bucket so
# an all-unmeasured ledger reproduces glob order exactly. Serial slots are pinned: the
# barrier semantics are positional, so only the parallel-lane rows are permuted.
sort_work_lpt() {
  local i j k t
  local -a slots=() ordered=() nw=() nl=() nt=() nk=()
  [ "$TOTAL" -ge 2 ] || return 0
  for ((i = 0; i < TOTAL; i++)); do
    [ "${LANE[$i]}" = serial ] || slots+=("$i")
  done
  [ "${#slots[@]}" -ge 2 ] || return 0
  for j in "${slots[@]}"; do
    [ "${TIER[$j]}" = "$UNMEASURED" ] && ordered+=("$j")
  done
  t=30
  while [ "$t" -ge 0 ]; do
    for j in "${slots[@]}"; do
      [ "${TIER[$j]}" = "$t" ] && ordered+=("$j")
    done
    t=$((t - 1))
  done
  [ "${#ordered[@]}" -eq "${#slots[@]}" ] || return 0
  k=0
  for ((i = 0; i < TOTAL; i++)); do
    if [ "${LANE[$i]}" = serial ]; then
      j="$i"
    else
      j="${ordered[$k]}"
      k=$((k + 1))
    fi
    nw[$i]="${WORK[$j]}" nl[$i]="${LANE[$j]}" nt[$i]="${TIER[$j]}" nk[$i]="${KEY[$j]:-}"
  done
  WORK=("${nw[@]}"); LANE=("${nl[@]}"); TIER=("${nt[@]}"); KEY=("${nk[@]}")
  return 0
}
sort_work_lpt

# Lazy: the segment is created on the first completed test, so a run that executes
# nothing (a pattern matching no file, --print-plan) leaves no ledger behind.
ledger_record() {
  local i="$1" secs=""
  [ "$DUR_LIB_OK" -eq 1 ] || return 0
  [ -n "${KEY[$i]:-}" ] || return 0
  [ -f "$WORKDIR/$i.dur" ] || return 0
  read -r secs <"$WORKDIR/$i.dur" 2>/dev/null
  case "$secs" in ''|*[!0-9]*) return 0 ;; esac
  if [ "$LEDGER_INITED" -eq 0 ]; then
    LEDGER_INITED=1
    run_all_dur_writer_init "$SCRIPT_CHECKOUT_ROOT"
  fi
  _rar_state "${ENTRY_RC[$i]:-}" "${ENTRY_ST[$i]:--}"; run_all_dur_file_result_into "$RAR_STATE"; run_all_dur_append "${KEY[$i]}" "$secs" "$RUN_ALL_DUR_FR_VERDICT" "$RUN_ALL_DUR_FR_TERM"
  return 0
}

# --- width -----------------------------------------------------------------
RUN_LANES=4; RUN_UNLIMITED=""
# No --lanes is unlimited: the test count, bounded later by the run-all lane pool.
resolve_lanes() {
  if [ -n "$MAX_LANES_PER_RUN" ]; then RUN_LANES="$MAX_LANES_PER_RUN"; return 0; fi
  if [ "$PARALLELISM_LIB_OK" -eq 1 ]; then
    say "max lanes per run: unlimited (default)"
    [ "$LANES_LIB_OK" -eq 1 ] && { RUN_LANES="$TOTAL"; RUN_UNLIMITED=unlimited; }
    return 0
  fi
  say "parallelism library unavailable; max lanes per run $RUN_LANES (built-in default)"
}
resolve_lanes
[ "$TOTAL" -lt "$RUN_LANES" ] && RUN_LANES="$TOTAL"; [ "$RUN_LANES" -lt 1 ] && RUN_LANES=1

if [ "$PRINT_PLAN" -eq 1 ]; then
  [ "$LANES_LIB_OK" -eq 1 ] && { thl_plan "$RUN_LANES" "$RUN_UNLIMITED"; RUN_LANES="$THL_PLAN_LANES"; say "plan: $THL_NOTE"; }
  printf 'tests_dir=%s\nlanes=%s\nserial_count=%s\n' "$TESTS_DIR" "$RUN_LANES" "$SERIAL_COUNT"
  for ((idx = 0; idx < TOTAL; idx++)); do
    printf 'plan\t%s\t%s\t%s\t%s\n' "$idx" "${LANE[$idx]}" "${WORK[$idx]}" "${TIER[$idx]:-$UNMEASURED}"
  done
  cleanup_all
  exit 0
fi

# --- reaper ----------------------------------------------------------------
# RUN_ALL_WAITN_PROBE is a test seam used only when resolving `auto`.
REAP="${RUN_ALL_REAP:-auto}"
case "$REAP" in
  waitn|fifo) ;;
  *) case "${RUN_ALL_WAITN_PROBE-}" in
       0) REAP=fifo ;;
       1) REAP=waitn ;;
       *) REAP=fifo
          { [ "${BASH_VERSINFO[0]}" -gt 4 ] || { [ "${BASH_VERSINFO[0]}" -eq 4 ] && [ "${BASH_VERSINFO[1]}" -ge 3 ]; }; } && REAP=waitn ;;
     esac ;;
esac
say "reap: $REAP"
! declare -F rar_pin_load >/dev/null 2>&1 || rar_pin_load "${RUN_ALL_TEST_DEBT_LEDGER:-$TESTS_DIR/test-debt-ledger.tsv}" "${RUN_ALL_TEST_COMPUTE_NODE:-local}" # ledger pins (#2488), before any unit is reported

# --- scheduler -------------------------------------------------------------
NEXT=0; REPORTED=0; HARVESTED=0; SAMPLE_NEW=0
SERIAL_INFLIGHT=0; BARRIER_ANNOUNCED=0; DEADLINE_HIT=0; IDLE_SPINS=0; START_TS=$SECONDS
# Host-wide lanes (#2455): the lease can only narrow RUN_LANES; TEST_LANES_CLASS (#2488) is the lease's, never a child test's.
if [ "$LANES_LIB_OK" -eq 1 ] && [ "$TOTAL" -gt 0 ]; then
  thl_init_dir; thl_run_all_lease "$RUN_LANES" "$DEADLINE" "$RUN_UNLIMITED" || { cleanup_all
    echo "[run-all] no test lane freed within ${THL_WAIT_CAP_USED}s; inspect holders with: bash bin/test-lanes-status.sh" >&2; exit 4; }
  RUN_LANES="$THL_WIDTH"; [ -n "$THL_NOTE" ] && say "lanes: $THL_NOTE"
fi; unset TEST_LANES_CLASS

LAUNCH_LIB="${RUN_ALL_LAUNCH_LIB:-$SCRIPT_CHECKOUT_ROOT/bin/lib/run-all-launch.sh}"
# shellcheck source=/dev/null
[ -f "$LAUNCH_LIB" ] && . "$LAUNCH_LIB"
command -v run_all_exec >/dev/null 2>&1 || run_all_exec() { tlr_exec_plain "$@"; }
if command -v run_all_pin_test_env >/dev/null 2>&1; then run_all_pin_test_env "$WORKDIR" || usage_error "cannot pin the per-run test environment"; elif command -v run_all_pin_state_dirs >/dev/null 2>&1; then run_all_pin_state_dirs "$WORKDIR" || usage_error "cannot pin the per-run state directories"; fi

launch() {
  local i="$1" script="${WORK[$1]}"
  # The duration is measured child-side and written BEFORE the rc file, which stays the
  # sole completion signal — a harvest that sees <i>.rc always sees a finished <i>.dur.
  # The rc line is "<rc>\t<state>\t<missing>\t<timeout>" ('-' where a stateless launcher set none); an
  # UNRUNNABLE unit's launcher note is dropped because its file-level line says the same.
  ( __t0=$SECONDS
    unset RUN_ALL_EXEC_LAUNCHED RUN_ALL_EXEC_STATE RUN_ALL_EXEC_MISSING RAC_EFFECTIVE_TIMEOUT
    mkdir -p "$WORKDIR/$i.res"
    run_all_exec "$script" "$WORKDIR/$i.out" "$WORKDIR/$i.err" "$WORKDIR/$i.res"
    __rc=$?; [ "$__rc" = 78 ] && [ "${RUN_ALL_EXEC_LAUNCHED:-1}" = 0 ] && __rc=U
    [ "${RUN_ALL_EXEC_STATE:-}" = UNRUNNABLE ] && : >"$WORKDIR/$i.out"
    echo $((SECONDS - __t0)) >"$WORKDIR/$i.dur"
    printf '%s\t%s\t%s\t%s\n' "$__rc" "${RUN_ALL_EXEC_STATE:--}" "${RUN_ALL_EXEC_MISSING:--}" "${RAC_EFFECTIVE_TIMEOUT:--}" >"$WORKDIR/$i.rc" ) &
  ENTRY_PID[$i]=$!
  ENTRY_START[$i]=$SECONDS
  INFLIGHT+=("$i")
  [ "${LANE[$i]}" = serial ] && SERIAL_INFLIGHT=1
  say "$((i + 1))/$TOTAL start $script (lanes=$RUN_LANES inflight=${#INFLIGHT[@]})"
  NEXT=$((NEXT + 1))
  return 0
}

# The <i>.rc file is the source of truth for test entry completion; read only
# after waiting on the pid, so the file is guaranteed whole.
harvest() {
  local i rc st miss to rest=()
  HARVESTED=0
  for i in ${INFLIGHT[@]+"${INFLIGHT[@]}"}; do
    if [ -e "$WORKDIR/$i.rc" ]; then
      wait "${ENTRY_PID[$i]}" 2>/dev/null
      rc="" st="" miss="" to=""
      IFS=$'\t' read -r rc st miss to <"$WORKDIR/$i.rc" 2>/dev/null
      ENTRY_RC[$i]="$rc" ENTRY_ST[$i]="$st" ENTRY_MISS[$i]="$miss" ENTRY_TO[$i]="$to"
      DONE_FLAG[$i]=1
      ledger_record "$i"
      [ "${LANE[$i]}" = serial ] && SERIAL_INFLIGHT=0
      HARVESTED=$((HARVESTED + 1))
    else
      rest+=("$i")
    fi
  done
  INFLIGHT=(${rest[@]+"${rest[@]}"})
  return 0
}

# Replay is strictly in SUBMISSION order, so stdout is byte-identical at any --lanes.
flush() {
  local i script
  while [ "$REPORTED" -lt "$NEXT" ]; do
    i="$REPORTED"
    [ "${DONE_FLAG[$i]:-0}" = "1" ] || break
    script="${WORK[$i]}"
    neutralize_stream "$WORKDIR/$i.out"
    neutralize_stream "$WORKDIR/$i.err" >&2
    rar_unit "$script" "$WORKDIR/$i.res" "${ENTRY_RC[$i]:-1}" "${ENTRY_ST[$i]:--}" "${ENTRY_MISS[$i]:--}" "${ENTRY_TO[$i]:--}"
    say "$((i + 1))/$TOTAL $RAR_STATE $script $((SECONDS - ${ENTRY_START[$i]}))s"
    REPORTED=$((REPORTED + 1))
  done
  return 0
}

# Without a deadline the wait BLOCKS — polling would burn a core for the whole
# suite. With one, the same wait is bounded so a wedged child cannot outlive it.
# Under lanes it polls each second so a new run-all lane allocation sample re-evaluates the width
# while every test entry runs (SAMPLE_NEW=1); running test entries are never stopped.
reap_wait() {
  local poll=0
  SAMPLE_NEW=0
  [ "$LANES_LIB_OK" -eq 1 ] && [ -n "${THL_TOKEN:-}" ] && [ "${THL_LANES_DEGRADED:-0}" != 1 ] && poll=1
  if [ "$DEADLINE" -gt 0 ] || [ "$poll" = 1 ]; then
    while :; do
      harvest
      [ "$HARVESTED" -gt 0 ] && return 0
      [ "$poll" = 1 ] && thl_sample_new && { SAMPLE_NEW=1; return 0; }
      if [ "$DEADLINE" -gt 0 ] && [ $((SECONDS - START_TS)) -ge "$DEADLINE" ]; then DEADLINE_HIT=1; return 1; fi
      sleep 1
    done
  fi
  if [ "$REAP" = "waitn" ]; then
    wait -n 2>/dev/null
  else
    wait "${ENTRY_PID[${INFLIGHT[0]}]}" 2>/dev/null
  fi
  harvest
  if [ "$HARVESTED" -gt 0 ]; then IDLE_SPINS=0; else IDLE_SPINS=$((IDLE_SPINS + 1)); fi
  [ "$IDLE_SPINS" -ge 3 ] && sleep 1
  return 0
}

while [ "$REPORTED" -lt "$TOTAL" ]; do
  [ "$LANES_LIB_OK" -eq 1 ] && [ "$RUN_LANES" -lt 1 ] && [ "${#INFLIGHT[@]}" -eq 0 ] && [ "$NEXT" -lt "$TOTAL" ] && { thl_dispatch_wait "$DEADLINE" "$START_TS" || { DEADLINE_HIT=1; break; }; RUN_LANES="$THL_WIDTH"; }
  while [ "$NEXT" -lt "$TOTAL" ] && [ "$SERIAL_INFLIGHT" -eq 0 ]; do
    if [ "${LANE[$NEXT]}" = serial ]; then
      if [ "${#INFLIGHT[@]}" -gt 0 ]; then
        [ "$BARRIER_ANNOUNCED" -eq 1 ] ||
          say "serial barrier: draining ${#INFLIGHT[@]} test entr(ies) before ${WORK[$NEXT]}"
        BARRIER_ANNOUNCED=1
        break
      fi
      [ "$BARRIER_ANNOUNCED" -eq 1 ] ||
        say "serial barrier: draining 0 test entr(ies) before ${WORK[$NEXT]}"
      say "serial: running ${WORK[$NEXT]} alone"
      BARRIER_ANNOUNCED=0
      launch "$NEXT"
      break
    fi
    [ "${#INFLIGHT[@]}" -lt "$RUN_LANES" ] || break
    launch "$NEXT"
  done
  if [ "${#INFLIGHT[@]}" -eq 0 ]; then flush; break; fi
  reap_wait || break
  flush
  { [ "$HARVESTED" -gt 0 ] || [ "$SAMPLE_NEW" -eq 1 ]; } && [ "$LANES_LIB_OK" -eq 1 ] && { thl_rebalance "${#INFLIGHT[@]}"; RUN_LANES="$THL_WIDTH"; }
done

if [ "$DEADLINE_HIT" -eq 1 ]; then
  echo "[run-all] deadline of ${DEADLINE}s exceeded; aborting the run" >&2
  cleanup_all
  exit 3
fi

if declare -F run_all_hit_collect >/dev/null 2>&1; then run_all_hit_collect; rar_hits; fi # applied before the counts print
rar_missing ${MISSING[@]+"${MISSING[@]}"}
rar_tail ${UNSUP[@]+"${UNSUP[@]}"}
cleanup_all
# A run that passed nothing is no pass, exactly as a single file's 77 (test-result-contract.md).
if [ "$RAR_FAIL" -gt 0 ] || [ "${RAR_HITS:-0}" -gt 0 ]; then exit 1; elif [ $((RAR_PASS + ${RAR_XFAIL:-0})) -eq 0 ]; then exit 77; else exit 0; fi
