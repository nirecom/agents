# Tests: agents/outline-planner/output-format.md
# Tags: outline, planning, skill, scope:common
# Issue #1384 frontrunner-collapse form in the outline planner's output format.
# Sourced by tests/agents/feature-make-outline-plan.sh.

# ---------------------------------------------------------------------------
# Issue #1384: frontrunner-collapse rule
# ---------------------------------------------------------------------------
case_begin "Issue 1384 frontrunner-collapse" "agents/outline-planner/output-format.md"

AGENTS_ROOT_1384="$(cd "$(dirname "$0")/../.." && (pwd -W 2>/dev/null || pwd))"
OUTPUT_FORMAT_1384="$AGENTS_ROOT_1384/agents/outline-planner/output-format.md"

# 1384-2: frontrunner-collapse form present in output-format.md
assert_contains "$OUTPUT_FORMAT_1384" "frontrunner-collapse" \
    "1384-2: frontrunner-collapse form present in agents/outline-planner/output-format.md"

case_end
echo ""
