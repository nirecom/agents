#!/usr/bin/env bash
# tests/bin/feature-2431-run-tests-baseline-cli-launcher.sh
# Tests: bin/run-tests-baseline, bin/lib/run-tests-baseline-exec.sh
# Tags: run-tests, baseline, cli, launcher, scope:issue-specific, pwsh-not-required, TL2, stage-order, note
# One split group of the run-tests-baseline suite (feature-2431-run-tests-baseline.sh): base-launcher cases.
# Preamble and parts: feature-2431-run-tests-baseline/_entry.sh.
# TL3 gap: a real session's failing_tests seeding is tested by tests/hooks/feature-2431-run-tests-failing-list.sh.

set -uo pipefail
SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# shellcheck source=./feature-2431-run-tests-baseline/_cache.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/bin/feature-2431-run-tests-baseline/_cache.sh"
# shellcheck source=../lib/harness.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"
# shellcheck source=./feature-2431-run-tests-baseline/_entry.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/bin/feature-2431-run-tests-baseline/_entry.sh"

case_begin "baseline-cli-legacy-launcher" "bin/run-tests-baseline"
run_cli_legacy_launcher_cases
case_end

case_begin "baseline-cli-legacy-launcher-wrapper" "bin/run-tests-baseline"
run_cli_legacy_launcher_wrapper_cases
case_end

case_begin "baseline-cli-launcher-setup-failed" "bin/lib/run-tests-baseline-exec.sh"
run_cli_launcher_setup_failed_cases
case_end

# Moved from feature-2431-run-tests-baseline.sh for time (#3093); body: feature-2431-run-tests-baseline/stage-order.sh.
case_begin "baseline-cli-stage-order-and-note" "bin/run-tests-baseline"
run_cli_stage_order_cases
case_end

rtb_entry_finish
