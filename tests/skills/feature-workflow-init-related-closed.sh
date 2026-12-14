#!/usr/bin/env bash
# Tests: skills/workflow-init/SKILL.md
# Tags: workflow-init, github, issues, session-dedup, static-grep, scope:issue-specific, migrate
# Line-count check for skills/workflow-init/SKILL.md (#2473 G12-5).

set -u

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
SKILL="$SCRIPT_CHECKOUT_ROOT/skills/workflow-init/SKILL.md"

PASS=0
FAIL=0

pass() { echo "PASS: $1"; PASS=$((PASS + 1)); }
fail() { echo "FAIL: $1"; FAIL=$((FAIL + 1)); }

# Existence gate
if [ ! -f "$SKILL" ]; then
    echo "FAIL: skills/workflow-init/SKILL.md not found"
    echo ""
    echo "Results: 0 passed, 1 failed"
    exit 1
fi

SKILL_LINES=$(wc -l < "$SKILL" | tr -d ' ')
if [ "$SKILL_LINES" -le 100 ]; then
    pass "G12-5: workflow-init SKILL.md stays at or under 100 lines ($SKILL_LINES)"
else
    fail "G12-5: workflow-init SKILL.md has $SKILL_LINES lines (limit 100)"
fi

echo ""
echo "Results: $PASS passed, $FAIL failed"
exit $((FAIL > 0 ? 1 : 0))
