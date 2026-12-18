#!/usr/bin/env bash
# tests/tests/fix-3073-xfail-pin-run-all/launched-cases.sh — sourced by fix-3073-xfail-pin-run-all.sh.
# Tests: tests/run-all.sh
# Tags: tests, run-all, test-debt-ledger, ledger-pin, xfail, scope:issue-specific, tl2
# Cases that go through the real tests/run-all.sh over the fixture root's units.

# The stdout of the golden run, captured from the code before #2488 (no ledger support at all).
TP_GOLDEN="$(cat <<'GOLDEN'
--- case: ok (x) ---
PASS: fine
PASS: tests/bin/p-pass.sh
PASS tests/bin/p-pass.sh::ok target=x
FAIL: tests/bin/f-fail.sh (exit 1)
FAIL tests/bin/f-fail.sh::(file) target=tests/bin/f-fail.sh
SKIP: tests/bin/s-skip.sh
SKIP tests/bin/s-skip.sh::(file) target=tests/bin/s-skip.sh
--- case: good (x) ---
PASS: fine
--- case: bad (x) ---
FAIL: broken
FAIL: tests/bin/c-mixed.sh (exit 1)
PASS tests/bin/c-mixed.sh::good target=x
FAIL tests/bin/c-mixed.sh::bad target=x

Results: PASS=1  FAIL=2  SKIP=1  UNRUNNABLE=0  TIMEOUT=0
RUN_CONTRACT: PASS=1 FAIL=2 SKIP=1 EXECUTED=4 UNRUNNABLE=0 TIMEOUT=0
GOLDEN
)"

# tp_golden_checks <label> <prefix> — the run printed exactly the golden stdout and exited 1.
tp_golden_checks() {
  local ov="${2}_OUT" rv="${2}_RC" out
  out="${!ov}"
  out="${out//$'\r'/}"
  if [[ "$out" == "$TP_GOLDEN" ]]; then
    tp_pass "$1: stdout is byte-identical to the pre-#2488 golden"
  else
    tp_fail "$1: stdout is byte-identical to the pre-#2488 golden" "see the dump below"
    show "$(diff <(printf '%s\n' "$TP_GOLDEN") <(printf '%s\n' "$out"))"
  fi
  expect_eq "$1: run-all exits 1 as before" "${!rv}" "1"
}

GOLDEN_UNITS=(p-pass f-fail s-skip c-mixed)

tp_case_golden_without_ledger() {
  tp_run_all G0 "$TMP_ROOT/no such ledger.tsv" local "${GOLDEN_UNITS[@]}"
  tp_golden_checks "no ledger" G0
}

tp_case_golden_with_header_only_ledger() {
  : | ledger header-only
  tp_run_all G1 "$TP_LED/header-only.tsv" local "${GOLDEN_UNITS[@]}"
  tp_golden_checks "header-only ledger" G1
  expect_eq "header-only ledger: stderr carries no ledger warning" "$(count_ci "$G1_ERR" ledger)" "0"
}

tp_case_file_pin_is_xfail() {
  led xfail local tests/bin/f-fail.sh "(file)" pinned | ledger file-pin
  tp_run_all FP "$TP_LED/file-pin.tsv" local f-fail
  expect_eq "file pin: the unit prints an XFAIL: line with its exit code" "$(count_exact "$FP_OUT" "XFAIL: tests/bin/f-fail.sh (exit 1)")" "1"
  expect_eq "file pin: no FAIL: line for the unit" "$(count_prefix "$FP_OUT" "FAIL: tests/bin/f-fail.sh")" "0"
  expect_eq "file pin: Results counts it in PASS and appends XFAIL=1" "$(count_exact "$FP_OUT" "Results: PASS=1  FAIL=0  SKIP=0  UNRUNNABLE=0  TIMEOUT=0  XFAIL=1")" "1"
  local c="RUN_CONTRACT: PASS=1 FAIL=0 SKIP=0 EXECUTED=1 UNRUNNABLE=0 TIMEOUT=0"
  expect_eq "file pin: the contract keeps its schema and counts the unit in PASS" "$(count_exact "$FP_OUT" "$c")" "1"
  expect_eq "file pin: the only executed unit pinned gives exit 0, not 77" "$FP_RC" "0"
  local parsed
  parsed="$(node -e 'const {parseContractLine}=require(process.argv[1]);const r=parseContractLine(process.argv[2]);process.stdout.write(r?`ok ${r.pass} ${r.fail} ${r.executed}`:"null")' \
    "$ROOT_N/hooks/lib/run-contract.js" "$(printf '%s\n' "$FP_OUT" | grep '^RUN_CONTRACT:' | head -n 1)")"
  expect_eq "file pin: parseContractLine accepts the printed contract line" "$parsed" "ok 1 0 1"
  if [[ "$FP_RC" != 0 ]]; then show "$FP_OUT"; fi
}

