#!/usr/bin/env bash
# tests/tests/fix-3073-xfail-pin-run-all/driver-cases.sh — sourced by fix-3073-xfail-pin-run-all.sh.
# Tests: bin/lib/run-all-report.sh
# Tags: tests, run-all, test-debt-ledger, ledger-pin, xfail, scope:issue-specific, tl2
# Cases that drive the report library directly: case pins over written harness records, the late
# hit transitions of rar_hits, TIMEOUT and malformed ledgers.

# drv_counts_check <label> <prefix> <want-counts> — the DRV:COUNTS line, UNSUPPORTED never below 0.
drv_counts_check() {
  local ov="${2}_OUT"
  expect_eq "$1: counters" "$(drv_counts "${!ov}")" "$3"
}
# drv_contract_ok <label> <prefix> — the contract line keeps EXECUTED=PASS+FAIL+SKIP.
drv_contract_ok() {
  local ov="${2}_OUT" c p f s e
  c="$(printf '%s\n' "${!ov}" | sed -n 's/^RUN_CONTRACT: //p' | head -n 1)"
  [[ "$c" =~ ^PASS=([0-9]+)\ FAIL=([0-9]+)\ SKIP=([0-9]+)\ EXECUTED=([0-9]+) ]] || { tp_fail "$1: contract shape" "got: $c"; return; }
  p="${BASH_REMATCH[1]}" f="${BASH_REMATCH[2]}" s="${BASH_REMATCH[3]}" e="${BASH_REMATCH[4]}"
  expect_eq "$1: EXECUTED=PASS+FAIL+SKIP" "$e" "$((p + f + s))"
}

tp_case_case_pins() {
  drv_new
  { led xfail local tests/bin/c-all.sh a pinned
    led xfail local tests/bin/c-norec.sh a pinned
    led xfail local tests/bin/c-outside.sh a pinned
    led xfail local tests/bin/c-some.sh a pinned
    led xfail local tests/bin/c-xpass.sh a pinned
  } | ledger case-pins
  drv_records tests/bin/c-all.sh '1\tOPEN\ta\tx\n1\tFAIL\ta\tx\n2\tOPEN\tb\tx\n2\tPASS\tb\tx\n' '1\ta\tknown gap\n'
  drv_records tests/bin/c-some.sh '1\tOPEN\ta\tx\n1\tFAIL\ta\tx\n2\tOPEN\tb\tx\n2\tFAIL\tb\tx\n' '1\ta\tknown gap\n2\tb\tnew break\n'
  drv_records tests/bin/c-outside.sh '1\tOPEN\ta\tx\n1\tFAIL\ta\tx\n' '1\ta\tknown gap\n0\t-\tsetup broke\n'
  drv_records tests/bin/c-xpass.sh '1\tOPEN\ta\tx\n1\tPASS\ta\tx\n2\tOPEN\tb\tx\n2\tFAIL\tb\tx\n' '2\tb\tnew break\n'
  drv_run CP "$TP_LED/case-pins.tsv" local tests/bin/c-all.sh 1 FAIL tests/bin/c-some.sh 1 FAIL \
    tests/bin/c-outside.sh 1 FAIL tests/bin/c-norec.sh 1 FAIL tests/bin/c-xpass.sh 1 FAIL
  expect_eq "all failing cases pinned: the unit is XFAIL" "$(count_exact "$CP_OUT" "XFAIL: tests/bin/c-all.sh (exit 1)")" "1"
  expect_eq "all failing cases pinned: the pinned case line reads XFAIL" "$(count_exact "$CP_OUT" "XFAIL tests/bin/c-all.sh::a target=x")" "1"
  expect_eq "some failing cases pinned: the unit stays FAIL" "$(count_exact "$CP_OUT" "FAIL: tests/bin/c-some.sh (exit 1)")" "1"
  expect_eq "some failing cases pinned: the pinned case line still reads XFAIL" "$(count_exact "$CP_OUT" "XFAIL tests/bin/c-some.sh::a target=x")" "1"
  expect_eq "some failing cases pinned: the unpinned case line reads FAIL" "$(count_exact "$CP_OUT" "FAIL tests/bin/c-some.sh::b target=x")" "1"
  expect_eq "failure outside a case: the unit stays FAIL" "$(count_exact "$CP_OUT" "FAIL: tests/bin/c-outside.sh (exit 1)")" "1"
  expect_eq "no case records: a case pin has no effect" "$(count_exact "$CP_OUT" "FAIL: tests/bin/c-norec.sh (exit 1)")" "1"
  expect_eq "pinned case passes: the unit with another failing case stays FAIL" "$(count_exact "$CP_OUT" "FAIL: tests/bin/c-xpass.sh (exit 1)")" "1"
  expect_eq "pinned case passes: an XPASS line names the case" "$(count_exact "$CP_OUT" "XPASS: tests/bin/c-xpass.sh::a (test-debt-ledger)")" "1"
  expect_eq "case pins: only c-all is an XFAIL unit" "$(count_prefix "$CP_OUT" "XFAIL: ")" "1"
  expect_eq "case pins: Results carries XFAIL=1 and XPASS=1" "$(count_exact "$CP_OUT" "Results: PASS=1  FAIL=4  SKIP=0  UNRUNNABLE=0  TIMEOUT=0  XFAIL=1  XPASS=1")" "1"
  expect_eq "case pins: the contract counts the XFAIL unit in PASS" "$(count_exact "$CP_OUT" "RUN_CONTRACT: PASS=1 FAIL=4 SKIP=0 EXECUTED=5 UNRUNNABLE=0 TIMEOUT=0")" "1"
}

