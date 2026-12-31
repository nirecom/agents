#!/bin/bash
# structural-tests.sh: SKILL.md + renderer structural assertions (S-series)
# Tests: skills/session-close/SKILL.md, bin/render-final-report.js
# Tags: scope:issue-specific
#
# Sourced helpers: feature-1463-session-close-scriptify/helpers.sh

. "$(dirname "${BASH_SOURCE[0]}")/helpers.sh"

test_S1_skill_no_node_e() {
    if [ ! -f "$SKILL_MD" ]; then
        skip "S1_skill_no_node_e (skills/session-close/SKILL.md missing)"
        return
    fi
    local n; n="$(grep -cF "node -e" "$SKILL_MD" 2>/dev/null || true)"
    if [ "$n" = "0" ]; then
        pass "S1_skill_no_node_e: SKILL.md contains 0 'node -e' occurrences"
    else
        fail "S1_skill_no_node_e: expected 0 'node -e', found $n"
    fi
}

test_S2_skill_under_200_lines() {
    if [ ! -f "$SKILL_MD" ]; then
        skip "S2_skill_under_200_lines (skills/session-close/SKILL.md missing)"
        return
    fi
    local n; n="$(wc -l < "$SKILL_MD" | tr -d ' ')"
    if [ "$n" -lt 200 ]; then
        pass "S2_skill_under_200_lines: SKILL.md is $n lines (<200)"
    else
        fail "S2_skill_under_200_lines: SKILL.md is $n lines (expected <200)"
    fi
}

# The render, route and SC-7 calls: tests/skills/feature-3331-drivers-release-session-close.js (#3331).

test_S6_render_requires_schema() {
    if [ ! -f "$RENDER_JS" ]; then
        skip "S6_render_requires_schema (bin/render-final-report.js missing)"
        return
    fi
    if grep -qE "require\(.*final-report-schema" "$RENDER_JS"; then
        pass "S6_render_requires_schema: render-final-report.js requires hooks/lib/final-report-schema"
    else
        fail "S6_render_requires_schema: render-final-report.js does not require final-report-schema"
    fi
}

# ============ Run all ============

test_S1_skill_no_node_e
test_S2_skill_under_200_lines
test_S6_render_requires_schema

echo ""
echo "Total: PASS=$PASS FAIL=$FAIL SKIP=$SKIP"
exit $FAIL
