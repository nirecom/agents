#!/usr/bin/env bash
# tests/bin/feature-3093-window.sh
# Tests: bin/lib/run-all-durations-window.sh, bin/lib/run-tests-baseline-timeout.sh, bin/run-tests-baseline, bin/lib/run-all-durations.sh
# Tags: run-tests, baseline, timeout, budget, ledger, window, cli, scope:issue-specific, pwsh-not-required, TL2
# #3093: settle also looks at the newest N (RTB_LEDGER_WINDOW_N, default 3) completed duration-ledger
# measurements, so an older run above the per-call limit is not hidden by a newer fast or interrupted one;
# the exceeds-budget BASELINE: line carries ` ledger_n=<n> ledger_max=<s> limit=<s>`; such a row blocks only when inside.
# Case bodies: feature-3093-window/{unit,cli}.sh. Reuses the feature-3047 driver and the feature-2431 CLI helpers.
# TL3 gap: no real 400 s test is run; SECONDS=530 in the CLI environment reaches the branch budget-0 exit.

set -uo pipefail
SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# shellcheck source=./feature-2431-run-tests-baseline/_cache.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/bin/feature-2431-run-tests-baseline/_cache.sh"
# shellcheck source=../lib/harness.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"
harness_isolate "$(make_tmp)"
# shellcheck source=./feature-3047-exceeds-budget/_lib.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/bin/feature-3047-exceeds-budget/_lib.sh"
# shellcheck source=./feature-3047-exceeds-budget/cli.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/bin/feature-3047-exceeds-budget/cli.sh"
W3_DIR="$SCRIPT_CHECKOUT_ROOT/tests/bin/feature-3093-window"
export TEST_FIXTURE_GROUP=feature-3093-window
# shellcheck source=./feature-3093-window/unit.sh
. "$W3_DIR/unit.sh"
# shellcheck source=./feature-3093-window/cli.sh
. "$W3_DIR/cli.sh"

EB_REPO="$TMPROOT/repo-drv"
eb_repo "$EB_REPO"
w3_fixture "$TMPROOT/ledger-w3"

case_begin "lookup-default-output-unchanged" "bin/lib/run-all-durations.sh"
w3_lookup_pinned
case_end

case_begin "window-newest-n-completed" "bin/lib/run-all-durations-window.sh"
w3_window_newest_n
case_end

case_begin "window-skips-interrupted-and-malformed" "bin/lib/run-all-durations-window.sh"
w3_window_skips
case_end

case_begin "window-absent-empty-missing" "bin/lib/run-all-durations-window.sh"
w3_window_absent
case_end

w3_settle_probe
case_begin "settle-window-exceeds" "bin/lib/run-tests-baseline-timeout.sh"
w3_settle_window_exceeds
case_end

case_begin "settle-window-stays-rerun" "bin/lib/run-tests-baseline-timeout.sh"
w3_settle_window_rerun
case_end

case_begin "settle-window-n-override" "bin/lib/run-tests-baseline-timeout.sh"
w3_settle_n_override
case_end

case_begin "cli-exceeds-line-suffix" "bin/run-tests-baseline"
w3_cli_suffix
case_end

case_begin "cli-exceeds-budget-blocks-only-inside" "bin/run-tests-baseline"
w3_cli_scope
case_end

case_begin "cli-rerun-row-carries-a-scope" "bin/run-tests-baseline"
w3_cli_rerun_scope
case_end

echo ""
echo "Total: $PASS passed, $FAIL failed"
[ "$FAIL" -eq 0 ]
