# Tests: bin/review-plan-codex, bin/run-codex-review-loop, skills/_shared/codex-review-loop.md, skills/make-detail-plan/SKILL.md, skills/make-outline-plan/SKILL.md
# Tags: outline, planning, detail, codex, review, scope:common
# ===========================================================================
# Format-specific verdicts: detail-plan and outline-plan APPROVED/NEEDS_REVISION/MISSING_ALTERNATIVE
# ===========================================================================

# ---------------------------------------------------------------------------
# 15. PERFORMED with --format detail-plan, mock returns APPROVED
# ---------------------------------------------------------------------------
cat > "$MOCK_BIN/codex" << 'MOCK_EOF'
#!/usr/bin/env bash
echo "APPROVED"
echo "plan is good"
exit 0
MOCK_EOF
chmod +x "$MOCK_BIN/codex"

EXIT_CODE=0
OUTPUT=$(run_script "$MOCK_BIN:$PATH" --format detail-plan --no-log 2>&1) || EXIT_CODE=$?

if [[ $EXIT_CODE -ne 0 ]]; then
    fail "detail-plan APPROVED: expected exit 0, got $EXIT_CODE"
else
    pass "detail-plan APPROVED: exits 0"
fi

if echo "$OUTPUT" | grep -q "## Codex Review: PERFORMED"; then
    pass "detail-plan APPROVED: PERFORMED label present"
else
    fail "detail-plan APPROVED: PERFORMED label missing. Output: $OUTPUT"
fi

if echo "$OUTPUT" | grep -q "APPROVED"; then
    pass "detail-plan APPROVED: APPROVED verdict in output"
else
    fail "detail-plan APPROVED: APPROVED not in output. Output: $OUTPUT"
fi

# ---------------------------------------------------------------------------
# 16. PERFORMED with --format detail-plan, mock returns NEEDS_REVISION
# ---------------------------------------------------------------------------
cat > "$MOCK_BIN/codex" << 'MOCK_EOF'
#!/usr/bin/env bash
echo "NEEDS_REVISION"
echo "1. Missing test step for edge cases"
exit 0
MOCK_EOF
chmod +x "$MOCK_BIN/codex"

EXIT_CODE=0
OUTPUT=$(run_script "$MOCK_BIN:$PATH" --format detail-plan --no-log 2>&1) || EXIT_CODE=$?

if [[ $EXIT_CODE -ne 0 ]]; then
    fail "detail-plan NEEDS_REVISION: expected exit 0, got $EXIT_CODE"
else
    pass "detail-plan NEEDS_REVISION: exits 0"
fi

if echo "$OUTPUT" | grep -q "## Codex Review: PERFORMED"; then
    pass "detail-plan NEEDS_REVISION: PERFORMED label present"
else
    fail "detail-plan NEEDS_REVISION: PERFORMED label missing. Output: $OUTPUT"
fi

if echo "$OUTPUT" | grep -q "NEEDS_REVISION"; then
    pass "detail-plan NEEDS_REVISION: verdict in output"
else
    fail "detail-plan NEEDS_REVISION: verdict not in output. Output: $OUTPUT"
fi

# ---------------------------------------------------------------------------
# 17. PERFORMED with --format outline-plan, mock returns APPROVED
# ---------------------------------------------------------------------------
cat > "$MOCK_BIN/codex" << 'MOCK_EOF'
#!/usr/bin/env bash
echo "APPROVED directionally sound"
exit 0
MOCK_EOF
chmod +x "$MOCK_BIN/codex"

EXIT_CODE=0
OUTPUT=$(run_script "$MOCK_BIN:$PATH" --format outline-plan --no-log 2>&1) || EXIT_CODE=$?

if [[ $EXIT_CODE -ne 0 ]]; then
    fail "outline-plan APPROVED: expected exit 0, got $EXIT_CODE"
else
    pass "outline-plan APPROVED: exits 0"
fi

if echo "$OUTPUT" | grep -q "## Codex Review: PERFORMED"; then
    pass "outline-plan APPROVED: PERFORMED label present"
else
    fail "outline-plan APPROVED: PERFORMED label missing. Output: $OUTPUT"
fi

# ---------------------------------------------------------------------------
# 18. PERFORMED with --format outline-plan, mock returns MISSING_ALTERNATIVE
# ---------------------------------------------------------------------------
cat > "$MOCK_BIN/codex" << 'MOCK_EOF'
#!/usr/bin/env bash
echo "MISSING_ALTERNATIVE: consider event-driven design"
exit 0
MOCK_EOF
chmod +x "$MOCK_BIN/codex"

