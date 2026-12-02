#!/usr/bin/env bash
# tests/bin/feature-2154-accepted-tradeoffs-resolver-args.sh — TL2 dispatcher, issue #2154.
# Tests: bin/resolve-accepted-tradeoffs-file
# Tags: codex, review, accepted-tradeoffs, security, argument-boundary, scope:issue-specific, TL2, dup-group-keep:time-hard-limit
# One of the feature-2154-accepted-tradeoffs*.sh dispatchers, split for per-file test
# time; all share tests/bin/feature-2154-accepted-tradeoffs-fallback/. The suite's TL3
# gap is in the header of tests/bin/feature-2154-accepted-tradeoffs-fallback.sh.
# This file: resolver argument boundaries (S22-S24, S28). S0 runs here too, since
# every row below rests on the resolver being executable.
set -uo pipefail

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# shellcheck source=tests/lib/harness.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"
# shellcheck source=./feature-2154-accepted-tradeoffs-fallback/common.sh
. "$(dirname "${BASH_SOURCE[0]}")/feature-2154-accepted-tradeoffs-fallback/common.sh"
# shellcheck source=./feature-2154-accepted-tradeoffs-fallback/merged-helpers.sh
. "$CASE_DIR/merged-helpers.sh"

case_begin "resolver-arg-boundary" "bin/resolve-accepted-tradeoffs-file"
# shellcheck source=./feature-2154-accepted-tradeoffs-fallback/resolver-helpers.sh
. "$CASE_DIR/resolver-helpers.sh"
# shellcheck source=./feature-2154-accepted-tradeoffs-fallback/resolver-arg-boundary.sh
. "$CASE_DIR/resolver-arg-boundary.sh"
case_end

finish_results
