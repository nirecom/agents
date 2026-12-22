#!/usr/bin/env bash
# tests/bin/feature-2075-append-destination-routing.sh
# Tests: bin/find-tests-for-source.sh
# Tags: scope:issue-specific, dup-group-keep:time-hard-limit
# #2075 core routing contract of the CLI (H1-H3); H4-H5 are in the -routing-size sibling.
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

case_begin "H1-H9" "bin/find-tests-for-source.sh"
# shellcheck source=feature-2075-append-destination/helper-cases.sh
. "$GROUP_DIR/helper-cases.sh"
case_end

f2075_ledger_quiet "${BASH_SOURCE[0]}"
f2075_finish
