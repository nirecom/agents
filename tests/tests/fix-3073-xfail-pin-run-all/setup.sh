#!/usr/bin/env bash
# tests/tests/fix-3073-xfail-pin-run-all/setup.sh — sourced by
# tests/tests/fix-3073-xfail-pin-run-all.sh: the ledger pin's helpers, fixture units, ledgers and driver.
# Tests: tests/run-all.sh
# Tags: tests, run-all, test-debt-ledger, ledger-pin, xfail, scope:issue-specific, tl2
# Functions and fixture writers only; the parent calls tp_setup once, after fx_init.

# tp_pass / tp_fail — harness pass/fail for the case records, and FX_ERRORS so fx_finish decides the rc.
tp_pass() { pass "$1"; }
tp_fail() { fail "$@"; FX_ERRORS=$((FX_ERRORS + 1)); }
expect_eq() { if [[ "$2" == "$3" ]]; then tp_pass "$1"; else tp_fail "$1" "want=$3 got=$2"; fi; }
# count_exact <text> <line> — how many lines are exactly <line>.
count_exact() {
  local line n=0
  while IFS= read -r line; do
    line="${line%$'\r'}"
    [[ "$line" == "$2" ]] && n=$((n + 1))
  done <<<"$1"
  printf '%s' "$n"
}
# count_prefix <text> <prefix> — how many lines start with <prefix> (fixed string, column 0).
count_prefix() {
  local line n=0
  while IFS= read -r line; do
    line="${line%$'\r'}"
    [[ "$line" == "$2"* ]] && n=$((n + 1))
  done <<<"$1"
  printf '%s' "$n"
}
# line_no <text> <line> — the 1-based number of the first line exactly equal to <line>, or 0.
line_no() {
  local line n=0
  while IFS= read -r line; do
    n=$((n + 1))
    [[ "${line%$'\r'}" == "$2" ]] && { printf '%s' "$n"; return 0; }
  done <<<"$1"
  printf '0'
}
# section_after <text> <marker> — every line after the marker line (the late-hit part of a driver run).
section_after() {
  local line hit=0
  while IFS= read -r line; do
    line="${line%$'\r'}"
    [[ "$hit" -eq 1 ]] && printf '%s\n' "$line"
    [[ "$line" == "$2" ]] && hit=1
  done <<<"$1"
  return 0
}
# show <text> — a diagnostic dump; every line is prefixed so none can read as a report line.
show() { while IFS= read -r line; do printf '  | %s\n' "${line%$'\r'}"; done <<<"$1"; }

# led <kind> <node> <path> <case> <state> [<flaky> <value>] — one ledger row (range baseline, no
# PRs, no group; flaky 0 and value - unless given).
led() { printf '%s\t%s\t%s\t%s\t%s\tbaseline\t-\t-\t%s\t%s\n' "$1" "$2" "$3" "$4" "$5" "${6:-0}" "${7:--}"; }
# count_ci <text> <word> — how many lines contain <word>, ignoring case.
count_ci() { printf '%s\n' "$1" | grep -ci -- "$2"; }
LED_HEADER='# test-debt-ledger v1'
# ledger <name> — stdin (rows, already sorted) after the v1 header into $TP_LED/<name>.tsv.
ledger() { { printf '%s\n' "$LED_HEADER"; cat; } >"$TP_LED/$1.tsv"; }

# tp_launched <cwd> <command...> — a 120 s run in the state a developer shell has before any decoy
# exists (the pattern of tests/tests/feature-2669-run-all-hit-attribution/setup.sh). TP_UNSET also
# drops fx_init's RUN_ALL_REGISTRY_LIB, so the real run-all resolves its own registry loader.
tp_launched() {
  local dir="$1"
  shift
  (cd "$dir" && env "${TP_UNSET[@]}" TEST_HOST_TMPDIR="$TP_CACHE" RUN_ALL_CACHE_DIR="$TP_CACHE" \
    RUN_ALL_PROGRESS=off AGENTS_MAIN_ROOT="$TP_REAL" HOME="$TMP_ROOT/home" USERPROFILE="$TMP_ROOT/home" \
    bash "$RWT" 120 "$@")
}

