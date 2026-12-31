# Tests: agents/outline-reviewer.md, skills/make-outline-plan/SKILL.md
# Tags: outline, planning, skill, scope:common
# Normal cases (SKILL_MD, REVIEWER_MD), Error cases, Edge cases.
# Sourced by tests/agents/feature-make-outline-plan.sh.
# lang-check: ignore -- assertions match Japanese wording in the prompts under test.

# ---------------------------------------------------------------------------
# Normal cases — SKILL_MD
# ---------------------------------------------------------------------------
case_begin "Normal SKILL_MD" "skills/make-outline-plan/SKILL.md"

# N1: frontmatter name: make-outline-plan
assert_contains "$SKILL_MD" "name:[[:space:]]*make-outline-plan" \
    "N1: frontmatter contains 'name: make-outline-plan'"

# N2: outline-planner referenced
assert_contains "$SKILL_MD" "outline-planner" \
    "N2: outline-planner referenced in SKILL_MD"

# N3: outline-reviewer referenced
assert_contains "$SKILL_MD" "outline-reviewer" \
    "N3: outline-reviewer referenced in SKILL_MD"

# The round limit, the intent input, the single-approach path, the planner model and the outline
# output are driver behavior: tests/skills/feature-3331-drivers-workflow-{outline-plan,outline-gate}.js.

case_end
echo ""
# ---------------------------------------------------------------------------
# Normal cases — REVIEWER_MD
# ---------------------------------------------------------------------------
case_begin "Normal REVIEWER_MD" "agents/outline-reviewer.md"

# N14 (#2100): REVIEWER_MD frontmatter keeps a fallback model: equal to the reviewer
# role default in ROLE_TABLE (hooks/lib/role-model.js). First ---...--- pair only.
# Tests LOCAL_REVIEWER_MD (worktree copy).
_n14_js="$(np "$SCRIPT_CHECKOUT_ROOT/hooks/lib/role-model.js")"
_n14_want=$(ROLE_MODEL_JS="$_n14_js" node - 2>/dev/null <<'JS'
const t = require(process.env.ROLE_MODEL_JS).ROLE_TABLE.reviewer;
process.stdout.write(t && typeof t.default === "string" ? t.default : "");
JS
)
if [ -z "$_n14_want" ]; then
    fail "N14" "ROLE_TABLE reviewer default unreadable from hooks/lib/role-model.js"
elif [ ! -f "$LOCAL_REVIEWER_MD" ]; then
    fail "N14" "LOCAL_REVIEWER_MD not found ($LOCAL_REVIEWER_MD)"
else
    # Extract only the first frontmatter block (first ---...--- pair), CR-stripped
    _fm="$(tr -d '\r' < "$LOCAL_REVIEWER_MD" | awk '/^---/{if(++n==1){f=1;next} if(n==2){exit}} f' 2>/dev/null || true)"
    _n14_got="$(printf '%s\n' "$_fm" | sed -n 's/^model:[[:space:]]*//p' | head -1 | sed 's/[[:space:]]*$//')"
    if [ -z "$_fm" ]; then
        fail "N14" "LOCAL_REVIEWER_MD has no frontmatter block"
    elif [ "$_n14_got" = "$_n14_want" ]; then
        pass "N14: LOCAL_REVIEWER_MD frontmatter model: $_n14_want equals reviewer ROLE_TABLE default"
    else
        fail "N14" "LOCAL_REVIEWER_MD frontmatter model: '$_n14_got' != reviewer ROLE_TABLE default '$_n14_want'"
    fi
fi

# N15: APPROVED verdict
assert_contains "$REVIEWER_MD" "APPROVED" \
    "N15: APPROVED verdict defined in REVIEWER_MD"

# N16: both non-APPROVED verdicts (#3077 S10: MISSING_ALTERNATIVE + NEEDS_REVISION)
assert_contains "$LOCAL_REVIEWER_MD" "MISSING_ALTERNATIVE" \
    "N16a: MISSING_ALTERNATIVE verdict defined in LOCAL_REVIEWER_MD"
assert_contains "$LOCAL_REVIEWER_MD" "NEEDS_REVISION" \
    "N16b: NEEDS_REVISION verdict defined in LOCAL_REVIEWER_MD"

# N17: drill-down / file path comment prohibition
assert_contains "$REVIEWER_MD" "drill.down|file path|ファイル.*パス|step.*level|実装.*詳細" \
    "N17: drill-down or file path comment prohibition in REVIEWER_MD"

case_end
echo ""
# ---------------------------------------------------------------------------
# Error cases
# ---------------------------------------------------------------------------
case_begin "Error cases" "agents/outline-reviewer.md"

# E1 (#3077 S10): no third non-APPROVED verdict beyond the two; LGTM is never a verdict.
assert_absent "$LOCAL_REVIEWER_MD" "LGTM" \
    "E1a: LGTM does NOT appear as a verdict in LOCAL_REVIEWER_MD"

assert_contains "$LOCAL_REVIEWER_MD" "MISSING_ALTERNATIVE" \
    "E1b: MISSING_ALTERNATIVE stays a non-APPROVED verdict in LOCAL_REVIEWER_MD"

case_end
echo ""
# ---------------------------------------------------------------------------
# Edge cases
# ---------------------------------------------------------------------------
case_begin "Edge cases" "agents/outline-reviewer.md"

# Ed2 (#3077 S10): LOCAL_REVIEWER_MD has exactly 3 verdict options:
#      APPROVED, MISSING_ALTERNATIVE and NEEDS_REVISION; no LGTM.
if [ ! -f "$LOCAL_REVIEWER_MD" ]; then
    fail "Ed2" "exactly 3 verdict options in LOCAL_REVIEWER_MD (file not found: $LOCAL_REVIEWER_MD)"
else
    _has_approved=0
    _has_missing_alt=0
    _has_lgtm=0
    _has_needs_revision=0
    grep -qF "APPROVED" "$LOCAL_REVIEWER_MD" && _has_approved=1
    grep -qF "MISSING_ALTERNATIVE" "$LOCAL_REVIEWER_MD" && _has_missing_alt=1
    grep -qE "LGTM" "$LOCAL_REVIEWER_MD" && _has_lgtm=1
    grep -qE "NEEDS_REVISION" "$LOCAL_REVIEWER_MD" && _has_needs_revision=1

    if [ "$_has_approved" -eq 1 ] && [ "$_has_missing_alt" -eq 1 ] && \
       [ "$_has_lgtm" -eq 0 ] && [ "$_has_needs_revision" -eq 1 ]; then
        pass "Ed2: exactly 3 verdict options (APPROVED + MISSING_ALTERNATIVE + NEEDS_REVISION, no LGTM) in LOCAL_REVIEWER_MD"
    else
        fail "Ed2" "exactly 3 verdict options check failed (approved=$_has_approved missing_alt=$_has_missing_alt lgtm=$_has_lgtm needs_revision=$_has_needs_revision)"
    fi
fi

case_end
echo ""