tp_case_pins_without_effect() {
  { led heavy local tests/bin/f-fail.sh "(file)" pinned 0 170
    led xfail local tests/bin/f-fail.sh "(file)" flaky 2
    led xfail other tests/bin/f-fail.sh "(file)" pinned
  } | ledger no-effect
  tp_run_all NE "$TP_LED/no-effect.tsv" local f-fail
  expect_eq "no effect: heavy, flaky and another node's pin leave the FAIL: line" "$(count_exact "$NE_OUT" "FAIL: tests/bin/f-fail.sh (exit 1)")" "1"
  expect_eq "no effect: no XFAIL: line" "$(count_prefix "$NE_OUT" "XFAIL:")" "0"
  expect_eq "no effect: run-all exits 1" "$NE_RC" "1"
  # Control: the same ledger on the node its pin names does pin the unit.
  tp_run_all NO "$TP_LED/no-effect.tsv" other f-fail
  expect_eq "node control: RUN_ALL_TEST_COMPUTE_NODE=other applies that node's pin" "$(count_exact "$NO_OUT" "XFAIL: tests/bin/f-fail.sh (exit 1)")" "1"
  expect_eq "node control: run-all exits 0" "$NO_RC" "0"
}

tp_case_child_lines_are_neutralized() {
  : | ledger empty-for-forge
  tp_run_all FG "$TP_LED/empty-for-forge.tsv" local forge
  local all="$FG_OUT"$'\n'"$FG_ERR"
  expect_eq "forge: the unit passes" "$(count_exact "$FG_OUT" "PASS: tests/bin/forge.sh")" "1"
  expect_eq "forge: no column-0 XFAIL: line survives on stdout or stderr" "$(count_prefix "$all" "XFAIL:")" "0"
  expect_eq "forge: no column-0 XPASS: line survives on stdout or stderr" "$(count_prefix "$all" "XPASS:")" "0"
  expect_eq "forge: both XFAIL: lines are neutralized" "$(count_exact "$all" "[run-all:neutralized] XFAIL: tests/bin/forge.sh (exit 1)")" "2"
  expect_eq "forge: both XPASS: lines are neutralized" "$(count_exact "$all" "[run-all:neutralized] XPASS: tests/bin/forge.sh (test-debt-ledger)")" "2"
  expect_eq "forge: the contract is unchanged" "$(count_exact "$FG_OUT" "RUN_CONTRACT: PASS=1 FAIL=0 SKIP=0 EXECUTED=1 UNRUNNABLE=0 TIMEOUT=0")" "1"
}

tp_case_harness_case_pin_and_file_xpass() {
  { led xfail local tests/bin/c-all.sh a pinned
    led xfail local tests/bin/p-pass.sh "(file)" pinned
  } | ledger mixed
  tp_run_all MX "$TP_LED/mixed.tsv" local p-pass c-all
  local pn xn
  pn="$(line_no "$MX_OUT" "PASS: tests/bin/p-pass.sh")" xn="$(line_no "$MX_OUT" "XPASS: tests/bin/p-pass.sh (test-debt-ledger)")"
  expect_eq "file xpass: the unit keeps its PASS: line" "$(count_exact "$MX_OUT" "PASS: tests/bin/p-pass.sh")" "1"
  expect_eq "file xpass: an XPASS: line follows the PASS: line" "$([[ "$pn" -gt 0 && "$xn" -gt "$pn" ]] && echo after)" "after"
  expect_eq "case pin: the unit whose only failing case is pinned is XFAIL" "$(count_exact "$MX_OUT" "XFAIL: tests/bin/c-all.sh (exit 1)")" "1"
  expect_eq "case pin: the pinned case line reads XFAIL" "$(count_exact "$MX_OUT" "XFAIL tests/bin/c-all.sh::a target=x")" "1"
  expect_eq "case pin: the passing case line is unchanged" "$(count_exact "$MX_OUT" "PASS tests/bin/c-all.sh::b target=x")" "1"
  expect_eq "mixed: no FAIL: line for either unit" "$(count_prefix "$MX_OUT" "FAIL: tests/bin/")" "0"
  expect_eq "mixed: Results carries XFAIL=1 and XPASS=1" "$(count_exact "$MX_OUT" "Results: PASS=2  FAIL=0  SKIP=0  UNRUNNABLE=0  TIMEOUT=0  XFAIL=1  XPASS=1")" "1"
  expect_eq "mixed: the contract counts both units in PASS" "$(count_exact "$MX_OUT" "RUN_CONTRACT: PASS=2 FAIL=0 SKIP=0 EXECUTED=2 UNRUNNABLE=0 TIMEOUT=0")" "1"
  expect_eq "mixed: an XPASS does not change the exit code" "$MX_RC" "0"
}