# tp_run_all <prefix> <ledger-path> <node> <unit...> — the real tests/run-all.sh --lanes 1 from the fixture
# root over tests/bin/<unit>.sh (relative, so the ledger's repo-relative path is what rar_unit sees);
# sets <prefix>_OUT, <prefix>_ERR and <prefix>_RC. Each run gets an empty duration ledger, so no unit
# is measured and run-all keeps the argument order (an earlier run's durations would reorder it).
tp_run_all() {
  local p="$1" led="$2" node="$3" errf="$TMP_ROOT/$1.err" out rc u
  local -a units=()
  shift 3
  for u in "$@"; do units+=("tests/bin/$u.sh"); done
  out="$(tp_launched "$TP_FX" env RUN_ALL_TEST_DEBT_LEDGER="$led" RUN_ALL_TEST_COMPUTE_NODE="$node" \
    RUN_ALL_DUR_DIR="$TMP_ROOT/dur $p" bash "$ROOT_N/tests/run-all.sh" --lanes 1 "${units[@]}" 2>"$errf")"
  rc=$?
  printf -v "${p}_OUT" '%s' "$out"
  printf -v "${p}_ERR" '%s' "$(cat "$errf" 2>/dev/null || true)"
  printf -v "${p}_RC" '%s' "$rc"
}

# tp_unit_file <id> — a fixture unit: a header, then stdin as the body. The header is composed here
# so that this file carries one frontmatter header only.
tp_unit_file() { { printf '#!/usr/bin/env bash\n# %s: none\n' Tests; cat; } >"$TP_FX/tests/bin/$1.sh"; }
# tp_harness_unit <id> — a fixture unit that sources the worktree harness first, then stdin.
tp_harness_unit() { { printf '. %q/tests/lib/harness.sh\n' "$ROOT_N"; cat; } | tp_unit_file "$1"; }

tp_fixtures() {
  mkdir -p "$TP_FX/tests/bin" "$TP_LED" || return 1
  tp_harness_unit p-pass <<'UNIT'
case_begin "ok" "x"
[ -n "$FAIL" ] && pass "fine"
case_end
[ "$FAIL" -eq 0 ]
UNIT
  tp_unit_file f-fail <<'UNIT'
exit 1
UNIT
  tp_unit_file s-skip <<'UNIT'
exit 77
UNIT
  tp_harness_unit c-mixed <<'UNIT'
case_begin "good" "x"
[ -n "$FAIL" ] && pass "fine"
case_end
case_begin "bad" "x"
fail "broken"
case_end
[ "$FAIL" -eq 0 ]
UNIT
  # c-all: its only failing case is the pinned one; the other case passes.
  tp_harness_unit c-all <<'UNIT'
case_begin "a" "x"
fail "known gap"
case_end
case_begin "b" "x"
[ -n "$FAIL" ] && pass "fine"
case_end
[ "$FAIL" -eq 0 ]
UNIT
  # forge: report-shaped XFAIL:/XPASS: lines of its own, on stdout and on stderr.
  tp_unit_file forge <<'UNIT'
printf 'XFAIL: tests/bin/forge.sh (exit 1)\n'
printf 'XPASS: tests/bin/forge.sh (test-debt-ledger)\n'
printf 'XFAIL: tests/bin/forge.sh (exit 1)\n' >&2
printf 'XPASS: tests/bin/forge.sh (test-debt-ledger)\n' >&2
exit 0
UNIT
}

# The driver: the real report library (and run-all-pin.sh, when it is a separate file the report
# library does not source), rar_pin_load on the given ledger and node, then one rar_unit per
# <path> <rc> <state> triple, the late hits named in DRV_LATE through rar_hits, and rar_tail.
# A unit's result dir is <work>/res/<path with / as _>; the test writes its cases.tsv and
# fail-details.tsv there before the run.
tp_driver() {
  cat >"$TMP_ROOT/driver.sh" <<'DRIVER'
root="$1" ledger="$2" node="$3" work="$4"
shift 4
source "$root/bin/lib/run-all-report.sh" || exit 90
if ! declare -F rar_pin_load >/dev/null 2>&1 && [ -f "$root/bin/lib/run-all-pin.sh" ]; then
  source "$root/bin/lib/run-all-pin.sh" || exit 91
fi
if declare -F rar_pin_load >/dev/null 2>&1; then rar_pin_load "$ledger" "$node"; else echo "DRV:NO-PIN-LOAD"; fi
while [ "$#" -ge 3 ]; do
  p="$1" rc="$2" st="$3"
  shift 3
  d="$work/res/${p//\//_}"
  mkdir -p "$d" || exit 92
  rar_unit "$p" "$d" "$rc" "$st" - 5
done
RUN_ALL_LATE_IDS=() RUN_ALL_LATE_LINES=() RUN_ALL_HIT_LINES=() RUN_ALL_HITS=0
for s in ${DRV_LATE:-}; do RUN_ALL_LATE_IDS+=("$s"); RUN_ALL_LATE_LINES+=("late $s"); done
echo "DRV:HITS"
[ -z "${DRV_LATE:-}" ] || rar_hits
rar_tail
echo "DRV:COUNTS PASS=$RAR_PASS FAIL=$RAR_FAIL SKIP=$RAR_SKIP XFAIL=${RAR_XFAIL:-0} XPASS=${RAR_XPASS:-0} UNRUNNABLE=$RAR_UNRUNNABLE TIMEOUT=$RAR_TIMEOUT UNSUPPORTED=$RAR_UNSUPPORTED"
DRIVER
}

