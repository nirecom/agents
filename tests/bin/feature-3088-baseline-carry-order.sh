#!/usr/bin/env bash
# tests/bin/feature-3088-baseline-carry-order.sh
# Tests: bin/run-tests-baseline, bin/lib/run-tests-baseline-carry.sh, bin/lib/run-tests-baseline-branch.sh
# Tags: run-tests, baseline, carry, order, cli, scope:issue-specific, pwsh-not-required, TL2, scope, issue-3093
# #3088 C2/C3/C4: a row never launched last run goes first on the branch, a setup failure is not an
# attempt, and a row launched last run but not this one is recorded attempted=false; the PRIOR_KEY /
# PRIOR line parser (rtb_carry_parse_line) is checked over a table.
# Case bodies: feature-3088-baseline-carry/order.sh; the base stage: ...-carry-base-order.sh.
# #3093 S6 (the scope of a no-case-records row through the CLI): the "#3093 scope" section below.

set -uo pipefail
# TL3 gap (what this test does NOT catch):
# - the order a real /run-tests re-run takes over real tests through the real run-all launcher and a
#   real duration ledger; a fixture launcher and seeded durations stand in here.
# Closest-to-action mitigation: no bin/check-verification-gate.sh category applies (a bin/ CLI test
# matches none of pwsh-required, hook-registration, skill-orchestration, installer, merge-base-suspect).
SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# shellcheck source=./feature-2431-run-tests-baseline/_cache.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/bin/feature-2431-run-tests-baseline/_cache.sh"
# shellcheck source=../lib/harness.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"
harness_isolate "$(make_tmp)"
CRB_DIR="$SCRIPT_CHECKOUT_ROOT/tests/bin/feature-3088-baseline-carry"
# shellcheck source=./feature-3088-baseline-carry/_lib.sh
. "$CRB_DIR/_lib.sh"
# shellcheck source=./feature-3088-baseline-carry/order.sh
. "$CRB_DIR/order.sh"

case_begin "parse-line-table" "bin/lib/run-tests-baseline-carry.sh"
crb_parse_line_table
case_end

# ---- #3093 scope: a no-case-records row whose dependencies lie outside the branch diff is auto-accepted
# (diff-outside) and disclosed; inside the diff (directly, or through a helper the test sources), a 7-column
# carried row, or a failing test-diff-scope blocks it (exit 1, run_tests pending). The disposition table:
# tests/bin/feature-2688-disposition.js. These run before crb_order_setup, which they do not need.
SC_T="tests/bin/test-nocr.sh"
SC_PRE="tests/bin/test-preexisting.sh"
SC_NOCR="BASELINE: file-verdict-preexisting $SC_T no-case-records"

# sc_repo <repo> [inside|indirect] — mk_fixture_repo plus, on main, a failing test that writes no case
# records and names lib/nocr-target.sh in its Tests header; main merged into feature. `inside`: the feature
# branch changes lib/nocr-target.sh. `indirect` (the #3187 shape): the test sources tests/lib/sc-helper.sh,
# which sources tests/lib/sc-inner.sh by its own dir; the branch changes only sc-inner.sh, so neither the
# test file nor its header target is in the diff.
sc_repo() {
  mk_fixture_repo "$1" >/dev/null || return 1
  git -C "${1:?}" checkout -q main
  mkdir -p "$1/lib" "$1/tests/lib"
  if [ "${2:-}" = indirect ]; then
    # shellcheck disable=SC2016 # the fixture files carry these expansions literally
    printf '%s\n' '#!/usr/bin/env bash' '# Tests: lib/nocr-target.sh' \
      'SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"' \
      '. "$SCRIPT_CHECKOUT_ROOT/tests/lib/sc-helper.sh"' 'exit 1' >"$1/$SC_T"
    # shellcheck disable=SC2016
    printf '%s\n' 'case "${BASH_SOURCE[0]}" in' '  */*) _SC_LIB_DIR="${BASH_SOURCE[0]%/*}" ;;' \
      '  *)   _SC_LIB_DIR="." ;;' 'esac' '. "$_SC_LIB_DIR/sc-inner.sh"' >"$1/tests/lib/sc-helper.sh"
    printf 'sc_inner() {\n  true\n}\n' >"$1/tests/lib/sc-inner.sh"
  else
    printf '#!/usr/bin/env bash\n# Tests: lib/nocr-target.sh\nexit 1\n' >"$1/$SC_T"
  fi
  printf '#!/usr/bin/env bash\ntrue\n' >"$1/lib/nocr-target.sh"
  chmod +x "$1/$SC_T"
  git -C "${1:?}" add -A
  git -C "${1:?}" commit -q -m "scope fixture: a headered test without case records"
  git -C "${1:?}" checkout -q feature
  git -C "${1:?}" merge -q --no-edit main
  case "${2:-}" in
    inside) printf '#!/usr/bin/env bash\ntrue\n# changed on the branch\n' >"$1/lib/nocr-target.sh" ;;
    indirect) printf 'sc_inner() {\n  true # changed on the branch\n}\n' >"$1/tests/lib/sc-inner.sh" ;;
    *) return 0 ;;
  esac
  git -C "${1:?}" commit -q -am "branch changes a dependency of the test"
}

