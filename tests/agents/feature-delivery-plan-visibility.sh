#!/usr/bin/env bash
# Tests: agents/detail-planner.md, agents/outline-planner.md, rules/docs.md, skills/clarify-intent/SKILL.md, skills/make-detail-plan/SKILL.md, skills/make-outline-plan/SKILL.md
# Tags: clarify-intent, planning, outline, detail, intent, scope:issue-specific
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

# Assertion 10 (checked first): all 6 target files must exist
TARGET_FILES=(
  "agents/outline-planner.md"
  "agents/detail-planner.md"
  "skills/make-outline-plan/SKILL.md"
  "skills/make-detail-plan/SKILL.md"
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
echo "OK: all 6 target files exist"
((PASS++))

# Assertion 4: make-outline-plan/SKILL.md contains DELIVERY_PLAN:
grep -qF 'DELIVERY_PLAN:' "$REPO/skills/make-outline-plan/SKILL.md"; assert "make-outline-plan/SKILL.md contains 'DELIVERY_PLAN:'" "$?"

# Assertion 5: make-outline-plan/SKILL.md Output Schema section mentions Delivery plan
grep -A 20 '## Output Schema' "$REPO/skills/make-outline-plan/SKILL.md" | grep -qE 'Delivery plan'; assert "make-outline-plan/SKILL.md Output Schema mentions 'Delivery plan'" "$?"

# Assertion 6: make-outline-plan/SKILL.md contains prose preamble instruction
grep -qiE '(prose|preamble)' "$REPO/skills/make-outline-plan/SKILL.md"; assert "make-outline-plan/SKILL.md contains prose/preamble instruction" "$?"

# Assertion 7: make-detail-plan/SKILL.md has 'delivery plan' before first AskUserQuestion
DP_DETAIL_LINE=$(grep -in 'delivery plan' "$REPO/skills/make-detail-plan/SKILL.md" | head -1 | cut -d: -f1)
AUQ_LINE=$(grep -in 'AskUserQuestion' "$REPO/skills/make-detail-plan/SKILL.md" | head -1 | cut -d: -f1)
if [ -n "$DP_DETAIL_LINE" ] && [ -n "$AUQ_LINE" ] && [ "$DP_DETAIL_LINE" -lt "$AUQ_LINE" ]; then
  echo "OK: make-detail-plan/SKILL.md has 'delivery plan' (line $DP_DETAIL_LINE) before first AskUserQuestion (line $AUQ_LINE)"
  ((PASS++))
else
  echo "FAIL: make-detail-plan/SKILL.md 'delivery plan' not found before AskUserQuestion (delivery plan line: '${DP_DETAIL_LINE:-not found}', AskUserQuestion line: '${AUQ_LINE:-not found}')"
  ((FAIL++))
fi

# Summary
echo ""
echo "Results: $PASS passed, $FAIL failed"
if [ "$FAIL" -gt 0 ]; then
  exit 1
fi
