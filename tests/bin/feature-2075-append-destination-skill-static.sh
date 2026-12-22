#!/usr/bin/env bash
# tests/bin/feature-2075-append-destination-skill-static.sh
# Tests: skills/write-tests/SKILL.md,skills/review-tests/SKILL.md,skills/review-tests/scripts/select-staged-files.sh,skills/_shared/test-design/append-vs-new.md,skills/run-tests/SKILL.md,bin/lib/test-frontmatter-fix.sh,install/settings-allow-commands.txt
# Tags: scope:issue-specific
# #2075 skill wiring and staged selection (S1-S24). Case files and shared fixtures:
# tests/bin/feature-2075-append-destination/.
# TL3 gap (what this test does NOT catch):
# - whether a live review-tests run actually invokes the helper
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
case_begin "preconditions-select-staged-files" "skills/review-tests/scripts/select-staged-files.sh"
if [[ -f "$SELECT_SH" ]]; then pass "P0 skills/review-tests/scripts/select-staged-files.sh exists"; else fail "P0 skills/review-tests/scripts/select-staged-files.sh missing at $SELECT_SH"; fi
case_end

case_begin "preconditions-write-tests-skill" "skills/write-tests/SKILL.md"
if [[ -f "$WT_SKILL" ]]; then pass "P0 skills/write-tests/SKILL.md exists"; else fail "P0 skills/write-tests/SKILL.md missing at $WT_SKILL"; fi
case_end

case_begin "preconditions-review-tests-skill" "skills/review-tests/SKILL.md"
if [[ -f "$RT_SKILL" ]]; then pass "P0 skills/review-tests/SKILL.md exists"; else fail "P0 skills/review-tests/SKILL.md missing at $RT_SKILL"; fi
case_end

case_begin "preconditions-test-design-append" "skills/_shared/test-design/append-vs-new.md"
if [[ -f "$TD_SHARED" ]]; then pass "P0 skills/_shared/test-design.md exists"; else fail "P0 skills/_shared/test-design.md missing at $TD_SHARED"; fi
if [[ -f "$TD_APPEND" ]]; then pass "P0 skills/_shared/test-design/append-vs-new.md exists"; else fail "P0 skills/_shared/test-design/append-vs-new.md missing at $TD_APPEND"; fi
case_end

case_begin "preconditions-allow-commands" "install/settings-allow-commands.txt"
if [[ -f "$ALLOW_TXT" ]]; then pass "P0 install/settings-allow-commands.txt exists"; else fail "P0 install/settings-allow-commands.txt missing at $ALLOW_TXT"; fi
case_end

case_begin "preconditions-run-tests-skill" "skills/run-tests/SKILL.md"
if [[ -f "$AGENTS_ROOT/skills/run-tests/SKILL.md" ]]; then
    pass "P0-ext skills/run-tests/SKILL.md exists (used by this test suite)"
else
    fail "P0-ext skills/run-tests/SKILL.md missing"
fi
case_end

case_begin "preconditions-frontmatter-fix" "bin/lib/test-frontmatter-fix.sh"
if [[ -f "$AGENTS_ROOT/bin/lib/test-frontmatter-fix.sh" ]]; then
    pass "P0-ext bin/lib/test-frontmatter-fix.sh exists (used by this test suite)"
else
    fail "P0-ext bin/lib/test-frontmatter-fix.sh missing"
fi
case_end

# ── Case files ──────────────────────────────────────────────────────────────
# shellcheck source=feature-2075-append-destination/skill-static-cases.sh
. "$GROUP_DIR/skill-static-cases.sh"

f2075_ledger_quiet "${BASH_SOURCE[0]}"
f2075_finish
