#!/usr/bin/env bash
# tests/bin/feature-630-skill-scripts-extraction.sh
# Tests: bin/run-codex-review-loop, skills/.../scripts/, skills/make-detail-plan/scripts/assemble-mandatory.sh, skills/make-detail-plan/scripts/run-codex-review-loop.sh, skills/make-outline-plan/scripts/assemble-mandatory.sh, skills/make-outline-plan/scripts/run-codex-review-loop.sh
# Tags: outline, planning, detail, skill, bin, scope:issue-specific
#
# Tests for feature/630-skill-scripts-extraction: the rules/ rename
# (prompt-criteria→prompt, docs-convention→docs, test-rules→test) with no stale
# CLAUDE.md / Sub-rules links, inline code blocks extracted to
# skills/.../scripts/ (set -euo pipefail, git mode 100755) and removed from
# SKILL.md.
# Written before the implementation: cases SKIP (not FAIL) until it exists.

if [ -z "$_TIMEOUT_WRAPPED" ]; then
    export _TIMEOUT_WRAPPED=1
    if command -v timeout >/dev/null 2>&1; then
        exec timeout 120 bash "$0" "$@"
    else
        exec perl -e 'alarm 120; exec @ARGV' -- bash "$0" "$@"
    fi
fi

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"

PASS=0
FAIL=0
SKIP=0

pass() { echo "PASS: $1"; PASS=$((PASS + 1)); }
fail() { echo "FAIL: $1: ${2:-}"; FAIL=$((FAIL + 1)); }
skip() { echo "SKIP: $1: ${2:-}"; SKIP=$((SKIP + 1)); }

# ---------------------------------------------------------------------------
# Master skip gate: implementation-dependent tests
# If rules/prompt.md does not exist, the rename hasn't happened yet —
# skip every rename/structure test below.
# ---------------------------------------------------------------------------
RENAME_DONE=false
if [ -f "$REPO_ROOT/rules/prompt.md" ]; then
    RENAME_DONE=true
fi

# ---------------------------------------------------------------------------
# Test 1 — rules/prompt-criteria.md is GONE after rename
# ---------------------------------------------------------------------------
echo "=== Test 1: rules/prompt-criteria.md is GONE ==="
if [ "$RENAME_DONE" = false ]; then
    skip "T1: rules/prompt-criteria.md removed" "run after rules/ rename implementation"
else
    if [ ! -f "$REPO_ROOT/rules/prompt-criteria.md" ]; then
        pass "T1: rules/prompt-criteria.md no longer exists"
    else
        fail "T1: rules/prompt-criteria.md removed" "file still present"
    fi
fi
echo ""

# ---------------------------------------------------------------------------
# Test 2 — rules/prompt.md EXISTS after rename
# ---------------------------------------------------------------------------
echo "=== Test 2: rules/prompt.md EXISTS ==="
if [ -f "$REPO_ROOT/rules/prompt.md" ]; then
    pass "T2: rules/prompt.md exists"
else
    skip "T2: rules/prompt.md exists" "run after rules/ rename implementation"
fi
echo ""

# ---------------------------------------------------------------------------
# Test 3 — rules/docs-convention.md is GONE after rename
# ---------------------------------------------------------------------------
echo "=== Test 3: rules/docs-convention.md is GONE ==="
if [ "$RENAME_DONE" = false ]; then
    skip "T3: rules/docs-convention.md removed" "run after rules/ rename implementation"
else
    if [ ! -f "$REPO_ROOT/rules/docs-convention.md" ]; then
        pass "T3: rules/docs-convention.md no longer exists"
    else
        fail "T3: rules/docs-convention.md removed" "file still present"
    fi
fi
echo ""

# ---------------------------------------------------------------------------
# Test 4 — rules/docs.md EXISTS after rename
# ---------------------------------------------------------------------------
echo "=== Test 4: rules/docs.md EXISTS ==="
if [ -f "$REPO_ROOT/rules/docs.md" ]; then
    pass "T4: rules/docs.md exists"
else
    skip "T4: rules/docs.md exists" "run after rules/ rename implementation"
fi
echo ""

# ---------------------------------------------------------------------------
# Test 5 — rules/docs-convention/ directory is GONE after rename
# ---------------------------------------------------------------------------
echo "=== Test 5: rules/docs-convention/ directory is GONE ==="
if [ "$RENAME_DONE" = false ]; then
    skip "T5: rules/docs-convention/ removed" "run after rules/ rename implementation"
else
    if [ ! -d "$REPO_ROOT/rules/docs-convention" ]; then
        pass "T5: rules/docs-convention/ no longer exists"
    else
        fail "T5: rules/docs-convention/ removed" "directory still present"
    fi
fi
echo ""