tp_case_timeout_is_never_pinned() {
  drv_new
  { led xfail local tests/bin/f.sh "(file)" pinned
    led xfail local tests/bin/t.sh "(file)" pinned
  } | ledger timeout
  drv_run TO "$TP_LED/timeout.tsv" local tests/bin/t.sh 124 TIMEOUT tests/bin/f.sh 1 FAIL
  expect_eq "timeout: the pinned TIMEOUT unit keeps its FAIL: line" "$(count_exact "$TO_OUT" "FAIL: tests/bin/t.sh (exit 124)")" "1"
  expect_eq "timeout: and its TIMEOUT: line" "$(count_exact "$TO_OUT" "TIMEOUT: tests/bin/t.sh (5s)")" "1"
  expect_eq "timeout: no XFAIL: line names it" "$(count_prefix "$TO_OUT" "XFAIL: tests/bin/t.sh")" "0"
  expect_eq "timeout control: the pinned plain FAIL is XFAIL" "$(count_exact "$TO_OUT" "XFAIL: tests/bin/f.sh (exit 1)")" "1"
  drv_counts_check "timeout" TO "PASS=0 FAIL=1 SKIP=0 XFAIL=1 XPASS=0 UNRUNNABLE=0 TIMEOUT=1 UNSUPPORTED=0"
}

# The late-hit transitions, one unit per run so each row of the plan's table stands alone.
tp_case_late_hit_keeps_file_pinned_xfail() {
  drv_new
  led xfail local tests/bin/h.sh "(file)" pinned | ledger late-file
  DRV_LATE="tests/bin/h.sh" drv_run LF "$TP_LED/late-file.tsv" local tests/bin/h.sh 1 FAIL
  expect_eq "late on file-pinned XFAIL: the unit was XFAIL" "$(count_exact "$LF_OUT" "XFAIL: tests/bin/h.sh (exit 1)")" "1"
  expect_eq "late on file-pinned XFAIL: rar_hits prints nothing for it" "$(count_prefix "$LF_HITS" "FAIL: ")$(count_prefix "$LF_HITS" "XFAIL: ")" "00"
  drv_counts_check "late on file-pinned XFAIL" LF "PASS=0 FAIL=0 SKIP=0 XFAIL=1 XPASS=0 UNRUNNABLE=0 TIMEOUT=0 UNSUPPORTED=0"
  drv_contract_ok "late on file-pinned XFAIL" LF
}

