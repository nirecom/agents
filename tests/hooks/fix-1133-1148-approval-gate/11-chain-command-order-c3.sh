# shellcheck shell=bash
# Tests: hooks/workflow-mark.js, hooks/workflow-mark/confirm-approval-handler.js, hooks/workflow-state/completion-approval.js
# Tags: workflow, approval-gate, workflow-mark, scope:common
# (Sourced fragment of tests/hooks/fix-1133-1148-approval-gate.sh — not run standalone.)
# G11 (C3): CONFIRM_OUTLINE/DETAIL are ask-protected (#3262, accept-sentinel-gate.md):
# a `&&` chain is rejected whole; each standalone echo records its own approval
# (the handler must not drop the second step's approval).
# fail-before-fix: pre-fix workflow-mark writes no plan_approvals entry for either step.

echo ""
echo "=== G11 (C3): chained CONFIRM_OUTLINE && CONFIRM_DETAIL is rejected; standalone calls record both ==="

SID="g11-$$"
write_state "$SID" "$(gen_state '{"workflow_init":"complete","clarify_intent":"complete","research":"complete"}')"
touch "$PLANS_DIR/${SID}-outline.md" "$PLANS_DIR/${SID}-detail.md"

run_mark 'echo "<<WORKFLOW_CONFIRM_OUTLINE: ok>>" && echo "<<WORKFLOW_CONFIRM_DETAIL: ok>>"' "$SID"

check "G11a. chained command records no outline approval (ask-protected, whole call rejected)" "no" "$(has_approval "$SID" outline)"
check "G11b. chained command records no detail approval (ask-protected, whole call rejected)" "no" "$(has_approval "$SID" detail)"
check_contains "G11c. the refusal names the standalone-echo form" "standalone Bash echo" "$MARK_OUT"

run_mark 'echo "<<WORKFLOW_CONFIRM_OUTLINE: ok>>"' "$SID"
run_mark 'echo "<<WORKFLOW_CONFIRM_DETAIL: ok>>"' "$SID"

check "G11d. standalone CONFIRM_OUTLINE records outline approval" "yes" "$(has_approval "$SID" outline)"
check "G11e. standalone CONFIRM_DETAIL records detail approval (not dropped after the first)" "yes" "$(has_approval "$SID" detail)"
