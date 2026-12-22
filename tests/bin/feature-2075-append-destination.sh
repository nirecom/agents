#!/usr/bin/env bash
# tests/bin/feature-2075-append-destination.sh
# Tests: bin/find-tests-for-source.sh,bin/resolve-worktree-path
# Tags: scope:issue-specific, dup-group-keep:time-hard-limit
# #2075 worktree selection and the suite-integrity check over every sibling
# feature-2075-append-destination*.sh; skill wiring is in the -skill-static sibling.
# TL3 gap (what this test does NOT catch):
# - whether a live write-tests / review-tests run actually invokes the helper
# - whether RT-1a's reviewer LLM raises the gap the row makes available to it
# Mitigation: WORKFLOW_USER_VERIFIED preflight, category skill-orchestration.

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

# ── Preconditions (one case per # Tests: path) ──────────────────────────────
case_begin "preconditions-resolve-worktree-path" "bin/resolve-worktree-path"
if [[ -f "$AGENTS_ROOT/bin/resolve-worktree-path" ]]; then
    pass "P0-ext bin/resolve-worktree-path exists (used by this test suite)"
else
    fail "P0-ext bin/resolve-worktree-path missing"
fi
case_end

# ── Case files ──────────────────────────────────────────────────────────────
# shellcheck source=feature-2075-append-destination/worktree-select-cases.sh
. "$GROUP_DIR/worktree-select-cases.sh"

case_begin "suite-integrity" "bin/find-tests-for-source.sh"

# ── Case-file set integrity, across every entrypoint of this suite ──────────
GRP_PRESENT="$(ls -1 "$GROUP_DIR" 2>/dev/null | grep '\.sh$' | grep -v '^_' | sort)"
# Not deduplicated: a case file sourced by two entrypoints is a mismatch too.
GRP_SOURCED="$(f2075_all_sourced "$AGENTS_ROOT"/tests/bin/feature-2075-append-destination*.sh)"

GRP_UNSOURCED="$(grp_only_in_first "$GRP_PRESENT" "$GRP_SOURCED")"
GRP_ABSENT="$(grp_only_in_first "$GRP_SOURCED" "$GRP_PRESENT")"

if [[ -z "$GRP_UNSOURCED" && -z "$GRP_ABSENT" ]]; then
    pass "GRP1 every case file is sourced and every sourced case file exists"
else
    fail "GRP1 case file set mismatch — present-but-unsourced: [${GRP_UNSOURCED:-none}] sourced-but-missing-or-twice: [${GRP_ABSENT:-none}]"
fi

f2075_ledger "${BASH_SOURCE[0]}"

if [[ -z "$GRP_UNFINISHED" && -z "$GRP_UNEXPECTED" ]]; then
    pass "GRP2 every sourced case file ran through to its completion marker"
else
    fail "GRP2 case file completion mismatch — sourced-but-unfinished: [${GRP_UNFINISHED:-none}] marked-but-not-sourced: [${GRP_UNEXPECTED:-none}]"
fi

# CASE1 — the planned case ledger: every id planned for a sourced case file must
# have reported, so a deleted case block cannot pass silently.
if [[ -z "$CASE_MISSING" ]]; then
    pass "CASE1 every planned case id ran"
else
    fail "CASE1 planned case ids that never ran: [$CASE_MISSING]"
fi

case_end

f2075_finish