tp_case_late_hit_fails_case_pinned_xfail() {
  drv_new
  led xfail local tests/bin/h.sh a pinned | ledger late-case
  drv_records tests/bin/h.sh '1\tOPEN\ta\tx\n1\tFAIL\ta\tx\n' '1\ta\tknown gap\n'
  DRV_LATE="tests/bin/h.sh" drv_run LC "$TP_LED/late-case.tsv" local tests/bin/h.sh 1 FAIL
  expect_eq "late on case-pinned XFAIL: the unit was XFAIL" "$(count_exact "$LC_OUT" "XFAIL: tests/bin/h.sh (exit 1)")" "1"
  expect_eq "late on case-pinned XFAIL: rar_hits prints a FAIL: line" "$(count_exact "$LC_HITS" "FAIL: tests/bin/h.sh (exit 1)")" "1"
  drv_counts_check "late on case-pinned XFAIL" LC "PASS=0 FAIL=1 SKIP=0 XFAIL=0 XPASS=0 UNRUNNABLE=0 TIMEOUT=0 UNSUPPORTED=0"
  drv_contract_ok "late on case-pinned XFAIL" LC
}

tp_case_late_hit_turns_xpass_into_xfail() {
  drv_new
  led xfail local tests/bin/h.sh "(file)" pinned | ledger late-xpass
  DRV_LATE="tests/bin/h.sh" drv_run LX "$TP_LED/late-xpass.tsv" local tests/bin/h.sh 0 PASS
  expect_eq "late on XPASS: the unit was XPASS" "$(count_exact "$LX_OUT" "XPASS: tests/bin/h.sh (test-debt-ledger)")" "1"
  expect_eq "late on XPASS: rar_hits prints an XFAIL: line" "$(count_exact "$LX_HITS" "XFAIL: tests/bin/h.sh (exit 0)")" "1"
  expect_eq "late on XPASS: no FAIL: line" "$(count_prefix "$LX_HITS" "FAIL: ")" "0"
  drv_counts_check "late on XPASS" LX "PASS=0 FAIL=0 SKIP=0 XFAIL=1 XPASS=0 UNRUNNABLE=0 TIMEOUT=0 UNSUPPORTED=0"
  expect_eq "late on XPASS: Results drops the XPASS field" "$(count_exact "$LX_OUT" "Results: PASS=1  FAIL=0  SKIP=0  UNRUNNABLE=0  TIMEOUT=0  XFAIL=1")" "1"
  drv_contract_ok "late on XPASS" LX
}

tp_case_late_hit_on_file_pinned_skip_and_unrunnable() {
  drv_new
  { led xfail local tests/bin/s.sh "(file)" pinned
    led xfail local tests/bin/u.sh "(file)" pinned
  } | ledger late-skip
  DRV_LATE="tests/bin/s.sh tests/bin/u.sh" drv_run LS "$TP_LED/late-skip.tsv" local tests/bin/s.sh 77 SKIP tests/bin/u.sh 1 UNRUNNABLE
  expect_eq "late on file-pinned SKIP: rar_hits prints an XFAIL: line" "$(count_exact "$LS_HITS" "XFAIL: tests/bin/s.sh (exit 77)")" "1"
  expect_eq "late on file-pinned UNRUNNABLE: rar_hits prints an XFAIL: line" "$(count_exact "$LS_HITS" "XFAIL: tests/bin/u.sh (exit 1)")" "1"
  expect_eq "late on file-pinned SKIP/UNRUNNABLE: no FAIL: line" "$(count_prefix "$LS_HITS" "FAIL: ")" "0"
  drv_counts_check "late on file-pinned SKIP/UNRUNNABLE" LS "PASS=0 FAIL=0 SKIP=0 XFAIL=2 XPASS=0 UNRUNNABLE=0 TIMEOUT=0 UNSUPPORTED=0"
  drv_contract_ok "late on file-pinned SKIP/UNRUNNABLE" LS
}

tp_case_late_hit_on_unpinned_units_is_unchanged() {
  drv_new
  led xfail local tests/bin/other.sh "(file)" pinned | ledger late-plain
  DRV_LATE="tests/bin/p.sh tests/bin/f.sh tests/bin/t.sh" drv_run LP "$TP_LED/late-plain.tsv" local \
    tests/bin/p.sh 0 PASS tests/bin/f.sh 1 FAIL tests/bin/t.sh 124 TIMEOUT
  expect_eq "late on unpinned PASS: one FAIL: line as before" "$(count_exact "$LP_HITS" "FAIL: tests/bin/p.sh (exit 0)")" "1"
  expect_eq "late on FAIL and TIMEOUT: nothing more is printed for them" "$(count_prefix "$LP_HITS" "FAIL: tests/bin/f.sh")$(count_prefix "$LP_HITS" "FAIL: tests/bin/t.sh")" "00"
  expect_eq "late on unpinned units: no XFAIL: line" "$(count_prefix "$LP_OUT" "XFAIL: ")" "0"
  drv_counts_check "late on unpinned units" LP "PASS=0 FAIL=3 SKIP=0 XFAIL=0 XPASS=0 UNRUNNABLE=0 TIMEOUT=1 UNSUPPORTED=0"
  drv_contract_ok "late on unpinned units" LP
}

