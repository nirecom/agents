# shellcheck shell=bash
# tests/bin/feature-3088-baseline-carry/progress.sh
# Tests: bin/lib/run-tests-baseline-carry.sh
# Tags: run-tests, baseline, carry, budget, scope:issue-specific, pwsh-not-required, TL2
# C1 (the re-run count only goes down) and C3 for a carried row: one session, three runs.
# Run 1 launches nothing (RTB_BUDGET_TOTAL=100); run 2 settles test-preexisting and times test-sleep
# out at 1 s; run 3 drops the caches, so only the carried classification keeps test-preexisting idle.
# Sourced by the entrypoint after _lib.sh; one function per run.

CRB_P_REPO="" CRB_P_CACHE="" CRB_P_SID="crb-p-$$"

crb_progress_setup() {
  CRB_P_REPO="$TMPROOT/repo-progress"
  CRB_P_CACHE="$(cli_case_cache crb-progress)"
  mk_fixture_repo "$CRB_P_REPO" >/dev/null || { fail "fixture: progress repo not built"; return 1; }
  seed_failing "$CRB_P_SID" "$CRB_PRE" "$CRB_SLP"
}

crb_progress_run1() {
  crb_run "$CRB_P_CACHE" "$CRB_P_REPO" "$CRB_P_SID" RTB_BUDGET_TOTAL=100
  crb_rc "C1 run 1: two budget-exhausted rows request a re-run (exit 8)" 8
  if printf '%s\n' "$RTB_CLI_OUT" | grep -qE "^BASELINE: undetermined[[:space:]]+$CRB_PRE[[:space:]]+budget-exhausted" \
    && printf '%s\n' "$RTB_CLI_OUT" | grep -qE "^BASELINE: undetermined[[:space:]]+$CRB_SLP[[:space:]]+budget-exhausted"; then
    pass "C1 run 1: both tests are budget-exhausted"
  else
    fail "C1 run 1: want both tests budget-exhausted; rc=$RTB_CLI_RC ($(cli_baseline_lines))"
  fi
  crb_lacks "C1 run 1: nothing launched on the branch" "branch re-run:"
  crb_att_is "C3 run 1: test-preexisting the budget never reached is recorded attempted=false" "$CRB_P_SID" "$CRB_PRE" false
  crb_att_is "C3 run 1: test-sleep the budget never reached is recorded attempted=false" "$CRB_P_SID" "$CRB_SLP" false
}

crb_progress_run2() {
  crb_run "$CRB_P_CACHE" "$CRB_P_REPO" "$CRB_P_SID"
  if printf '%s\n' "$RTB_CLI_OUT" | grep -qE "^BASELINE: preexisting[^ ]*[[:space:]]+$CRB_PRE"; then
    pass "C1 run 2: test-preexisting settles as preexisting"
  else
    fail "C1 run 2: want test-preexisting preexisting; rc=$RTB_CLI_RC ($(cli_baseline_lines))"
  fi
  crb_rc "C1 run 2: one re-run request left, fewer than before (exit 8, not 10)" 8
  crb_att_is "C3 run 2: test-sleep launched this run is recorded attempted=true" "$CRB_P_SID" "$CRB_SLP" true
}

crb_progress_run3() {
  crb_drop_caches "$CRB_P_CACHE"
  crb_run "$CRB_P_CACHE" "$CRB_P_REPO" "$CRB_P_SID"
  if [ "$(crb_rerun_lines)" = "$CRB_SLP|" ]; then
    pass "C1 run 3: only the unclassified test-sleep is re-run on the branch"
  else
    fail "C1 run 3: want only [$CRB_SLP|] re-run on the branch, got [$(crb_rerun_lines)]"
  fi
  crb_lacks "C1 run 3: the carried test-preexisting gets no timeout line" "run-tests-baseline: timeout: $CRB_PRE"
  if printf '%s\n' "$RTB_CLI_OUT" | grep -qE "^BASELINE: preexisting[^ ]*[[:space:]]+$CRB_PRE"; then
    pass "C1 run 3: the carried classification of test-preexisting is reported again"
  else
    fail "C1 run 3: test-preexisting lost its carried classification; rc=$RTB_CLI_RC ($(cli_baseline_lines))"
  fi
  crb_att_is "C3 run 3: the carried row is recorded attempted=false" "$CRB_P_SID" "$CRB_PRE" false
  crb_att_is "C3 run 3: test-sleep launched again is recorded attempted=true" "$CRB_P_SID" "$CRB_SLP" true
}
