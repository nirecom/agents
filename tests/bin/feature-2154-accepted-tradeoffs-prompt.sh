#!/usr/bin/env bash
# tests/bin/feature-2154-accepted-tradeoffs-prompt.sh — TL2 dispatcher, issue #2154 Layer B.
# Tests: bin/review-plan-codex
# Tags: codex, review, accepted-tradeoffs, prompt-assembly, settled-decisions, scope:issue-specific, TL2, dup-group-keep:time-hard-limit
# One of the feature-2154-accepted-tradeoffs*.sh dispatchers, split for per-file test
# time; all share tests/bin/feature-2154-accepted-tradeoffs-fallback/. The suite's TL3
# gap is in the header of tests/bin/feature-2154-accepted-tradeoffs-fallback.sh.
# This file: prompt assembly (Layer B), delimiter forgery (case 14), guard-sentence
# placement (case 15). bin/review-plan-codex runs for real; only `codex` is mocked.
set -uo pipefail

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# shellcheck source=tests/lib/harness.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"
# shellcheck source=tests/lib/codex-reviewer-fixture.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/codex-reviewer-fixture.sh"
cxf_own_codex
# shellcheck source=./feature-2154-accepted-tradeoffs-fallback/common.sh
. "$(dirname "${BASH_SOURCE[0]}")/feature-2154-accepted-tradeoffs-fallback/common.sh"
# shellcheck source=./feature-2154-accepted-tradeoffs-fallback/mock-codex.sh
. "$CASE_DIR/mock-codex.sh"

case_begin "layer-b-prompt-assembly" "bin/review-plan-codex"
# shellcheck source=./feature-2154-accepted-tradeoffs-fallback/layer-b-prompt.sh
. "$CASE_DIR/layer-b-prompt.sh"
# Layer B first: the forgery and placement cases consume its run_rpc / prompt_* helpers.
# shellcheck source=./feature-2154-accepted-tradeoffs-fallback/prompt-delimiter-forgery.sh
. "$CASE_DIR/prompt-delimiter-forgery.sh"
# shellcheck source=./feature-2154-accepted-tradeoffs-fallback/prompt-guard-placement.sh
. "$CASE_DIR/prompt-guard-placement.sh"
case_end

case_begin "delta-input-and-over-limit" "bin/review-plan-codex"
# shellcheck source=./feature-2154-accepted-tradeoffs-fallback/delta-input.sh
. "$CASE_DIR/delta-input.sh"
case_end

finish_results
