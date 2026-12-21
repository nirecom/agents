#!/usr/bin/env bash
# tests/bin/feature-2075-append-destination-routing-validation.sh
# Tests: bin/find-tests-for-source.sh, bin/lib/test-route-destination.sh
# Tags: scope:issue-specific, dup-group-keep:time-hard-limit
# #2075 structural validation and the execute bit (H14, H19). Case files and shared
# fixtures: tests/bin/feature-2075-append-destination/.
# TL3 gap: see feature-2075-append-destination.sh (live write-tests / review-tests wiring).

set -uo pipefail

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# shellcheck source=../lib/harness.sh
source "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"
AGENTS_ROOT="$SCRIPT_CHECKOUT_ROOT"

TMPDIR_BASE="$(mktemp -d)"
trap 'chmod -R u+rwX "$TMPDIR_BASE" 2>/dev/null; rm -rf "$TMPDIR_BASE"' EXIT
export WORKFLOW_STATE_DIR="$TMPDIR_BASE/workflow"
export WORKFLOW_PLANS_DIR="$TMPDIR_BASE/plans"

export TEST_FIXTURE_GROUP=feature-2075-append-destination
# shellcheck source=feature-2075-append-destination/_lib.sh
source "$SCRIPT_CHECKOUT_ROOT/tests/bin/feature-2075-append-destination/_lib.sh"

case_begin "H14-H19" "bin/find-tests-for-source.sh"
# shellcheck source=feature-2075-append-destination/helper-validation-cases.sh
. "$GROUP_DIR/helper-validation-cases.sh"
case_end

f2075_ledger_quiet "${BASH_SOURCE[0]}"
f2075_finish
