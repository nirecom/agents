#!/usr/bin/env bash
# tests/install/feature-3372-node-lts-install.sh — a clean machine gets Node LTS and bash >= 4 (#3372).
# Tests: install.sh, install/linux/node.sh, install/linux/bash.sh
# Tags: TL2, installer, nvm, node, bash, clean-install, table-driven, scope:issue-specific, pwsh-not-required
# TL3 gap (what this test does NOT catch):
# - real nvm (download, `lts/*` resolution, sourcing nvm.sh with no default under `set -e`) and the network.
# - real brew / apt-get / sudo (password prompt) and the package's own version.
# - a real clean macOS / Linux machine, and its PATH order, where brew's bash must come before /bin/bash.
# Closest-to-action mitigation: checked at WORKFLOW_USER_VERIFIED preflight
# via bin/check-verification-gate.sh category: installer.

# Members: tests/install/feature-3372-node-lts-install/*.sh (_*.sh are helpers), one process each.
set -uo pipefail
SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"
CASE_DIR="$SCRIPT_CHECKOUT_ROOT/tests/install/feature-3372-node-lts-install"
export TEST_FIXTURE_GROUP=feature-3372-node-lts-install

# run_member <name> — one member under a timeout; PASS on 0, FAIL otherwise.
run_member() {
  local rc=0
  echo ""
  echo "########## $1 ##########"
  run_with_timeout 150 bash "$CASE_DIR/$1" || rc=$?
  if [ "$rc" -eq 0 ]; then pass "$1"; else fail "$1" "exit $rc"; fi
}

case_begin "installer-installs-node" "install.sh"
run_member a-installer-node.sh
case_end

case_begin "node-step-alone" "install/linux/node.sh"
run_member b-node-step.sh
case_end

case_begin "bash-step" "install/linux/bash.sh"
run_member c-bash-step.sh
case_end

echo ""
echo "Results: $PASS passed, $FAIL failed"
[ "$FAIL" -eq 0 ]
