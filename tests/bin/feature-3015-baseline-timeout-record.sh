#!/usr/bin/env bash
# tests/bin/feature-3015-baseline-timeout-record.sh
# Tests: bin/lib/run-tests-baseline-branch.sh, bin/lib/run-tests-baseline-classify.sh, bin/lib/run-tests-baseline-timeout.sh, bin/lib/run-tests-baseline-rename.sh
# Tags: run-tests, baseline, timeout, ledger, cache, rename, scope:issue-specific, pwsh-not-required, TL2
# #3015: a test that timed out at its full requested timeout is recorded (branch cache
# `timeout-after-<N>s`, ledger `und:timeout-at-base-after-<N>s`) and reused when N >= requested, so
# repeated baseline runs converge. Lib-level cases with a stubbed test run (every run times out).
# TL3 gap: a real test that sleeps past 300s is not run; the stub stands in for the launcher's timeout.
# Case bodies: feature-3015-baseline-timeout-record/{unit,branch}.sh; setup: _lib.sh, driver.sh.
# The base-side and ledger cases (base.sh) run as their own test entry: feature-3015-baseline-timeout-record-base.sh.

set -uo pipefail
SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# shellcheck source=../lib/harness.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"
TR_DIR="$SCRIPT_CHECKOUT_ROOT/tests/bin/feature-3015-baseline-timeout-record"
# shellcheck source=./feature-3015-baseline-timeout-record/_lib.sh
. "$TR_DIR/_lib.sh"
# shellcheck source=./feature-3015-baseline-timeout-record/unit.sh
. "$TR_DIR/unit.sh"
# shellcheck source=./feature-3015-baseline-timeout-record/branch.sh
. "$TR_DIR/branch.sh"

TR_REPO="$TMPROOT/repo"
tr_repo "$TR_REPO"
tr_unit_probe

case_begin "timeout-requested-and-its-source" "bin/lib/run-tests-baseline-timeout.sh"
tr_unit_requested
case_end

case_begin "timeout-recordable-predicate" "bin/lib/run-tests-baseline-timeout.sh"
tr_unit_recordable
case_end

case_begin "timeout-unrecordable-note-wording" "bin/lib/run-tests-baseline-timeout.sh"
tr_unit_note
case_end

case_begin "rename-base-path-of-a-test" "bin/lib/run-tests-baseline-rename.sh"
tr_unit_base_path
case_end

tr_unit_cap_probe
case_begin "timeout-effective-is-min-of-secs-and-lang-cap" "bin/lib/run-tests-baseline-timeout.sh"
tr_unit_effective
case_end

case_begin "timeout-lang-cap-from-the-registry" "bin/lib/run-tests-baseline-timeout.sh"
tr_unit_lang_cap
case_end

case_begin "timeout-recordable-with-lang-cap" "bin/lib/run-tests-baseline-timeout.sh"
tr_unit_recordable_cap
case_end

case_begin "branch-timeout-at-requested-is-recorded" "bin/lib/run-tests-baseline-branch.sh"
tr_branch_recorded
case_end

case_begin "branch-timeout-cache-hit-skips-rerun" "bin/lib/run-tests-baseline-branch.sh"
tr_branch_hit
case_end

case_begin "branch-timeout-hit-needs-n-at-least-requested" "bin/lib/run-tests-baseline-branch.sh"
tr_branch_boundary
case_end

case_begin "branch-timeout-row-hits-only-when-well-formed" "bin/lib/run-tests-baseline-branch.sh"
tr_branch_cache_row
case_end

case_begin "branch-timeout-shortened-by-budget-is-not-recorded" "bin/lib/run-tests-baseline-branch.sh"
tr_branch_budget_cut
case_end

case_begin "branch-timeout-above-the-stage-cap-is-noted" "bin/lib/run-tests-baseline-branch.sh"
tr_branch_cap
case_end

case_begin "branch-timeout-cut-without-completed-row-says-so" "bin/lib/run-tests-baseline-branch.sh"
tr_branch_cap_not_completed
case_end

case_begin "branch-timeout-recorded-at-lang-cap" "bin/lib/run-tests-baseline-branch.sh"
tr_branch_lang_cap
case_end

case_begin "branch-timeout-ignores-ambient-run-all-timeout" "bin/lib/run-tests-baseline-branch.sh"
tr_branch_lang_cap_env
case_end

case_begin "branch-explicit-below-derived-is-noted" "bin/lib/run-tests-baseline-branch.sh"
tr_branch_explicit_low
case_end

case_begin "branch-explicit-at-or-above-derived-is-recorded" "bin/lib/run-tests-baseline-branch.sh"
tr_branch_explicit_high
case_end

echo ""
echo "Total: $PASS passed, $FAIL failed"
[ "$FAIL" -eq 0 ]
