#!/usr/bin/env bash
# tests/bin/feature-2154-accepted-tradeoffs-resolver-edge.sh — TL2 dispatcher, issue #2154.
# Tests: bin/resolve-accepted-tradeoffs-file
# Tags: codex, review, accepted-tradeoffs, security, injection, symlink, scope:issue-specific, TL2, dup-group-keep:time-hard-limit
# One of the feature-2154-accepted-tradeoffs*.sh dispatchers, split for per-file test
# time; all share tests/bin/feature-2154-accepted-tradeoffs-fallback/. The suite's TL3
# gap is in the header of tests/bin/feature-2154-accepted-tradeoffs-fallback.sh.
# This file: resolver edge / containment (S1-S4, S9, S12, S17-S18, I1), untrusted-input
# injection (S5-S16, S25-S26, S29-S30) and substrate modes (S19-S21, S27).
set -uo pipefail

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# shellcheck source=tests/lib/harness.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"
# shellcheck source=./feature-2154-accepted-tradeoffs-fallback/common.sh
. "$(dirname "${BASH_SOURCE[0]}")/feature-2154-accepted-tradeoffs-fallback/common.sh"
# shellcheck source=./feature-2154-accepted-tradeoffs-fallback/merged-helpers.sh
. "$CASE_DIR/merged-helpers.sh"

case_begin "resolver-edge-injection-substrate" "bin/resolve-accepted-tradeoffs-file"
# shellcheck source=./feature-2154-accepted-tradeoffs-fallback/resolver-helpers.sh
. "$CASE_DIR/resolver-helpers.sh"
# shellcheck source=./feature-2154-accepted-tradeoffs-fallback/resolver-edge-security.sh
. "$CASE_DIR/resolver-edge-security.sh"
# shellcheck source=./feature-2154-accepted-tradeoffs-fallback/resolver-untrusted-input-injection.sh
. "$CASE_DIR/resolver-untrusted-input-injection.sh"
# shellcheck source=./feature-2154-accepted-tradeoffs-fallback/resolver-substrate-modes.sh
. "$CASE_DIR/resolver-substrate-modes.sh"
case_end

finish_results
