# Tests: skills/make-outline-plan/SKILL.md
# Tags: outline, planning, skill, scope:common
# Issue #329 accepted-tradeoffs and Issue #462 assemble-mandatory cases.
# Sourced by tests/agents/feature-make-outline-plan.sh.

# ---------------------------------------------------------------------------
# Issue #329: Accepted Tradeoffs section + carry-over log symmetry
# ---------------------------------------------------------------------------
case_begin "Issue 329 accepted-tradeoffs" "skills/make-outline-plan/SKILL.md"

AGENTS_ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
SKILL_REPO="$AGENTS_ROOT/skills/make-outline-plan/SKILL.md"

# #329-1: Accepted Tradeoffs section in SKILL.md
if grep -qF "Accepted Tradeoffs" "$SKILL_REPO" 2>/dev/null; then
    pass "#329-1: 'Accepted Tradeoffs' section present in make-outline-plan/SKILL.md"
else
    fail "#329-1" "'Accepted Tradeoffs' section missing from make-outline-plan/SKILL.md"
fi

# #329-3: round-log + planner-response trailer mechanism. After the _shared/
# extraction, the SKILL.md references skills/_shared/codex-review-loop.md.
if grep -qF "_shared/codex-review-loop.md" "$SKILL_REPO" 2>/dev/null; then
    pass "#329-3: SKILL.md references _shared/codex-review-loop.md"
else
    fail "#329-3" "SKILL.md must reference _shared/codex-review-loop.md"
fi

case_end
echo ""
# ---------------------------------------------------------------------------
# Issue #462: assemble-mandatory.sh mechanical injection checks
# ---------------------------------------------------------------------------
case_begin "Issue 462 assemble-mandatory" "skills/make-outline-plan/SKILL.md"

AGENTS_ROOT_462="$(cd "$(dirname "$0")/../.." && pwd)"
SKILL_462="$AGENTS_ROOT_462/skills/make-outline-plan/SKILL.md"

# The driver assembles every draft, a single approach included:
# tests/skills/feature-3331-drivers-workflow-outline-plan.js (#3331).

# M12b: no verbatim-copy instruction (machine-injection replaces manual copy)
if ! grep -qE "verbatim.copy|copy.*verbatim" "$SKILL_462" 2>/dev/null; then
    pass "M12b: no 'verbatim copy' instruction in make-outline-plan/SKILL.md (machine-injection replaces it)"
else
    fail "M12b" "'verbatim copy' instruction still present in SKILL.md — should be removed"
fi

case_end
echo ""
