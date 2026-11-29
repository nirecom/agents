# ===========================================================================
# GROUP C: Static source checks (cases 13-20)
# Verify bin/run-codex-review-loop and bin/review-plan-codex contain
# new format tokens and correct defaults.
# All will fail pre-implementation.
# ===========================================================================
echo ""
echo "=== Group C: Static source checks ==="

# Case 13: bin/review-plan-codex source contains security-plan in FORMAT case block
{
  if grep -q 'security-plan' "$CODEX_SRC" 2>/dev/null; then
    pass "13: bin/review-plan-codex contains 'security-plan' in FORMAT case block"
  else
    fail "13: bin/review-plan-codex missing 'security-plan' (pre-implementation)"
  fi
}

# Case 14: bin/review-plan-codex source contains test-review in FORMAT case block
{
  if grep -q 'test-review' "$CODEX_SRC" 2>/dev/null; then
    pass "14: bin/review-plan-codex contains 'test-review' in FORMAT case block"
  else
    fail "14: bin/review-plan-codex missing 'test-review' (pre-implementation)"
  fi
}

# Cases 15-18 (#3143): the per-format CAP=1 / MAX_EXTENSIONS=0 pins are retired; every
# format defaults to a total of 2 rounds and no format sets its own cap or extensions.
{
  if grep -qE '^[[:space:]]*CAP=2[[:space:]]*$' "$CODEX_SRC" 2>/dev/null \
     && ! grep -qE 'CAP=1|MAX_EXTENSIONS' "$CODEX_SRC" 2>/dev/null; then
    pass "15: bin/review-plan-codex defaults CAP=2 for every format, with no per-format cap or extensions"
  else
    fail "15: bin/review-plan-codex must default CAP=2 for every format and carry no CAP=1 / MAX_EXTENSIONS"
  fi
}

# Case 19: bin/run-codex-review-loop allowlist contains security-plan
{
  if grep -q 'security-plan' "$LOOP_SRC" 2>/dev/null; then
    pass "19: bin/run-codex-review-loop contains 'security-plan' in FORMAT allowlist"
  else
    fail "19: bin/run-codex-review-loop missing 'security-plan' (pre-implementation)"
  fi
}

# Case 20: bin/run-codex-review-loop allowlist contains test-review
{
  if grep -q 'test-review' "$LOOP_SRC" 2>/dev/null; then
    pass "20: bin/run-codex-review-loop contains 'test-review' in FORMAT allowlist"
  else
    fail "20: bin/run-codex-review-loop missing 'test-review' (pre-implementation)"
  fi
}
