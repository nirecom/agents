#!/usr/bin/env bash
# tests/bin/feature-2075-append-destination-routing-category.sh
# Tests: bin/lib/test-route-destination.sh
# Tags: scope:issue-specific, dup-group-keep:time-hard-limit
# #2075 categorized-corpus membership (H13, H13b, H13c); H13d, H13e are in the
# -routing-category-skip sibling. Case files and shared fixtures: tests/bin/feature-2075-append-destination/.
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

case_begin "preconditions-route-destination" "bin/lib/test-route-destination.sh"
if [[ -f "$ROUTE_LIB" ]]; then pass "P0 bin/lib/test-route-destination.sh exists"; else fail "P0 bin/lib/test-route-destination.sh missing at $ROUTE_LIB"; fi
case_end

# shellcheck source=feature-2075-append-destination/helper-category-cases.sh
. "$GROUP_DIR/helper-category-cases.sh"

f2075_ledger_quiet "${BASH_SOURCE[0]}"
f2075_finish
