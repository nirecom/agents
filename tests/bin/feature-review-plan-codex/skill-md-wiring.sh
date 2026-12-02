# Tests: bin/review-plan-codex, bin/run-codex-review-loop, skills/_shared/codex-review-loop.md, skills/_shared/codex-review-loop/exit-codes.md, skills/make-detail-plan/SKILL.md, skills/make-outline-plan/SKILL.md
# Tags: outline, planning, detail, codex, review, scope:common, role-model
# ===========================================================================
# SKILL.md wiring: run-codex-review-loop invocation, exit-4 rule, flat ~/.workflow-plans/ paths
# ===========================================================================

# ---------------------------------------------------------------------------
# 27. make-detail-plan SKILL.md invokes run-codex-review-loop; shim has context strings
# ---------------------------------------------------------------------------
case_begin "make-detail-plan-skill-md-wiring" "skills/make-detail-plan/SKILL.md"
DETAIL_SKILL="$AGENTS_ROOT/skills/make-detail-plan/SKILL.md"
SHARED_LOOP="$AGENTS_ROOT/skills/_shared/codex-review-loop.md"
EXIT_CODES_DOC="$AGENTS_ROOT/skills/_shared/codex-review-loop/exit-codes.md"
ERRS27=0

check_shared() {
  local pattern="$1"
  if ! grep -qF -- "$pattern" "$SHARED_LOOP"; then
    fail "codex-review-loop.md missing: $pattern"
    ERRS27=$((ERRS27 + 1))
  fi
}

check_exit_codes() {
  local pattern="$1"
  if ! grep -qF -- "$pattern" "$EXIT_CODES_DOC"; then
    fail "codex-review-loop/exit-codes.md missing: $pattern"
    ERRS27=$((ERRS27 + 1))
  fi
}

# #2814 4-1: each part opens with the role marker, then the `## <role>` section heading.
check_shared "## intent"
check_shared "## outline"
check_shared "If only the intent file exists"
check_shared "If only the outline file exists"
check_shared "If neither exists"
check_shared 'codex-context-section: intent source=<PLANS_DIR>/<session-id>-intent.md'
check_shared 'codex-context-section: outline source=<PLANS_DIR>/<session-id>-outline.md'
check_exit_codes "HALT with blocking error"
check_exit_codes "Do **NOT** fall back"

if ! grep -qF 'run-codex-review-loop' "$DETAIL_SKILL"; then
  fail "make-detail-plan SKILL.md: must invoke bin/run-codex-review-loop"
  ERRS27=$((ERRS27 + 1))
fi

if ! grep -qF 'Exit 4 must NOT trigger' "$DETAIL_SKILL"; then
  fail "make-detail-plan SKILL.md: must state exit 4 no-fallback rule"
  ERRS27=$((ERRS27 + 1))
fi

if grep -qF '| Exit | Meaning |' "$DETAIL_SKILL"; then
  fail "make-detail-plan SKILL.md: must not duplicate exit-code mapping table"
  ERRS27=$((ERRS27 + 1))
fi

if [[ $ERRS27 -eq 0 ]]; then
  pass "make-detail-plan SKILL.md + shared loop: context wiring, wrapper invoked, exit-4 rule, no duplication"
fi
case_end

# ---------------------------------------------------------------------------
# 28. SKILL.md files use flat ~/.workflow-plans/ paths (#866 — no drafts/)
# ---------------------------------------------------------------------------
case_begin "skill-md-flat-plans-paths" "skills/make-detail-plan/SKILL.md"
OUTLINE_SKILL="$AGENTS_ROOT/skills/make-outline-plan/SKILL.md"
ERRS28=0

# make-outline-plan: must contain flat root path and must NOT contain %TEMP%, /tmp/,
# or any drafts/ subdir reference.
if ! grep -qF '$PLANS_DIR/$SESSION_ID-outline.md' "$OUTLINE_SKILL"; then
  fail "make-outline-plan SKILL.md: missing \$PLANS_DIR/\$SESSION_ID-outline.md (flat path)"
  ERRS28=$((ERRS28 + 1))
fi
if grep -qF '%TEMP%' "$OUTLINE_SKILL"; then
  fail "make-outline-plan SKILL.md: still contains %TEMP% reference"
  ERRS28=$((ERRS28 + 1))
fi
if grep -qE '/tmp/[^/]*-outline-draft' "$OUTLINE_SKILL"; then
  fail "make-outline-plan SKILL.md: still contains /tmp/<session-id>-outline-draft reference"
  ERRS28=$((ERRS28 + 1))
fi
if grep -qF '~/.workflow-plans/drafts/' "$OUTLINE_SKILL"; then
  fail "make-outline-plan SKILL.md: still contains drafts/ subdir reference (removed in #866)"
  ERRS28=$((ERRS28 + 1))
fi

# make-detail-plan: must contain flat root path and must NOT contain %TEMP%, /tmp/,
# or any drafts/ subdir reference.
if ! grep -qF '$PLANS_DIR/$SESSION_ID-detail.md' "$DETAIL_SKILL"; then
  fail "make-detail-plan SKILL.md: missing \$PLANS_DIR/\$SESSION_ID-detail.md (flat path)"
  ERRS28=$((ERRS28 + 1))
