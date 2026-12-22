#!/usr/bin/env bash
# tests/bin/feature-2431-run-tests-baseline-cli-head.sh
# Tests: bin/run-tests-baseline
# Tags: run-tests, baseline, cli, approval, timeout, budget, ledger, scope:issue-specific, pwsh-not-required, TL2, rerun-request
# One split group of the run-tests-baseline suite (feature-2431-run-tests-baseline.sh): the CLI's
# --head hand-off to record, with no accept hint on a re-run row (#3093). Preamble and parts: feature-2431-run-tests-baseline/_entry.sh.
# Also #3047 through the real CLI (a base-budget-0 exit settles exceeds-budget; bodies: feature-3047-exceeds-budget/cli.sh).
# TL3 gap: the model reading the stderr hint and asking the user (skills/run-tests RNT-9) is not run here;
# no real 750 s test is run either (SECONDS=530 in the CLI environment reaches budget 0).

set -uo pipefail
SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# shellcheck source=./feature-2431-run-tests-baseline/_cache.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/bin/feature-2431-run-tests-baseline/_cache.sh"
# shellcheck source=../lib/harness.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"
harness_isolate "$(make_tmp)"
# shellcheck source=./feature-2431-run-tests-baseline/_entry.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/bin/feature-2431-run-tests-baseline/_entry.sh"

case_begin "baseline-cli-head" "bin/run-tests-baseline"
run_cli_head_cases
case_end

# Moved from feature-2431-run-tests-baseline.sh for time (#3093); body: feature-2431-run-tests-baseline/stage-order.sh.
case_begin "baseline-cli-rerun-request" "bin/run-tests-baseline"
run_cli_rerun_request_cases
case_end

# _entry.sh already exports RUN_TESTS_BASELINE_DECIDE_LIVE=off (derive-timeout.sh), so every case here runs off;
# the #3047 setup unsets the budget knobs, so it loads after the cases above. Default-value cases: env -u it.
EB_DIR="$SCRIPT_CHECKOUT_ROOT/tests/bin/feature-3047-exceeds-budget"
# shellcheck source=./feature-3047-exceeds-budget/_lib.sh
. "$EB_DIR/_lib.sh"
# shellcheck source=./feature-3047-exceeds-budget/cli.sh
. "$EB_DIR/cli.sh"

eb_cli_setup
case_begin "cli-base-budget-zero-exceeds-budget" "bin/run-tests-baseline"
eb_cli_exceeds
case_end

case_begin "cli-base-budget-zero-stays-exhausted" "bin/run-tests-baseline"
eb_cli_budget_exhausted
case_end

case_begin "cli-branch-js-timeout-records-lang-cap" "bin/run-tests-baseline"
eb_cli_lang_cap
case_end

rtb_entry_finish
