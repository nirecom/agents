#!/bin/bash
# tests/bin/feature-build-codex-context/with-detail.sh — C12-C15 (#1993 S2), sourced by the entry.
# --with-detail opt-in. The detail path comes from bin/approved-plan-paths, so the detail file
# lives in $WORKFLOW_PLANS_DIR and its step state is seeded per sid.
[ "${TEST_FIXTURE_GROUP:-}" = "feature-build-codex-context" ] || { echo "run through the feature-build-codex-context entry" >&2; exit 1; }

NODE_ROOT="$SCRIPT_CHECKOUT_ROOT"
command -v cygpath >/dev/null 2>&1 && NODE_ROOT="$(cygpath -m "$SCRIPT_CHECKOUT_ROOT")"
seed_detail() {  # seed_detail <sid> complete|pending
    node - "$NODE_ROOT" "$1" "$2" <<'JS' >/dev/null
const [root, sid, status] = process.argv.slice(2);
const io = require(`${root}/hooks/workflow-state/state-io.js`);
const { appendEvents } = require(`${root}/hooks/workflow-state/state-io/events.js`);
io.writeState(sid, io.createInitialState(sid, { cwd: "." }));
if (status === "complete") appendEvents(sid, [
  { kind: "plan_approval", step: "detail", source: "session-inherit", reason: "fixture", artifact_sha256: null, artifact_session_id: null, artifact_hash_status: "not-applicable", provenance: "backfilled", origin: "session-inherit" },
  { kind: "step_status", step: "detail", status: "complete", provenance: "backfilled", origin: "session-inherit" },
], { origin: "session-inherit", provenance: "backfilled" });
JS
}
run_sut_detail() { run_with_timeout 15 "$SUT" --plans-dir "$1" --session-id "$2" --output "$3" --with-detail; }
DETAIL_BODY=$'# Detail\nThis is detail.'

TMP="$(mk_tmp)"; DSID="f1993-dboth"; seed_detail "$DSID" complete
printf '%s\n' "$INTENT_CONTENT" > "$TMP/${DSID}-intent.md"
printf '%s\n' "$OUTLINE_CONTENT" > "$TMP/${DSID}-outline.md"
printf '%s\n' "$DETAIL_BODY" > "$WORKFLOW_PLANS_DIR/${DSID}-detail.md"
OUT_ON="$TMP/on-codex-context.md"; OUT_OFF="$TMP/off-codex-context.md"
run_sut_detail "$TMP" "$DSID" "$OUT_ON" >/dev/null 2>&1; RC_ON=$?
run_sut "$TMP" "$DSID" "$OUT_OFF" >/dev/null 2>&1; RC_OFF=$?
L_OUT=$(grep -nxF "## outline" "$OUT_ON" 2>/dev/null | head -1 | cut -d: -f1)
L_DET=$(grep -nxF "## detail" "$OUT_ON" 2>/dev/null | head -1 | cut -d: -f1)
L_ISS=$(grep -nxF "## issues" "$OUT_ON" 2>/dev/null | head -1 | cut -d: -f1)
if [ "$RC_ON" -eq 0 ] && [ "$RC_OFF" -eq 0 ] \
   && grep -qF "This is detail." "$OUT_ON" \
   && grep -qE "^<!-- codex-context-section: detail source=.*${DSID}-detail\.md -->$" "$OUT_ON" \
   && [ -n "$L_OUT" ] && [ -n "$L_DET" ] && [ -n "$L_ISS" ] \
   && [ "$L_OUT" -lt "$L_DET" ] && [ "$L_DET" -lt "$L_ISS" ] \
   && grep -qxF "## outline" "$OUT_OFF" \
   && ! grep -qxF "## detail" "$OUT_OFF" && ! grep -qF "codex-context-section: detail" "$OUT_OFF"; then
    pass "C12: --with-detail adds the detail section between outline and issues; without it no detail"
else
    fail "C12: rc_on=$RC_ON rc_off=$RC_OFF order=$L_OUT,$L_DET,$L_ISS"
fi

TMP="$(mk_tmp)"; DSID="f1993-donly"; seed_detail "$DSID" complete
printf '%s\n' "$DETAIL_BODY" > "$WORKFLOW_PLANS_DIR/${DSID}-detail.md"
OUT_ON="$TMP/on-codex-context.md"; OUT_OFF="$TMP/off-codex-context.md"
run_sut_detail "$TMP" "$DSID" "$OUT_ON" >/dev/null 2>&1; RC_ON=$?
run_sut "$TMP" "$DSID" "$OUT_OFF" >/dev/null 2>&1; RC_OFF=$?
if [ "$RC_ON" -eq 0 ] && [ -f "$OUT_ON" ] && grep -qxF "## detail" "$OUT_ON" \
   && ! grep -qxF "## intent" "$OUT_ON" && [ "$RC_OFF" -eq 0 ] && [ ! -e "$OUT_OFF" ]; then
    pass "C13: detail alone keeps the output under --with-detail; without the flag nothing is written"
else
    fail "C13: rc_on=$RC_ON on_exists=$([ -f "$OUT_ON" ] && echo yes || echo no) rc_off=$RC_OFF off_exists=$([ -e "$OUT_OFF" ] && echo yes || echo no)"
fi

TMP="$(mk_tmp)"; DSID="f1993-dpending"; seed_detail "$DSID" pending
printf '%s\n' "$INTENT_CONTENT" > "$TMP/${DSID}-intent.md"
printf '%s\n' "$DETAIL_BODY" > "$WORKFLOW_PLANS_DIR/${DSID}-detail.md"
OUT="$TMP/test-codex-context.md"
run_sut_detail "$TMP" "$DSID" "$OUT" >/dev/null 2>&1; RC=$?
if [ "$RC" -eq 0 ] && grep -qxF "## intent" "$OUT" && ! grep -qxF "## detail" "$OUT"; then
    pass "C14: a detail step not yet complete adds no detail section even with the flag"
else
    fail "C14: rc=$RC"
fi

TMP="$(mk_tmp)"; DSID="f1993-dlost"; seed_detail "$DSID" complete
printf '%s\n' "$INTENT_CONTENT" > "$TMP/${DSID}-intent.md"
OUT="$TMP/test-codex-context.md"
echo "stale prior output" > "$OUT"
run_sut_detail "$TMP" "$DSID" "$OUT" >/dev/null 2>&1; RC=$?
run_sut_detail "$TMP" "$DSID" "$OUT" >/dev/null 2>&1; RC2=$?
if [ "$RC" -ne 0 ] && [ "$RC2" -ne 0 ] && [ ! -e "$OUT" ]; then
    pass "C15: a complete detail step without its file fails closed and removes the output (repeatable)"
else
    fail "C15: rc=$RC rc2=$RC2 out_exists=$([ -e "$OUT" ] && echo yes || echo no)"
fi