# A malformed ledger: a warning naming the ledger on stderr, and none of its pins applied, even the
# well-formed row for tests/bin/f.sh. The ok row is the control that the same row does pin.
TP_BAD_ROWS=(
  "ok|"
  "missing header|NOHEADER"
  "absolute path|$(led xfail local /abs/tests/bin/g.sh "(file)" pinned)"
  "path with ..|$(led xfail local tests/../bin/g.sh "(file)" pinned)"
  "unknown kind|$(led bogus local tests/bin/g.sh "(file)" pinned)"
  "unknown state|$(led xfail local tests/bin/g.sh "(file)" maybe)"
)
tp_case_malformed_ledger_pins_nothing() {
  local row label extra f
  for row in "${TP_BAD_ROWS[@]}"; do
    label="${row%%|*}" extra="${row#*|}"
    drv_new
    f="$TP_LED/bad-${TP_DRV_N}.tsv"
    if [[ "$extra" == NOHEADER ]]; then
      led xfail local tests/bin/f.sh "(file)" pinned >"$f"
    else
      # Rows sorted by key, so the bad field is the only thing wrong with the file.
      { printf '%s\n' "$LED_HEADER"
        { led xfail local tests/bin/f.sh "(file)" pinned; [[ -z "$extra" ]] || printf '%s\n' "$extra"; } | LC_ALL=C sort
      } >"$f"
    fi
    drv_run BAD "$f" local tests/bin/f.sh 1 FAIL
    if [[ "$label" == ok ]]; then
      expect_eq "well-formed ledger (control): the row pins the unit" "$(count_exact "$BAD_OUT" "XFAIL: tests/bin/f.sh (exit 1)")" "1"
      expect_eq "well-formed ledger (control): no warning" "$(count_ci "$BAD_ERR" ledger)" "0"
      continue
    fi
    expect_eq "$label: no pin is applied" "$(count_exact "$BAD_OUT" "FAIL: tests/bin/f.sh (exit 1)")" "1"
    expect_eq "$label: no XFAIL: line" "$(count_prefix "$BAD_OUT" "XFAIL:")" "0"
    expect_eq "$label: stderr warns about the ledger" "$([[ "$(count_ci "$BAD_ERR" ledger)" -gt 0 ]] && echo warned)" "warned"
  done
}

# The pin key is normalized (run-all-pin.sh _rar_pin_key); the reported path is not. TARGET_ROOT is a
# made-up absolute root: rar_unit only reports the path, and a short root keeps the result dirs short.
TP_KEY_ROOT="/x-root/agents"
# key_ledger — a (file) pin for f.sh and a case pin for c.sh; key_records <path> — c.sh's records.
key_ledger() {
  { led xfail local tests/bin/c.sh a pinned
    led xfail local tests/bin/f.sh "(file)" pinned
  } | ledger "$1"
}
key_records() { drv_records "$1" '1\tOPEN\ta\tx\n1\tFAIL\ta\tx\n2\tOPEN\tb\tx\n2\tPASS\tb\tx\n' '1\ta\tknown gap\n'; }
# key_pinned_checks <label> <prefix> <dir> — f.sh and c.sh under <dir>/ are XFAIL, printed as given.
key_pinned_checks() {
  local ov="${2}_OUT" out
  out="${!ov}"
  expect_eq "$1: the file-pinned unit is XFAIL under the path as given" "$(count_exact "$out" "XFAIL: $3/f.sh (exit 1)")" "1"
  expect_eq "$1: the case-pinned unit is XFAIL under the path as given" "$(count_exact "$out" "XFAIL: $3/c.sh (exit 1)")" "1"
  expect_eq "$1: the pinned case line reads XFAIL under the path as given" "$(count_exact "$out" "XFAIL $3/c.sh::a target=x")" "1"
}