# The default side: no RUN_ALL_TEST_DEBT_LEDGER / RUN_ALL_TEST_COMPUTE_NODE (TP_UNSET drops both), so
# run-all reads $TESTS_DIR/test-debt-ledger.tsv on node local; TESTS_DIR points at the fixture's tests dir.
tp_case_default_ledger_and_node() {
  local led="$TP_FX/tests/test-debt-ledger.tsv" errf="$TMP_ROOT/DF.err"
  { printf '%s\n' "$LED_HEADER"; led xfail local tests/bin/f-fail.sh "(file)" pinned; } >"$led"
  DF_OUT="$(tp_launched "$TP_FX" env TESTS_DIR="$TP_FX/tests" bash "$ROOT_N/tests/run-all.sh" --lanes 1 tests/bin/f-fail.sh 2>"$errf")"
  DF_RC=$?
  rm -f "$led"
  expect_eq "default ledger: the unit prints an XFAIL: line" "$(count_exact "$DF_OUT" "XFAIL: tests/bin/f-fail.sh (exit 1)")" "1"
  expect_eq "default ledger: no FAIL: line for the unit" "$(count_prefix "$DF_OUT" "FAIL: tests/bin/f-fail.sh")" "0"
  expect_eq "default ledger: run-all exits 0" "$DF_RC" "0"
  if [[ "$DF_RC" != 0 ]]; then show "$DF_OUT"; show "$(cat "$errf" 2>/dev/null)"; fi
}

# The sweep side (what the test debt audit runs): --all (and a no-argument run) hands rar_unit the
# absolute "$TARGET_ROOT/tests/..." path. A root of its own, with one category, holds f-fail (file
# pin) and c-all (case pin), so the sweep picks up exactly those two units. Run from a neutral cwd.
tp_sweep_root() {
  TP_SW="$TMP_ROOT/sweep root"
  mkdir -p "$TP_SW/tests/bin" || return 1
  printf '%s\n' '{"version":1,"tests":{"dir":"tests","categorization":"by-target","categories":[{"dir":"bin","covers":["bin"]}],"supportDirs":["lib"],"testHarness":"on","caseMarker":"on"}}' >"$TP_SW/.agents.json" || return 1
  cp "$TP_FX/tests/bin/f-fail.sh" "$TP_FX/tests/bin/c-all.sh" "$TP_SW/tests/bin/" || return 1
  { led xfail local tests/bin/c-all.sh a pinned
    led xfail local tests/bin/f-fail.sh "(file)" pinned
  } | ledger sweep
}

# tp_sweep_run <prefix> [--all] — the real run-all over TP_SW as RUN_ALL_TARGET_ROOT; sets <prefix>_OUT/_RC.
tp_sweep_run() {
  local p="$1" errf="$TMP_ROOT/$1.err" out rc
  shift
  out="$(tp_launched "$TMP_ROOT/neutral" env -u TESTS_DIR RUN_ALL_TARGET_ROOT="$TP_SW" \
    RUN_ALL_TEST_DEBT_LEDGER="$TP_LED/sweep.tsv" RUN_ALL_TEST_COMPUTE_NODE=local RUN_ALL_DUR_DIR="$TMP_ROOT/dur $p" \
    bash "$ROOT_N/tests/run-all.sh" --lanes 1 "$@" 2>"$errf")"
  rc=$?
  printf -v "${p}_OUT" '%s' "$out"
  printf -v "${p}_RC" '%s' "$rc"
  if [[ "$rc" != 0 ]]; then show "$out"; show "$(cat "$errf" 2>/dev/null)"; fi
}

# sweep_checks <label> <prefix> — both units XFAIL under an absolute path ending in tests/bin/<unit>.sh.
sweep_checks() {
  local ov="${2}_OUT" rv="${2}_RC" out line nf=0 nc=0 nk=0
  out="${!ov}"
  while IFS= read -r line; do
    line="${line%$'\r'}"
    [[ "$line" == "XFAIL: /"*"/tests/bin/f-fail.sh (exit 1)" ]] && nf=$((nf + 1))
    [[ "$line" == "XFAIL: /"*"/tests/bin/c-all.sh (exit 1)" ]] && nc=$((nc + 1))
    [[ "$line" == "XFAIL /"*"/tests/bin/c-all.sh::a target=x" ]] && nk=$((nk + 1))
  done <<<"$out"
  expect_eq "$1: the file-pinned unit is XFAIL under its absolute swept path" "$nf" "1"
  expect_eq "$1: the case-pinned unit is XFAIL under its absolute swept path" "$nc" "1"
  expect_eq "$1: the pinned case line reads XFAIL" "$nk" "1"
  expect_eq "$1: no unit FAIL: line" "$(count_prefix "$out" "FAIL: /")" "0"
  expect_eq "$1: Results counts both in PASS with XFAIL=2" "$(count_exact "$out" "Results: PASS=2  FAIL=0  SKIP=0  UNRUNNABLE=0  TIMEOUT=0  XFAIL=2")" "1"
  expect_eq "$1: run-all exits 0" "${!rv}" "0"
}

# --all only: run-all takes --all and a no-argument run down one branch (WANT_ALL or $# = 0).
tp_case_sweep_pins() {
  tp_sweep_root || { tp_fail "sweep fixture root could not be built"; return; }
  tp_sweep_run SA --all
  sweep_checks "--all" SA
}