# drv_records <path> <cases.tsv body> [<fail-details.tsv body>] — the harness records of one driver
# unit, in the formats tests/lib/harness.sh and harness-detail.sh write (printf escapes allowed).
drv_records() {
  local d="$TP_WORK/res/${1//\//_}"
  mkdir -p "$d" || return 1
  printf "$2" >"$d/cases.tsv"
  [ -z "${3:-}" ] || printf "$3" >"$d/fail-details.tsv"
}
# drv_new — a fresh driver work dir in TP_WORK.
TP_DRV_N=0
drv_new() { TP_DRV_N=$((TP_DRV_N + 1)); TP_WORK="$TMP_ROOT/drv $TP_DRV_N"; mkdir -p "$TP_WORK"; }
# drv_run <prefix> <ledger-path> <node> <path rc state>... — runs the driver over TP_WORK; sets
# <prefix>_OUT, <prefix>_ERR, <prefix>_RC and <prefix>_HITS (the lines rar_hits printed).
drv_run() {
  local p="$1" errf out rc
  errf="$TMP_ROOT/$1.drv.err"
  shift
  out="$(tp_launched "$TMP_ROOT/neutral" env DRV_LATE="${DRV_LATE:-}" bash "$TMP_ROOT/driver.sh" \
    "$ROOT_N" "$1" "$2" "$TP_WORK" "${@:3}" 2>"$errf")"
  rc=$?
  printf -v "${p}_OUT" '%s' "$out"
  printf -v "${p}_ERR" '%s' "$(cat "$errf" 2>/dev/null || true)"
  printf -v "${p}_RC" '%s' "$rc"
  printf -v "${p}_HITS" '%s' "$(section_after "$out" "DRV:HITS")"
}
# drv_counts <out> — the driver's DRV:COUNTS line.
drv_counts() { printf '%s\n' "$1" | sed -n 's/^DRV:COUNTS //p' | head -n 1; }

tp_setup() {
  TP_CACHE="$TMP_ROOT/cache dir"
  TP_REAL="$TMP_ROOT/pretend real"
  TP_FX="$TMP_ROOT/fixture root"
  TP_LED="$TMP_ROOT/ledgers"
  mkdir -p "$TP_CACHE" "$TP_REAL" "$TMP_ROOT/neutral" "$TMP_ROOT/home" || return 1
  printf 'RUN_TL3=off\nRUN_TL4=off\nROOT_DECOY_MARKER=pretend-real\n' >"$TP_REAL/.env" || return 1
  local list name
  list="$(node "$ROOT_N/tests/lib/root-decoy-build.js" --print-retired-env-names)" || return 1
  TP_UNSET=(-u ROOT_DECOY_DIR -u ROOT_DECOY_REAL_AGENTS_MAIN_ROOT -u ROOT_DECOY_TEST_ID -u RUN_TL3 -u RUN_TL4
    -u TEST_RUN_ROOT -u TEST_HOST_TMPDIR -u COMMAND_GUARD_DIR -u CLAUDE_CODE_SESSION_ID
    -u RUN_ALL_TEST_DEBT_LEDGER -u RUN_ALL_TEST_COMPUTE_NODE -u RUN_ALL_REGISTRY_LIB)
  while IFS= read -r name; do
    name="${name%$'\r'}"
    [[ -n "$name" ]] && TP_UNSET+=(-u "$name")
  done <<<"$list"
  tp_fixtures || return 1
  tp_driver
}
