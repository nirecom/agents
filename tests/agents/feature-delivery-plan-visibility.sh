#!/usr/bin/env bash
# Tests: agents/detail-planner.md, agents/outline-planner.md, rules/docs.md, skills/clarify-intent/SKILL.md, skills/make-outline-plan/SKILL.md
# Tags: clarify-intent, planning, outline, detail, intent, scope:common
set -uo pipefail

REPO=$(git rev-parse --show-toplevel)
PASS=0
FAIL=0

assert() {
  local desc="$1"
  local result="$2"
  if [ "$result" = "0" ]; then
    echo "OK: $desc"
    ((PASS++))
  else
    echo "FAIL: $desc"
    ((FAIL++))
  fi
}

# Assertion 10 (checked first): every target file must exist
TARGET_FILES=(
  "agents/outline-planner.md"
  "agents/detail-planner.md"
  "skills/make-outline-plan/SKILL.md"
  "skills/clarify-intent/SKILL.md"
  "rules/docs.md"
)
MISSING=0
for f in "${TARGET_FILES[@]}"; do
  if [ ! -f "$REPO/$f" ]; then
    echo "FAIL: missing required target file: $f"
    ((MISSING++))
  fi
done
if [ "$MISSING" -gt 0 ]; then
  FAIL=$((FAIL + MISSING))
  echo ""
  echo "Results: $PASS passed, $FAIL failed"
  echo "ERROR: $MISSING required target file(s) missing — aborting remaining assertions."
  exit 1
fi
echo "OK: every target file exists"
((PASS++))

# The Delivery plan relay is printed by code and pinned in three tests:
# - the planner's DELIVERY_PLAN line: tests/bin/feature-3331-procedure-steps-agents.js
# - into outline.md: tests/skills/feature-3331-drivers-workflow-outline-plan.js
# - shown at the detail stage: tests/skills/feature-3331-make-detail-plan-driver.js

# Assertion 6: make-outline-plan/SKILL.md contains prose preamble instruction
grep -qiE '(prose|preamble)' "$REPO/skills/make-outline-plan/SKILL.md"; assert "make-outline-plan/SKILL.md contains prose/preamble instruction" "$?"

# Summary
echo ""
echo "Results: $PASS passed, $FAIL failed"
if [ "$FAIL" -gt 0 ]; then
  exit 1
fi