sc_note() {
  run_with_timeout 15 node -e 'const m = require(process.argv[1] + "/hooks/lib/run-tests-completion-note.js"); process.stdout.write(m.readCompletionNote(process.argv[2]) || "");' \
    "$AGENTS_WIN" "$1" 2>/dev/null
}

# sc_blocked <label> <sid> — exit 1 and run_tests still pending.
sc_blocked() {
  local st
  st="$(read_step_field "$2" run_tests status)"
  if [ "$RTB_CLI_RC" -eq 1 ] && [ "$st" = '"pending"' ]; then
    pass "$1: the row blocks (exit 1, run_tests pending)"
  else
    fail "$1: want exit 1 with run_tests pending; rc=$RTB_CLI_RC status=$st ($(cli_baseline_lines))"
  fi
}

# sc_scope_line <label> <scope> — the BASELINE line is unchanged and a BASELINE-SCOPE line names <scope>.
sc_scope_line() {
  if printf '%s\n' "$RTB_CLI_OUT" | grep -qxF "$SC_NOCR"; then
    pass "$1: the BASELINE line is unchanged"
  else
    fail "$1: no exact '$SC_NOCR' ($(cli_baseline_lines))"
  fi
  if printf '%s\n' "$RTB_CLI_OUT" | grep -qE "^BASELINE-SCOPE: $SC_T $2( |\$)"; then
    pass "$1: a separate BASELINE-SCOPE line says $2"
  else
    fail "$1: no 'BASELINE-SCOPE: $SC_T $2' line ($(cli_baseline_lines))"
  fi
}

case_begin "no-case-records-outside-the-diff-is-auto-and-disclosed" "bin/run-tests-baseline"
R="$TMPROOT/sc-out"; S="sc-out-$$"
sc_repo "$R"
seed_failing "$S" "$SC_T"
crb_run "$(cli_case_cache sc-out)" "$R" "$S" -- --per-test-timeout 10
crb_rc "outside: exit 0" 0
SC_ST="$(read_step_field "$S" run_tests status)"; SC_BASIS="$(read_step_field "$S" run_tests completion_basis)"
if [ "$SC_ST" = '"complete"' ] && [ "$SC_BASIS" = '"baseline-auto-accepted"' ]; then
  pass "outside: run_tests completes on baseline-auto-accepted"
else
  fail "outside: status=$SC_ST basis=$SC_BASIS"
fi
sc_scope_line "outside" outside
SC_NOTE="$(sc_note "$S")"
case "$SC_NOTE" in
  *diff-outside*) pass "outside: the completion note discloses the diff-outside auto-accept" ;;
  *) fail "outside: the completion note lacks diff-outside: [$SC_NOTE]" ;;
esac
case_end

case_begin "no-case-records-inside-the-diff-blocks" "bin/run-tests-baseline"
R="$TMPROOT/sc-in"; S="sc-in-$$"
sc_repo "$R" inside
seed_failing "$S" "$SC_T"
crb_run "$(cli_case_cache sc-in)" "$R" "$S" -- --per-test-timeout 10
sc_blocked "inside" "$S"
sc_scope_line "inside" inside
case_end

# #3187 shape: the test file and its Tests header target are unchanged; only a helper reached through two
# `source` hops changed. A header-only scope would call this outside and auto-accept it.
case_begin "no-case-records-indirect-helper-in-the-diff-blocks" "bin/run-tests-baseline"
R="$TMPROOT/sc-ind"; S="sc-ind-$$"
sc_repo "$R" indirect
if [ -z "$(git -C "$R" diff --name-only main...feature -- "$SC_T" lib/nocr-target.sh tests/lib/sc-helper.sh)" ] \
  && [ -n "$(git -C "$R" diff --name-only main...feature -- tests/lib/sc-inner.sh)" ]; then
  pass "indirect: fixture — sc-inner.sh changed; the test, its header target and sc-helper.sh did not"
