#!/usr/bin/env bash
# tests/bin/feature-2075-append-destination-functions.sh
# Tests: bin/lib/test-route-destination.sh, bin/lib/test-dup-group.sh
# Tags: scope:issue-specific, dup-group-keep:time-hard-limit
# #2075 direct library calls: routing functions (F) and the codec / corpus scan (K, A).
# Case files and shared fixtures: tests/bin/feature-2075-append-destination/.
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

case_begin "preconditions-dup-group" "bin/lib/test-dup-group.sh"
if [[ -f "$DUP_LIB" ]]; then pass "P0 bin/lib/test-dup-group.sh exists"; else fail "P0 bin/lib/test-dup-group.sh missing at $DUP_LIB"; fi

# P1 — the reverse codec the whole assertion harness decodes through.
for _fn in tdg_unescape_field tdg_split_escaped_csv; do
    if declare -F "$_fn" >/dev/null 2>&1; then
        pass "P1 $_fn is defined by bin/lib/test-dup-group.sh"
    else
        fail "P1 $_fn not defined by bin/lib/test-dup-group.sh (not implemented yet)"
    fi
done
case_end

# Order matters: codec-cases.sh relies on the root reset at the end of F11.
# shellcheck source=feature-2075-append-destination/function-cases.sh
. "$GROUP_DIR/function-cases.sh"
# shellcheck source=feature-2075-append-destination/codec-cases.sh
. "$GROUP_DIR/codec-cases.sh"

f2075_ledger_quiet "${BASH_SOURCE[0]}"
f2075_finish
