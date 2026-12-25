# Tests: bin/review-plan-codex
# Tags: codex, review, prompt-assembly, delta-review, over-limit, issue-2929, scope:issue-specific
# #2929 Step 8: --delta-input replaces the full plan in the prompt, and an input past
# CODEX_REVIEW_MAX_PLAN_LINES ends as FAILED-OVER-LIMIT with no head truncation and no codex call.
# Sourced by tests/bin/feature-2154-accepted-tradeoffs-prompt.sh after layer-b-prompt.sh (run_rpc, assert_*).
if [ "${BASH_SOURCE[0]}" = "$0" ]; then echo "delta-input.sh: source only" >&2; exit 1; fi
echo "=== #2929: --delta-input and FAILED-OVER-LIMIT ==="

DI_SAVED_INPUT="$LB_INPUT"
LB_INPUT="$TMPROOT/di-full-plan.md"
{
  printf '# Detail plan\n\n'
  for i in $(seq 1 30); do printf -- '- FULLPLAN_ONLY_2929 step %s\n' "$i"; done
} > "$LB_INPUT"
DI_DELTA="$TMPROOT/di-delta.md"
printf 'draft: %s\n@@ -3,1 +3,1 @@\n-- old step\n+- DELTA_ONLY_2929 revised step\n' "$LB_INPUT" > "$DI_DELTA"

# di_header — the first line of the last run's output that is neither blank nor a scope line.
di_header() { awk 'NF && !/^## Codex Review Scope: /{print; exit}' "$LB_OUT_F" 2>/dev/null | tr -d '\r'; }

run_rpc detail-plan --delta-input "$DI_DELTA"
assert_in_prompt "DI-1: the --delta-input content reaches the prompt" "DELTA_ONLY_2929"
assert_not_in_prompt "DI-2: the full plan body is not sent when --delta-input is given" "FULLPLAN_ONLY_2929 step 17"
assert_in_prompt "DI-3: the settled-decisions block still reaches the delta prompt" "$TRADEOFF_MARKER"

export CODEX_REVIEW_MAX_PLAN_LINES=10
run_rpc detail-plan
if [[ "$(di_header)" == "## Codex Review: FAILED-OVER-LIMIT"* ]]; then
  pass "DI-4: a 32-line plan over a 10-line limit is FAILED-OVER-LIMIT"
else
  fail "DI-4: a 32-line plan over a 10-line limit is FAILED-OVER-LIMIT — got: $(di_header)"
fi
if grep -q 'truncating to' "$LB_OUT_F" 2>/dev/null; then fail "DI-5: the plan is not head-truncated"; else pass "DI-5: the plan is not head-truncated"; fi
if [[ -f "$PROMPT_CAPTURE" ]]; then fail "DI-6: codex is not called on an over-limit plan"; else pass "DI-6: codex is not called on an over-limit plan"; fi

# The limit judges what is sent: a small delta of an over-limit draft is still reviewed.
run_rpc detail-plan --delta-input "$DI_DELTA"
if [[ "$(di_header)" == "## Codex Review: PERFORMED" ]]; then
  pass "DI-7: a 4-line delta of an over-limit draft is reviewed"
else
  fail "DI-7: a 4-line delta of an over-limit draft is reviewed — got: $(di_header)"
fi
unset CODEX_REVIEW_MAX_PLAN_LINES
LB_INPUT="$DI_SAVED_INPUT"
echo ""