else
  fail "indirect: fixture diff is [$(git -C "$R" diff --name-only main...feature)]"
fi
seed_failing "$S" "$SC_T"
crb_run "$(cli_case_cache sc-ind)" "$R" "$S" -- --per-test-timeout 10
sc_blocked "indirect" "$S"
sc_scope_line "indirect" inside
crb_lacks "indirect: not auto-accepted" "completion_basis=baseline-auto-accepted"
case_end

# A classification recorded before #3093 has 7 columns: its carried row has no scope, so it reads as
# undeterminable and blocks, even though a fresh trace would find the dependencies outside the diff.
case_begin "seven-column-carried-row-blocks" "bin/run-tests-baseline"
R="$TMPROOT/sc-carry"; S="sc-carry-$$"
sc_repo "$R"
seed_failing "$S" "$SC_T" "$SC_PRE"
SC_SEQ="$(cd "$TMPROOT" && run_with_timeout 30 node "$(np "$EVIDENCE_CLI")" failing --session "$S" 2>/dev/null | sed -n '1s/^SEQ=//p')"
SC_TSV="$TMPROOT/sc-carry.tsv"
printf '%s\t%s\t%s\t0\t[]\t%s\t%s\n' "$SC_T" file-verdict-preexisting no-case-records observed 1 \
  "$SC_PRE" undetermined budget-exhausted not-observed 0 >"$SC_TSV"
SC_REC_RC=0
(cd "$TMPROOT" && run_with_timeout 30 node "$(np "$EVIDENCE_CLI")" record --session "$S" --seq "$SC_SEQ" \
  --classification "$(np "$SC_TSV")" --head "$(git -C "$R" rev-parse HEAD)" \
  --base "$(git -C "$R" merge-base main feature)" >/dev/null 2>&1) || SC_REC_RC=$?
# The scope-less no-case-records row reads as undeterminable, so it is a block row (pending); aggregate
# lets pending win over the budget-exhausted re-run row, so record exits 1, not 8.
if [ "$SC_REC_RC" -eq 1 ]; then
  pass "carry: the 7-column record blocks (undeterminable row pending beats the re-run row, exit 1)"
else
  fail "carry: the 7-column record exited $SC_REC_RC (seq=$SC_SEQ)"
fi
crb_run "$(cli_case_cache sc-carry)" "$R" "$S" -- --per-test-timeout 10
crb_lacks "carry: the prior classification is kept" "$CRB_DISCARD"
crb_detail_is "carry: the re-run row is classified this time" "$SC_PRE" preexisting ""
sc_blocked "carry" "$S"
case_end

# test-diff-scope that fails: every unverifiable row is undeterminable, so the outside fixture blocks.
case_begin "failing-test-diff-scope-blocks-every-row" "bin/run-tests-baseline"
FAKE="$TMPROOT/sc-fake"
mkdir -p "$FAKE"
cp -R "$SCRIPT_CHECKOUT_ROOT/bin" "$SCRIPT_CHECKOUT_ROOT/hooks" "$FAKE/"
printf '#!/usr/bin/env bash\necho "test-diff-scope stub: failing" >&2\nexit 2\n' >"$FAKE/bin/workflow/test-diff-scope"
chmod +x "$FAKE/bin/workflow/test-diff-scope"
R="$TMPROOT/sc-stub"; S="sc-stub-$$"
sc_repo "$R"
seed_failing "$S" "$SC_T"
SC_REAL_CLI="$BASELINE_CLI"
BASELINE_CLI="$FAKE/bin/run-tests-baseline"
crb_run "$(cli_case_cache sc-stub)" "$R" "$S" -- --per-test-timeout 10
BASELINE_CLI="$SC_REAL_CLI"
sc_blocked "stub" "$S"
if printf '%s\n' "$RTB_CLI_OUT" | grep -qE "^BASELINE-SCOPE: $SC_T undeterminable( |\$)"; then
  pass "stub: the row reads as undeterminable"
else
  fail "stub: no 'BASELINE-SCOPE: $SC_T undeterminable' line ($(cli_baseline_lines))"
fi
case_end

crb_order_setup

case_begin "setup-failure-is-not-an-attempt" "bin/lib/run-tests-baseline-branch.sh"
crb_order_run1
case_end

case_begin "unattempted-row-runs-first" "bin/lib/run-tests-baseline-carry.sh"
crb_order_run2
case_end

echo ""
echo "Total: $PASS passed, $FAIL failed"
[ "$FAIL" -eq 0 ]