# ---------------------------------------------------------------------------
# Test 6 — rules/docs/ directory EXISTS after rename
# ---------------------------------------------------------------------------
echo "=== Test 6: rules/docs/ directory EXISTS ==="
if [ -d "$REPO_ROOT/rules/docs" ]; then
    pass "T6: rules/docs/ exists"
else
    skip "T6: rules/docs/ exists" "run after rules/ rename implementation"
fi
echo ""

# ---------------------------------------------------------------------------
# Test 7 — rules/test-rules/ directory is GONE after rename
# ---------------------------------------------------------------------------
echo "=== Test 7: rules/test-rules/ directory is GONE ==="
if [ "$RENAME_DONE" = false ]; then
    skip "T7: rules/test-rules/ removed" "run after rules/ rename implementation"
else
    if [ ! -d "$REPO_ROOT/rules/test-rules" ]; then
        pass "T7: rules/test-rules/ no longer exists"
    else
        fail "T7: rules/test-rules/ removed" "directory still present"
    fi
fi
echo ""

# ---------------------------------------------------------------------------
# Test 8 — rules/test/ directory EXISTS after rename
# ---------------------------------------------------------------------------
echo "=== Test 8: rules/test/ directory EXISTS ==="
if [ -d "$REPO_ROOT/rules/test" ]; then
    pass "T8: rules/test/ exists"
else
    skip "T8: rules/test/ exists" "run after rules/ rename implementation"
fi
echo ""

# ---------------------------------------------------------------------------
# Test 12 — skills/make-detail-plan/scripts/run-codex-review-loop.sh EXISTS
# ---------------------------------------------------------------------------
echo "=== Test 12: make-detail-plan run-codex-review-loop.sh EXISTS ==="
DETAIL_SCRIPT="$REPO_ROOT/skills/make-detail-plan/scripts/run-codex-review-loop.sh"
if [ -f "$DETAIL_SCRIPT" ]; then
    pass "T12: $DETAIL_SCRIPT exists"
else
    skip "T12: detail-plan run-codex-review-loop.sh" "script not yet extracted"
fi
echo ""

# ---------------------------------------------------------------------------
# Test 13 — skills/make-outline-plan/scripts/run-codex-review-loop.sh EXISTS
# ---------------------------------------------------------------------------
echo "=== Test 13: make-outline-plan run-codex-review-loop.sh EXISTS ==="
OUTLINE_SCRIPT="$REPO_ROOT/skills/make-outline-plan/scripts/run-codex-review-loop.sh"
if [ -f "$OUTLINE_SCRIPT" ]; then
    pass "T13: $OUTLINE_SCRIPT exists"
else
    skip "T13: outline-plan run-codex-review-loop.sh" "script not yet extracted"
fi
echo ""

# ---------------------------------------------------------------------------
# Test 14 — Both run-codex-review-loop.sh scripts contain `set -euo pipefail`
# ---------------------------------------------------------------------------
echo "=== Test 14: scripts contain 'set -euo pipefail' ==="
for s in "$DETAIL_SCRIPT" "$OUTLINE_SCRIPT"; do
    if [ ! -f "$s" ]; then
        skip "T14: $s 'set -euo pipefail'" "script does not exist yet"
        continue
    fi
    if grep -qF 'set -euo pipefail' "$s"; then
        pass "T14: $s contains 'set -euo pipefail'"
    else
        fail "T14: $s 'set -euo pipefail'" "directive not found"
    fi
done
echo ""

# ---------------------------------------------------------------------------
# Test 15 — Both scripts reference `bin/run-codex-review-loop`
# ---------------------------------------------------------------------------
echo "=== Test 15: scripts reference bin/run-codex-review-loop ==="
for s in "$DETAIL_SCRIPT" "$OUTLINE_SCRIPT"; do
    if [ ! -f "$s" ]; then
        skip "T15: $s references bin/run-codex-review-loop" "script does not exist yet"
        continue
    fi
    if grep -qF 'bin/run-codex-review-loop' "$s"; then
        pass "T15: $s references bin/run-codex-review-loop"
    else
        fail "T15: $s reference" "bin/run-codex-review-loop not referenced"
    fi
done
echo ""

# ---------------------------------------------------------------------------
# Test 16 — detail-plan script is executable (git ls-files --stage 100755)
# ---------------------------------------------------------------------------
echo "=== Test 16: detail-plan script is executable in git ==="
if [ ! -f "$DETAIL_SCRIPT" ]; then
    skip "T16: detail-plan script executable" "script does not exist yet"
