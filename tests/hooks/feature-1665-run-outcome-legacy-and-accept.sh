#!/usr/bin/env bash
# tests/hooks/feature-1665-run-outcome-legacy-and-accept.sh
# Tests: hooks/workflow-run-tests.js
# Tags: workflow, run-tests, run-outcome, run-contract, unrunnable, legacy-shape, exit-77, escape-hatch, tombstone, hook, TL2, scope:issue-specific, dup-group-keep:time-hard-limit
# WHY: the l and m groups of feature-1665-run-outcome.sh — the real hook against the legacy contract,
# run-all exit 77 and the accept annotations — split off for that file's run time. Helpers: its common.sh.
# TL3 gap: real PostToolUse stdin shape and real run-all stdout are synthesised here; checked at
# WORKFLOW_USER_VERIFIED preflight via bin/check-verification-gate.sh category: hook-registration.

set -u
SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# shellcheck source=../lib/harness.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"

# isolation (#2512): pin state and plans dirs once for this file
_ISOLATION_TMP_ROOT="$(mktemp -d)"; readonly _ISOLATION_TMP_ROOT
mkdir -p "$_ISOLATION_TMP_ROOT/workflow-state" "$_ISOLATION_TMP_ROOT/plans"
export WORKFLOW_STATE_DIR="$_ISOLATION_TMP_ROOT/workflow-state" WORKFLOW_PLANS_DIR="$_ISOLATION_TMP_ROOT/plans"

command -v node >/dev/null 2>&1 || { echo "SKIP: node not found"; exit 77; }

# shellcheck source=./feature-1665-run-outcome/common.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/hooks/feature-1665-run-outcome/common.sh"
trap 'rm -rf "$TMPD" "$_ISOLATION_TMP_ROOT"' EXIT

CASES_DIR="$SCRIPT_CHECKOUT_ROOT/tests/hooks/feature-1665-run-outcome-legacy-and-accept"
# shellcheck source=./feature-1665-run-outcome-legacy-and-accept/l-legacy-and-exit77.sh
. "$CASES_DIR/l-legacy-and-exit77.sh"
# shellcheck source=./feature-1665-run-outcome-legacy-and-accept/m-unrunnable-accept-annotations.sh
. "$CASES_DIR/m-unrunnable-accept-annotations.sh"

run_l_legacy_and_exit77_cases
run_m_unrunnable_accept_annotations_cases

echo ""
echo "Total: PASS=$PASS FAIL=$FAIL"
[ "$FAIL" -eq 0 ]