tp_case_pin_key_forms() {
  local form forms=("tests/bin" "./tests/bin" "$TP_KEY_ROOT/tests/bin") args=()
  drv_new
  key_ledger key-forms
  for form in "${forms[@]}"; do
    key_records "$form/c.sh"
    args+=("$form/f.sh" 1 FAIL "$form/c.sh" 1 FAIL)
  done
  export TARGET_ROOT="$TP_KEY_ROOT"
  drv_run KF "$TP_LED/key-forms.tsv" local "${args[@]}"
  for form in "${forms[@]}"; do key_pinned_checks "key form $form" KF "$form"; done
  expect_eq "key forms: no FAIL: line for any form" "$(count_prefix "$KF_OUT" "FAIL: ")" "0"
  drv_counts_check "key forms" KF "PASS=0 FAIL=0 SKIP=0 XFAIL=6 XPASS=0 UNRUNNABLE=0 TIMEOUT=0 UNSUPPORTED=0"
  # TARGET_ROOT with a trailing slash, and a doubled ./ prefix, give the same key.
  drv_new
  key_records "$TP_KEY_ROOT/tests/bin/c.sh"
  key_records "././tests/bin/c.sh"
  export TARGET_ROOT="$TP_KEY_ROOT/"
  drv_run KS "$TP_LED/key-forms.tsv" local "$TP_KEY_ROOT/tests/bin/f.sh" 1 FAIL "$TP_KEY_ROOT/tests/bin/c.sh" 1 FAIL \
    "././tests/bin/f.sh" 1 FAIL "././tests/bin/c.sh" 1 FAIL
  key_pinned_checks "TARGET_ROOT with a trailing slash" KS "$TP_KEY_ROOT/tests/bin"
  key_pinned_checks "doubled ./ prefix" KS "././tests/bin"
  unset TARGET_ROOT
  if [[ "$KF_RC" != 0 || "$KS_RC" != 0 ]]; then show "$KF_OUT"; show "$KS_OUT"; fi
}

# Negative side: only the exact TARGET_ROOT prefix (with its /) is dropped, and an absolute path
# outside any root never matches a checkout-relative key.
tp_case_pin_key_no_false_match() {
  local near="${TP_KEY_ROOT}x/tests/bin" far="/elsewhere/tests/bin"
  drv_new
  key_ledger key-neg
  key_records "$near/c.sh"
  export TARGET_ROOT="$TP_KEY_ROOT"
  drv_run KN "$TP_LED/key-neg.tsv" local "$near/f.sh" 1 FAIL "$near/c.sh" 1 FAIL
  unset TARGET_ROOT
  expect_eq "look-alike root: the file pin does not match" "$(count_exact "$KN_OUT" "FAIL: $near/f.sh (exit 1)")" "1"
  expect_eq "look-alike root: the case pin does not match" "$(count_exact "$KN_OUT" "FAIL: $near/c.sh (exit 1)")" "1"
  expect_eq "look-alike root: the case line stays FAIL" "$(count_exact "$KN_OUT" "FAIL $near/c.sh::a target=x")" "1"
  expect_eq "look-alike root: no XFAIL" "$(count_prefix "$KN_OUT" "XFAIL")" "0"
  # No TARGET_ROOT: an absolute path elsewhere stays FAIL; the relative forms (control) still pin.
  drv_new
  key_records "$far/c.sh"
  drv_run KU "$TP_LED/key-neg.tsv" local "$far/f.sh" 1 FAIL "$far/c.sh" 1 FAIL "./tests/bin/f.sh" 1 FAIL
  expect_eq "no TARGET_ROOT: an absolute file path elsewhere stays FAIL" "$(count_exact "$KU_OUT" "FAIL: $far/f.sh (exit 1)")" "1"
  expect_eq "no TARGET_ROOT: an absolute case path elsewhere stays FAIL" "$(count_exact "$KU_OUT" "FAIL: $far/c.sh (exit 1)")" "1"
  expect_eq "no TARGET_ROOT (control): ./tests/... still pins" "$(count_exact "$KU_OUT" "XFAIL: ./tests/bin/f.sh (exit 1)")" "1"
  drv_counts_check "no TARGET_ROOT" KU "PASS=0 FAIL=2 SKIP=0 XFAIL=1 XPASS=0 UNRUNNABLE=0 TIMEOUT=0 UNSUPPORTED=0"
}
