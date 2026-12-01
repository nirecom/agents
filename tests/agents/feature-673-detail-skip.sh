#!/usr/bin/env bash
# Tests: agents/detail-planner.md, skills/make-detail-plan/SKILL.md, bin/workflow/next-step, bin/workflow/lib/next-step/
# Tags: worktree, detail, planning, sentinel, workflow, scope:issue-specific
# #673 change ⑤ (DETAIL_SKIPPABLE_BY_PLANNER, a planner-side fallback notice) as retired by #3077 S11/S12:
# the planner no longer judges the old 3 skip conditions nor emits the sentinel, and make-detail-plan
# drops MDP-4a. The authoritative skip stays the pre-flight recorded verdict read by bin/workflow/next-step.
set -uo pipefail

AGENTS_WORKTREE="$(cd "$(dirname "$0")/../.." && pwd)"
DETAIL_PLANNER="$AGENTS_WORKTREE/agents/detail-planner.md"
PROCEDURE="$AGENTS_WORKTREE/agents/detail-planner/procedure.md"
SKILL_MD="$AGENTS_WORKTREE/skills/make-detail-plan/SKILL.md"
ERRORS=0

fail() { echo "FAIL: $1"; ERRORS=$((ERRORS + 1)); }
pass() { echo "PASS: $1"; }

for f in "$DETAIL_PLANNER" "$PROCEDURE" "$SKILL_MD"; do
    if [[ ! -f "$f" ]]; then
        echo "FAIL: $f does not exist"
        exit 1
    fi
done

# 1-3. No planner prompt nor the skill still carries the retired sentinel.
for f in "$DETAIL_PLANNER" "$PROCEDURE" "$SKILL_MD"; do
    if grep -q "DETAIL_SKIPPABLE_BY_PLANNER" "$f"; then
        fail "retired sentinel DETAIL_SKIPPABLE_BY_PLANNER still in ${f#"$AGENTS_WORKTREE"/}"
    else
        pass "retired sentinel absent from ${f#"$AGENTS_WORKTREE"/}"
    fi
done

# 4. The MDP-4a sentinel-detection step is gone from the skill.
if grep -q "^### MDP-4a" "$SKILL_MD"; then
    fail "4: SKILL.md still has the ### MDP-4a sentinel-detection step"
else
    pass "4: SKILL.md has no ### MDP-4a step"
fi

# 5. The planner procedure no longer asks the planner to judge "ALL three conditions".
if grep -qiE "all three conditions|3 skip conditions" "$PROCEDURE"; then
    fail "5: procedure.md still carries the old 3-condition planner-side skip"
else
    pass "5: procedure.md has no planner-side 3-condition skip"
fi

# 6. MDP-4 and MDP-5 stay in order (the removal did not drop the surrounding steps).
STEP4_LINE=$(grep -n "^### MDP-4 " "$SKILL_MD" | head -1 | cut -d: -f1)
STEP5_LINE=$(grep -n "^### MDP-5 " "$SKILL_MD" | head -1 | cut -d: -f1)
if [[ -n "$STEP4_LINE" && -n "$STEP5_LINE" && "$STEP4_LINE" -lt "$STEP5_LINE" ]]; then
    pass "6: MDP-4 (line $STEP4_LINE) precedes MDP-5 (line $STEP5_LINE)"
else
    fail "6: MDP-4 / MDP-5 headings missing or out of order (MDP-4=$STEP4_LINE MDP-5=$STEP5_LINE)"
fi

echo ""
if [[ $ERRORS -eq 0 ]]; then
    echo "All tests passed."
    exit 0
else
    echo "$ERRORS test(s) failed."
    exit 1
fi
