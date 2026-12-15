#!/bin/bash
# tests/hooks/feature-workflow-init-routing/w-series.sh
# Tests: skills/workflow-init/SKILL.md
# Tags: workflow, init, routing, multi-n, scope:common
#
# W-series: Issue #444 (multi-N closes_issues) and Issue #797 (all-N routing)
# checks on the workflow-init driver phases (W6a, W12a, W14a).

set -uo pipefail
SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"

# shellcheck source=_lib.sh
. "$(dirname "${BASH_SOURCE[0]}")/_lib.sh"

echo "=== Issue #444: workflow-init multi-N ==="
echo ""

# W6a: >=2 issues handled by driver detect-issues phase (no AskUserQuestion for primary selection).
# Driver detect-issues.js processes all tokens without interactive narrowing.
DETECT_ISSUES_JS="$SCRIPT_CHECKOUT_ROOT/bin/workflow/lib/workflow-init/phases/detect-issues.js"
if [ ! -f "$DETECT_ISSUES_JS" ]; then
    fail "W6a: driver detect-issues.js not found (>=2 branch check failed)"
elif grep -qiE "(AskUserQuestion|pick.one|primary.issue)" "$DETECT_ISSUES_JS"; then
    fail "W6a: detect-issues.js must not invoke AskUserQuestion or reference 'primary issue'"
else
    pass "W6a: detect-issues.js handles >=2 tokens without AskUserQuestion or primary-issue narrowing"
fi

# W12a: WI-4 (driver fetch-issues phase) covers all-N fetch.
echo ""
echo "--- Issue #797: all-N routing assertions ---"

FETCH_ISSUES_JS="$SCRIPT_CHECKOUT_ROOT/bin/workflow/lib/workflow-init/phases/fetch-issues.js"
if [ ! -f "$FETCH_ISSUES_JS" ]; then
    fail "W12a: driver fetch-issues.js not found (all-N fetch check failed)"
elif grep -qE "(for|forEach|map|issues\.)" "$FETCH_ISSUES_JS" && grep -qE "issue.*view|gh.*issue" "$FETCH_ISSUES_JS"; then
    pass "W12a: driver fetch-issues.js contains all-N loop fetching via gh issue view"
else
    fail "W12a: driver fetch-issues.js must contain a loop for gh issue view per N"
fi

# W14a: WI-8 (driver route-decision phase) routing predicate covers all N.
ROUTE_DECISION_JS="$SCRIPT_CHECKOUT_ROOT/bin/workflow/lib/workflow-init/phases/route-decision.js"
if [ ! -f "$ROUTE_DECISION_JS" ]; then
    fail "W14a: driver route-decision.js not found (all-N predicate check failed)"
elif grep -qE "(every|all|forEach|issues\.)" "$ROUTE_DECISION_JS" && grep -qE "intent.clarified" "$ROUTE_DECISION_JS"; then
    pass "W14a: driver route-decision.js contains all-N routing predicate with intent:clarified"
else
    fail "W14a: driver route-decision.js must contain all-N routing predicate (every N intent:clarified check)"
fi

echo ""
echo "Results: $PASS passed, $FAIL failed"
[ "$FAIL" -eq 0 ]