else
    rel="skills/make-detail-plan/scripts/run-codex-review-loop.sh"
    mode="$(cd "$REPO_ROOT" && git ls-files --stage -- "$rel" 2>/dev/null | awk '{print $1}')"
    if [ -z "$mode" ]; then
        skip "T16: detail-plan script executable" "not tracked by git yet"
    elif [ "$mode" = "100755" ]; then
        pass "T16: $rel has git mode 100755"
    else
        fail "T16: detail-plan script executable" "git mode is $mode (want 100755)"
    fi
fi
echo ""

# ---------------------------------------------------------------------------
# Test 17 — outline-plan script is executable (git ls-files --stage 100755)
# ---------------------------------------------------------------------------
echo "=== Test 17: outline-plan script is executable in git ==="
if [ ! -f "$OUTLINE_SCRIPT" ]; then
    skip "T17: outline-plan script executable" "script does not exist yet"
else
    rel="skills/make-outline-plan/scripts/run-codex-review-loop.sh"
    mode="$(cd "$REPO_ROOT" && git ls-files --stage -- "$rel" 2>/dev/null | awk '{print $1}')"
    if [ -z "$mode" ]; then
        skip "T17: outline-plan script executable" "not tracked by git yet"
    elif [ "$mode" = "100755" ]; then
        pass "T17: $rel has git mode 100755"
    else
        fail "T17: outline-plan script executable" "git mode is $mode (want 100755)"
    fi
fi
echo ""

# ---------------------------------------------------------------------------
# Test 23 — OPTIONAL: detail-plan assemble-mandatory.sh executable + set -euo pipefail
# ---------------------------------------------------------------------------
echo "=== Test 23: OPTIONAL detail-plan assemble-mandatory.sh ==="
DETAIL_ASSEMBLE="$REPO_ROOT/skills/make-detail-plan/scripts/assemble-mandatory.sh"
if [ ! -f "$DETAIL_ASSEMBLE" ]; then
    skip "T23: detail-plan assemble-mandatory.sh" "optional script not present (acceptable)"
else
    any_fail=0
    if ! grep -qF 'set -euo pipefail' "$DETAIL_ASSEMBLE"; then
        fail "T23: detail-plan assemble-mandatory.sh" "missing 'set -euo pipefail'"
        any_fail=1
    fi
    rel="skills/make-detail-plan/scripts/assemble-mandatory.sh"
    mode="$(cd "$REPO_ROOT" && git ls-files --stage -- "$rel" 2>/dev/null | awk '{print $1}')"
    if [ -z "$mode" ]; then
        skip "T23: detail-plan assemble-mandatory.sh executable" "not tracked by git yet"
    elif [ "$mode" != "100755" ]; then
        fail "T23: detail-plan assemble-mandatory.sh executable" "git mode is $mode (want 100755)"
        any_fail=1
    fi
    if [ "$any_fail" -eq 0 ]; then
        pass "T23: detail-plan assemble-mandatory.sh is executable + has set -euo pipefail"
    fi
fi
echo ""

# ---------------------------------------------------------------------------
# Test 24 — OPTIONAL: outline-plan assemble-mandatory.sh executable + set -euo pipefail
# ---------------------------------------------------------------------------
echo "=== Test 24: OPTIONAL outline-plan assemble-mandatory.sh ==="
OUTLINE_ASSEMBLE="$REPO_ROOT/skills/make-outline-plan/scripts/assemble-mandatory.sh"
if [ ! -f "$OUTLINE_ASSEMBLE" ]; then
    skip "T24: outline-plan assemble-mandatory.sh" "optional script not present (acceptable)"
else
    any_fail=0
    if ! grep -qF 'set -euo pipefail' "$OUTLINE_ASSEMBLE"; then
        fail "T24: outline-plan assemble-mandatory.sh" "missing 'set -euo pipefail'"
        any_fail=1
    fi
    rel="skills/make-outline-plan/scripts/assemble-mandatory.sh"
    mode="$(cd "$REPO_ROOT" && git ls-files --stage -- "$rel" 2>/dev/null | awk '{print $1}')"
    if [ -z "$mode" ]; then
        skip "T24: outline-plan assemble-mandatory.sh executable" "not tracked by git yet"
    elif [ "$mode" != "100755" ]; then
        fail "T24: outline-plan assemble-mandatory.sh executable" "git mode is $mode (want 100755)"
        any_fail=1
    fi
    if [ "$any_fail" -eq 0 ]; then
        pass "T24: outline-plan assemble-mandatory.sh is executable + has set -euo pipefail"
    fi
fi
echo ""

# ---------------------------------------------------------------------------
# Summary
# ---------------------------------------------------------------------------
echo "============================================"
echo "Results: $PASS passed, $FAIL failed, $SKIP skipped"
echo "============================================"
if [ "$FAIL" -gt 0 ]; then
    exit 1
fi
exit 0
