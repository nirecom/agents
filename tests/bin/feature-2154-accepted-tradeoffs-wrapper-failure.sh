#!/usr/bin/env bash
# tests/bin/feature-2154-accepted-tradeoffs-wrapper-failure.sh — TL2 dispatcher, issue #2154.
# Tests: skills/make-outline-plan/scripts/run-codex-review-loop.sh, skills/make-detail-plan/scripts/run-codex-review-loop.sh, skills/review-plan-security/scripts/run-codex-review-loop.sh, skills/review-tests/scripts/run-codex-review-loop.sh, bin/review-plan-codex, bin/resolve-accepted-tradeoffs-file
# Tags: codex, review, accepted-tradeoffs, exit-code, fail-closed, scope:issue-specific, TL2, dup-group-keep:time-hard-limit
# One of the feature-2154-accepted-tradeoffs*.sh dispatchers, split for per-file test
# time; all share tests/bin/feature-2154-accepted-tradeoffs-fallback/. The suite's TL3
# gap is in the header of tests/bin/feature-2154-accepted-tradeoffs-fallback.sh.
# This file: the wrapper failure path (F1-F4), settled-decision sinks (F5), and the
# killed/failed codex run (F6, F7). `codex` is mocked throughout.
set -uo pipefail

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# shellcheck source=tests/lib/harness.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"
# shellcheck source=tests/lib/codex-reviewer-fixture.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/codex-reviewer-fixture.sh"
cxf_own_codex
# shellcheck source=./feature-2154-accepted-tradeoffs-fallback/common.sh
. "$(dirname "${BASH_SOURCE[0]}")/feature-2154-accepted-tradeoffs-fallback/common.sh"
# shellcheck source=./feature-2154-accepted-tradeoffs-fallback/merged-helpers.sh
. "$CASE_DIR/merged-helpers.sh"
# shellcheck source=./feature-2154-accepted-tradeoffs-fallback/mock-codex.sh
. "$CASE_DIR/mock-codex.sh"
# The wrappers below run hooks: restate common.sh's pins here, since
# bin/check-plans-dir-isolation.sh inherits a pin only from the direct parent,
# through the static source path used below (rules/test/fixture-isolation.md).
export WORKFLOW_STATE_DIR="$TMPROOT/workflow-state" WORKFLOW_PLANS_DIR="$TMPROOT/workflow-plans"

case_begin "wrapper-resolver-failure" "skills/review-tests/scripts/run-codex-review-loop.sh"
# shellcheck source=./feature-2154-accepted-tradeoffs-fallback/wrapper-resolver-failure.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/bin/feature-2154-accepted-tradeoffs-fallback/wrapper-resolver-failure.sh"
case_end

finish_results