fi
if grep -qF '%TEMP%' "$DETAIL_SKILL"; then
  fail "make-detail-plan SKILL.md: still contains %TEMP% reference"
  ERRS28=$((ERRS28 + 1))
fi
if grep -qE '/tmp/[^/]*-detail-draft' "$DETAIL_SKILL"; then
  fail "make-detail-plan SKILL.md: still contains /tmp/<session-id>-detail-draft reference"
  ERRS28=$((ERRS28 + 1))
fi
if grep -qF '~/.workflow-plans/drafts/' "$DETAIL_SKILL"; then
  fail "make-detail-plan SKILL.md: still contains drafts/ subdir reference (removed in #866)"
  ERRS28=$((ERRS28 + 1))
fi

if [[ $ERRS28 -eq 0 ]]; then
  pass "SKILL.md files: both use flat ~/.workflow-plans/ paths (no drafts/, %TEMP%, /tmp/)"
fi
case_end

# ---------------------------------------------------------------------------
# 29. make-outline-plan SKILL.md invokes run-codex-review-loop; exit-4 rule present
# ---------------------------------------------------------------------------
case_begin "make-outline-plan-skill-md-wiring" "skills/make-outline-plan/SKILL.md"
ERRS29=0

if ! grep -qF 'run-codex-review-loop' "$OUTLINE_SKILL"; then
  fail "make-outline-plan SKILL.md: must invoke bin/run-codex-review-loop"
  ERRS29=$((ERRS29 + 1))
fi

if ! grep -qF 'Exit 4 must NOT trigger' "$OUTLINE_SKILL"; then
  fail "make-outline-plan SKILL.md: must state exit 4 no-fallback rule"
  ERRS29=$((ERRS29 + 1))
fi

if grep -qF '| Exit | Meaning |' "$OUTLINE_SKILL"; then
  fail "make-outline-plan SKILL.md: must not duplicate exit-code mapping table"
  ERRS29=$((ERRS29 + 1))
fi

if ! grep -qE '<CONTROL_DIR>/<(FORMAT|fmt)>-codex-context\.md' "$SHARED_LOOP"; then
  fail "shared loop: missing <CONTROL_DIR>/<FORMAT>-codex-context.md reference (control dir per #2434; per-format per #1993)"
  ERRS29=$((ERRS29 + 1))
fi

if [[ $ERRS29 -eq 0 ]]; then
  pass "make-outline-plan + shared loop: wrapper invoked, exit-4 rule, no duplication, context ref"
fi
case_end

# ---------------------------------------------------------------------------
# 30. (#2100) codex-review-loop.md + exit-codes.md: PLANNER_MODEL param and
#     REVIEWER_AGENT fallback routes through resolve-role-model --role reviewer
# ---------------------------------------------------------------------------
# Planned text (detail.md Step 5):
#   codex-review-loop.md: planner param table has PLANNER_MODEL; L49/L149 (exit 3
#   fallback) mentions "resolve-role-model --role reviewer".
#   exit-codes.md: row 1 mentions PLANNER_MODEL; row 3 mentions
#   "resolve-role-model --role reviewer".
# All four assertions FAIL until the implementation writes are done.
case_begin "codex-review-loop-planner-model" "skills/_shared/codex-review-loop.md"
ERRS30=0

if grep -qF 'PLANNER_MODEL' "$SHARED_LOOP"; then
  pass "30a: codex-review-loop.md has PLANNER_MODEL in the planner parameters table"
else
  fail "30a: codex-review-loop.md missing PLANNER_MODEL (detail.md Step 5 — not yet written)"
  ERRS30=$((ERRS30 + 1))
fi

if grep -qF 'resolve-role-model' "$SHARED_LOOP" && grep -qF -- '--role reviewer' "$SHARED_LOOP"; then
  pass "30b: codex-review-loop.md REVIEWER_AGENT fallback section mentions resolve-role-model --role reviewer"
else
  fail "30b: codex-review-loop.md missing resolve-role-model --role reviewer (detail.md Step 5 — not yet written)"
  ERRS30=$((ERRS30 + 1))
fi

if grep -qF 'PLANNER_MODEL' "$EXIT_CODES_DOC"; then
  pass "30c: exit-codes.md row 1 mentions PLANNER_MODEL"
else
  fail "30c: exit-codes.md missing PLANNER_MODEL (detail.md Step 5 — not yet written)"
  ERRS30=$((ERRS30 + 1))
fi

if grep -qF 'resolve-role-model' "$EXIT_CODES_DOC" && grep -qF -- '--role reviewer' "$EXIT_CODES_DOC"; then
  pass "30d: exit-codes.md row 3 mentions resolve-role-model --role reviewer"
else
  fail "30d: exit-codes.md missing resolve-role-model --role reviewer (detail.md Step 5 — not yet written)"
  ERRS30=$((ERRS30 + 1))
fi
case_end

