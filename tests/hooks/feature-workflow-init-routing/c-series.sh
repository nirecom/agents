#!/bin/bash
# tests/hooks/feature-workflow-init-routing/c-series.sh
# Tests: skills/workflow-init/SKILL.md, skills/clarify-intent/SKILL.md, CLAUDE.md, .github/labels.yml
# Tags: workflow, init, routing, content-check, scope:common
#
# C-series: Content checks (C10-C12) for workflow-init / clarify-intent docs.

set -uo pipefail

# shellcheck source=_lib.sh
. "$(dirname "${BASH_SOURCE[0]}")/_lib.sh"

echo "=== C: Content checks ==="
echo ""

echo "--- C10: skills/workflow-init/SKILL.md ---"
assert_contains "$WORKFLOW_INIT_MD" "WORKFLOW_MARK_STEP_workflow_init_complete" \
    "C10d: SKILL.md Path A emits WORKFLOW_MARK_STEP_workflow_init_complete"
assert_contains "$WORKFLOW_INIT_MD" "WORKFLOW_CLARIFY_INTENT_NOT_NEEDED" \
    "C10e: SKILL.md Path A emits WORKFLOW_CLARIFY_INTENT_NOT_NEEDED"

echo ""
echo "--- C11: skills/clarify-intent/SKILL.md Completion section ---"
assert_contains "$CLARIFY_INTENT_MD" "WORKFLOW_CLARIFY_INTENT_COMPLETE" \
    "C11d: clarify-intent Completion emits WORKFLOW_CLARIFY_INTENT_COMPLETE (step completion is tracked via the workflow state store, not a separate in-prompt checklist copy)"

echo ""
echo "--- C12: CLAUDE.md and .github/labels.yml ---"
assert_contains "$AGENTS_CLAUDE_MD" "/workflow-init" \
    "C12a: CLAUDE.md Step 1 references /workflow-init"
assert_contains "$LABELS_YML" "intent:clarified" \
    "C12b: .github/labels.yml contains intent:clarified"

echo ""
echo "Results: $PASS passed, $FAIL failed"
[ "$FAIL" -eq 0 ]