EXIT_CODE=0
OUTPUT=$(run_script "$MOCK_BIN:$PATH" --format outline-plan --no-log 2>&1) || EXIT_CODE=$?

if [[ $EXIT_CODE -ne 0 ]]; then
    fail "outline-plan MISSING_ALTERNATIVE: expected exit 0, got $EXIT_CODE"
else
    pass "outline-plan MISSING_ALTERNATIVE: exits 0"
fi

if echo "$OUTPUT" | grep -q "## Codex Review: PERFORMED"; then
    pass "outline-plan MISSING_ALTERNATIVE: PERFORMED label present"
else
    fail "outline-plan MISSING_ALTERNATIVE: PERFORMED label missing. Output: $OUTPUT"
fi

if echo "$OUTPUT" | grep -q "MISSING_ALTERNATIVE"; then
    pass "outline-plan MISSING_ALTERNATIVE: verdict in output"
else
    fail "outline-plan MISSING_ALTERNATIVE: verdict not in output. Output: $OUTPUT"
fi

# ---------------------------------------------------------------------------
# 19. PERFORMED with --format outline-plan, mock returns NEEDS_REVISION (#3077 S10:
#     outline's non-alternative non-approval passes through like detail's)
# ---------------------------------------------------------------------------
cat > "$MOCK_BIN/codex" << 'MOCK_EOF'
#!/usr/bin/env bash
echo "NEEDS_REVISION"
echo "1. [HIGH] the Adopted approach is crammed into one paragraph"
exit 0
MOCK_EOF
chmod +x "$MOCK_BIN/codex"

EXIT_CODE=0
OUTPUT=$(run_script "$MOCK_BIN:$PATH" --format outline-plan --no-log 2>&1) || EXIT_CODE=$?

if [[ $EXIT_CODE -ne 0 ]]; then
    fail "outline-plan NEEDS_REVISION: expected exit 0, got $EXIT_CODE"
else
    pass "outline-plan NEEDS_REVISION: exits 0"
fi

if echo "$OUTPUT" | grep -q "## Codex Review: PERFORMED"; then
    pass "outline-plan NEEDS_REVISION: PERFORMED label present"
else
    fail "outline-plan NEEDS_REVISION: PERFORMED label missing. Output: $OUTPUT"
fi

if echo "$OUTPUT" | grep -q "NEEDS_REVISION"; then
    pass "outline-plan NEEDS_REVISION: verdict in output"
else
    fail "outline-plan NEEDS_REVISION: verdict not in output. Output: $OUTPUT"
fi

# ---------------------------------------------------------------------------
# 20. skills/_shared/codex-review-loop.md: the outline NON_APPROVED_VERDICT cell names
#     both MISSING_ALTERNATIVE and NEEDS_REVISION; the detail cell stays NEEDS_REVISION only.
# ---------------------------------------------------------------------------
CRL_MD="$AGENTS_ROOT/skills/_shared/codex-review-loop.md"
CRL_ROW="$(grep -E '^\|[[:space:]]*NON_APPROVED_VERDICT[[:space:]]*\|' "$CRL_MD" 2>/dev/null | head -n 1 || true)"
CRL_OUTLINE="$(printf '%s' "$CRL_ROW" | cut -d'|' -f3)"
CRL_DETAIL="$(printf '%s' "$CRL_ROW" | cut -d'|' -f4)"
if [[ -n "$CRL_ROW" ]] && printf '%s' "$CRL_OUTLINE" | grep -qF MISSING_ALTERNATIVE && printf '%s' "$CRL_OUTLINE" | grep -qF NEEDS_REVISION; then
    pass "codex-review-loop.md: outline NON_APPROVED_VERDICT names MISSING_ALTERNATIVE and NEEDS_REVISION"
else
    fail "codex-review-loop.md: outline NON_APPROVED_VERDICT cell must name both verdicts (row: ${CRL_ROW:-absent})"
fi
if printf '%s' "$CRL_DETAIL" | grep -qF NEEDS_REVISION && ! printf '%s' "$CRL_DETAIL" | grep -qF MISSING_ALTERNATIVE; then
    pass "codex-review-loop.md: detail NON_APPROVED_VERDICT stays NEEDS_REVISION only"
else
    fail "codex-review-loop.md: detail NON_APPROVED_VERDICT cell changed (row: ${CRL_ROW:-absent})"
fi

