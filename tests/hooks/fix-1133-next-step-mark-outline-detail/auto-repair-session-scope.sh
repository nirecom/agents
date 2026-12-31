# Tests: bin/workflow/next-step, bin/workflow/lib/next-step/
# Tags: workflow, next-step, mark, auto-repair, scope:issue-specific
# === A10-A11: review-cycle marker is SESSION-scoped as well as stage-scoped ===
# A concurrent session's in-flight review must not block this session's auto-complete.
# Non-vacuity: the foreign paths differ from the own-sid ones ONLY in the sid, and A3
# (outline) and A7 (detail) prove the own-sid form BLOCKS. The foreign sid is not a
# prefix-extension of $SID, so a substring match could not hit it by accident either.

echo ""
echo "=== A10: outline=pending + outline.md + FOREIGN-session outline-plan marker → auto-complete still fires ==="

SID="a10-$$"
FOREIGN_SID="foreign-a10-$$"
write_state "$SID" "$(OUTLINE_PENDING_DETAIL_COMPLETE $SID)"
seed_approval "$SID" outline
# Same stage, same marker name — but keyed to another session's id.
seed_control "$FOREIGN_SID" outline-plan-round-number.txt

OUT=$(run_next_step --session "$SID")
ACTION=""
eval "$OUT" 2>/dev/null || true

check "A10. foreign-session marker → outline auto-completes" \
  "complete" "$(read_state_status "$SID" "outline")"
check "A10b. foreign-session marker → ACTION=invoke" \
  "invoke" "${ACTION:-}"

rm -f "$PLANS_DIR/${SID}-outline.md"

echo ""
echo "=== A11: detail=pending + detail.md + FOREIGN-session detail-plan marker → auto-complete still fires ==="

SID="a11-$$"
FOREIGN_SID="foreign-a11-$$"
write_state "$SID" "$(DETAIL_PENDING_BRANCHING_COMPLETE $SID)"
touch "$PLANS_DIR/${SID}-outline.md"
seed_approval "$SID" detail
seed_control "$FOREIGN_SID" detail-plan-round-number.txt

OUT=$(run_next_step --session "$SID")
ACTION=""
eval "$OUT" 2>/dev/null || true

check "A11. foreign-session marker → detail auto-completes" \
  "complete" "$(read_state_status "$SID" "detail")"
check "A11b. foreign-session marker → ACTION=invoke" \
  "invoke" "${ACTION:-}"

rm -f "$PLANS_DIR/${SID}-detail.md" "$PLANS_DIR/${SID}-outline.md"
