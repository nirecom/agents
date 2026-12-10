#!/usr/bin/env bash
# tests/install/feature-2007-install-sh-step-aggregation.sh — dispatcher for the #2007 step-aggregation suite.
# Tests: install.sh, install/linux/pwsh.sh
# Tags: TL2, installer, step-aggregation, fail-safe, scope:issue-specific, pwsh-not-required
# TL3 gap (what this test does NOT catch):
# - a real macOS `brew install powershell` / Linux `apt-get install powershell` failing (only shims run),
#   and install.sh run end to end on a real Linux / macOS host with the real step scripts.
# Closest-to-action mitigation: this gap is checked at WORKFLOW_USER_VERIFIED preflight
# via bin/check-verification-gate.sh category: installer.

# Members: tests/install/feature-2007-install-sh-step-aggregation/*.sh (_*.sh are helpers), one process each.
set -uo pipefail
SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"
CASE_DIR="$SCRIPT_CHECKOUT_ROOT/tests/install/feature-2007-install-sh-step-aggregation"

# run_member <name> — one member under a timeout; PASS on 0, FAIL otherwise.
run_member() {
  local rc=0
  echo ""
  echo "########## $1 ##########"
  run_with_timeout 300 bash "$CASE_DIR/$1" || rc=$?
  if [ "$rc" -eq 0 ]; then pass "$1"; else fail "$1" "exit $rc"; fi
}

case_begin "aggregation-report" "install.sh"
run_member a-aggregation.sh
case_end

case_begin "per-step-matrix" "install.sh"
run_member b-step-matrix.sh
case_end

case_begin "skip-and-refusal-gates" "install.sh"
run_member c-gates.sh
case_end

case_begin "pwsh-failure-guidance" "install/linux/pwsh.sh"
run_member d-pwsh-guidance.sh
case_end

echo ""
echo "Results: $PASS passed, $FAIL failed"
[ "$FAIL" -eq 0 ]
