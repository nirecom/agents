#!/usr/bin/env bash
# tests/bin/feature-2154-accepted-tradeoffs-fallback.sh — TL2 dispatcher, issue #2154 causes 1+2.
# Tests: bin/resolve-accepted-tradeoffs-file, skills/review-tests/scripts/run-codex-review-loop.sh, skills/make-outline-plan/scripts/run-codex-review-loop.sh, skills/make-detail-plan/scripts/run-codex-review-loop.sh, skills/review-plan-security/scripts/run-codex-review-loop.sh, bin/review-plan-codex
# Tags: codex, review, accepted-tradeoffs, fallback, settled-decisions, scope:issue-specific
# Split per rules/coding/file-split.md (Pattern A): setup lives in the sibling
# folder's common.sh, the cases in that folder. For per-file test time the suite
# runs from five dispatchers sharing that folder; this one runs Layer A (fallback
# resolution). The others: feature-2154-accepted-tradeoffs-prompt.sh (Layer B,
# cases 14-15), -wrapper-failure.sh, -resolver-edge.sh, -resolver-args.sh.
set -uo pipefail

# TL3 gap (what this test does NOT catch):
# - The real codex CLI is mocked in BOTH layers, so "the deferred/delegated
#   decision lands as settled and is not re-raised as a HIGH concern" is never
#   observed — only that the bytes reach codex's stdin.
# - Whether the limiting sentence measurably reduces review round-trips.
# Closest-to-action mitigation: operational observation after merge — intent.md
# `## Constraints` defers effectiveness verification to measuring re-raise
# frequency in later review-tests / review-plan-security runs.

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# shellcheck source=tests/lib/harness.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"
# shellcheck source=./feature-2154-accepted-tradeoffs-fallback/common.sh
. "$(dirname "${BASH_SOURCE[0]}")/feature-2154-accepted-tradeoffs-fallback/common.sh"
# shellcheck source=./feature-2154-accepted-tradeoffs-fallback/merged-helpers.sh
. "$CASE_DIR/merged-helpers.sh"

case_begin "layer-a-fallback-resolution" "bin/resolve-accepted-tradeoffs-file"
# shellcheck source=./feature-2154-accepted-tradeoffs-fallback/layer-a-resolution.sh
. "$CASE_DIR/layer-a-resolution.sh"
case_end

finish_results
