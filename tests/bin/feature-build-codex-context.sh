#!/bin/bash
# Tests: bin/build-codex-context
# Tags: intent, planning, outline, bin, codex, scope:issue-specific
# Tests for bin/build-codex-context
#
# Builds a unified Codex context file by concatenating intent.md and outline.md
# from a session plans directory. Handles absent/empty inputs, atomic writes,
# trailing-newline injection, and stale-output cleanup.
#
# RED: this suite fails clean while bin/build-codex-context is missing.

set -u

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
SUT="$SCRIPT_CHECKOUT_ROOT/bin/build-codex-context"
# The build records provenance under the state root (#2814); pin it so the real ~/.workflow-state is untouched.
BCC_ISO="$(mktemp -d)"
readonly BCC_ISO
mkdir -p "$BCC_ISO/workflow-state" "$BCC_ISO/plans"
export WORKFLOW_STATE_DIR="$BCC_ISO/workflow-state" WORKFLOW_PLANS_DIR="$BCC_ISO/plans"
unset CLAUDE_CODE_SESSION_ID

PASS=0
FAIL=0

pass() { echo "PASS: $1"; PASS=$((PASS + 1)); }
fail() { echo "FAIL: $1"; FAIL=$((FAIL + 1)); }

run_with_timeout() {
    local secs="$1"; shift
    if command -v timeout >/dev/null 2>&1; then
        timeout "$secs" "$@"
    else
        perl -e 'alarm shift; exec @ARGV' "$secs" "$@"
    fi
}

# --- Existence gate ---------------------------------------------------------
if [ ! -x "$SUT" ]; then
    echo "FAIL: bin/build-codex-context not found — write-tests RED (expected before implementation)"
    echo ""
    echo "Results: 0 passed, 1 failed"
    exit 1
fi

# Track all temp dirs created so we can sweep for leftover tempfiles in C9.
declare -a ALL_TMPS=()

mk_tmp() {
    local d
    d="$(mktemp -d)"
    ALL_TMPS+=("$d")
    # #866: build-codex-context writes context output flat under PLANS_DIR root.
    echo "$d"
}

cleanup() {
    rm -rf "$BCC_ISO"
    for d in "${ALL_TMPS[@]}"; do
        [ -d "$d" ] && rm -rf "$d"
    done
}
trap cleanup EXIT

SID="test"
INTENT_CONTENT=$'# Intent\nThis is intent.'
OUTLINE_CONTENT=$'# Outline\nThis is outline.'

run_sut() {
    local plans_dir="$1" sid="$2" output="$3"
    run_with_timeout 15 "$SUT" \
        --plans-dir "$plans_dir" \
        --session-id "$sid" \
        --output "$output"
}

# ============================================================================
# C1 — intent.md only (non-empty)
# ============================================================================
TMP="$(mk_tmp)"
OUT="$TMP/test-codex-context.md"
printf '%s\n' "$INTENT_CONTENT" > "$TMP/${SID}-intent.md"
run_sut "$TMP" "$SID" "$OUT" >/dev/null 2>&1
RC=$?
if [ "$RC" -eq 0 ] \
   && [ -f "$OUT" ] \
   && grep -qxF "## intent" "$OUT" \
   && grep -qF "This is intent." "$OUT" \
   && ! grep -qxF "## outline" "$OUT" \
   && ! grep -qE "^---$" "$OUT"; then
    pass "C1: intent.md only → Section 1, no Section 2, no separator"
else
    fail "C1: rc=$RC out_exists=$([ -f "$OUT" ] && echo yes || echo no)"
fi

# ============================================================================
# C2 — outline.md only (non-empty)
# ============================================================================
TMP="$(mk_tmp)"
OUT="$TMP/test-codex-context.md"
printf '%s\n' "$OUTLINE_CONTENT" > "$TMP/${SID}-outline.md"
run_sut "$TMP" "$SID" "$OUT" >/dev/null 2>&1
RC=$?
if [ "$RC" -eq 0 ] \
   && [ -f "$OUT" ] \
   && grep -qxF "## outline" "$OUT" \
   && grep -qF "This is outline." "$OUT" \
   && ! grep -qxF "## intent" "$OUT" \
   && ! grep -qE "^---$" "$OUT"; then
    pass "C2: outline.md only → Section 2, no Section 1, no separator"
else
    fail "C2: rc=$RC out_exists=$([ -f "$OUT" ] && echo yes || echo no)"
fi

# ============================================================================
# C3 — both present
# ============================================================================
TMP="$(mk_tmp)"
OUT="$TMP/test-codex-context.md"
printf '%s\n' "$INTENT_CONTENT" > "$TMP/${SID}-intent.md"
printf '%s\n' "$OUTLINE_CONTENT" > "$TMP/${SID}-outline.md"
run_sut "$TMP" "$SID" "$OUT" >/dev/null 2>&1
RC=$?
SEP_COUNT=$(grep -cE "^---$" "$OUT" 2>/dev/null || echo 0)
S1_LINE=$(grep -nxF "## intent" "$OUT" 2>/dev/null | head -1 | cut -d: -f1)
SEP_LINE=$(grep -nE "^---$" "$OUT" 2>/dev/null | head -1 | cut -d: -f1)
S2_LINE=$(grep -nxF "## outline" "$OUT" 2>/dev/null | head -1 | cut -d: -f1)
if [ "$RC" -eq 0 ] \
   && [ -f "$OUT" ] \
   && [ "$SEP_COUNT" -eq 1 ] \
   && grep -qF "This is intent." "$OUT" \
   && grep -qF "This is outline." "$OUT" \
   && [ -n "$S1_LINE" ] && [ -n "$SEP_LINE" ] && [ -n "$S2_LINE" ] \
   && [ "$S1_LINE" -lt "$SEP_LINE" ] && [ "$SEP_LINE" -lt "$S2_LINE" ]; then
    pass "C3: both present → Section 1, ---, Section 2 (correct order)"
else
    fail "C3: rc=$RC sep_count=$SEP_COUNT s1=$S1_LINE sep=$SEP_LINE s2=$S2_LINE"
fi

# ============================================================================
# C4 — neither present, no pre-existing output
# ============================================================================
TMP="$(mk_tmp)"
OUT="$TMP/test-codex-context.md"
run_sut "$TMP" "$SID" "$OUT" >/dev/null 2>&1
RC=$?
if [ "$RC" -eq 0 ] && [ ! -e "$OUT" ]; then
    pass "C4: no inputs → output not created, exit 0"
else
    fail "C4: rc=$RC out_exists=$([ -e "$OUT" ] && echo yes || echo no)"
fi

# ============================================================================
# C4b — stale-output deletion regression
# ============================================================================
TMP="$(mk_tmp)"
OUT="$TMP/test-codex-context.md"
printf '%s\n' "$INTENT_CONTENT" > "$TMP/${SID}-intent.md"
run_sut "$TMP" "$SID" "$OUT" >/dev/null 2>&1
RC1=$?
ROUND1_OK=$([ "$RC1" -eq 0 ] && [ -f "$OUT" ] && grep -qxF "## intent" "$OUT" && echo yes || echo no)
rm -f "$TMP/${SID}-intent.md"
run_sut "$TMP" "$SID" "$OUT" >/dev/null 2>&1
RC2=$?
if [ "$ROUND1_OK" = "yes" ] && [ "$RC2" -eq 0 ] && [ ! -e "$OUT" ]; then
    pass "C4b: stale output deleted when both inputs disappear"
else
    fail "C4b: round1=$ROUND1_OK rc2=$RC2 out_exists=$([ -e "$OUT" ] && echo yes || echo no)"
fi

# ============================================================================
# C5 — intent.md present but empty (zero bytes)
# ============================================================================
TMP="$(mk_tmp)"
OUT="$TMP/test-codex-context.md"
touch "$TMP/${SID}-intent.md"
run_sut "$TMP" "$SID" "$OUT" >/dev/null 2>&1
RC=$?
if [ "$RC" -eq 0 ] && [ ! -e "$OUT" ]; then
    pass "C5: zero-byte intent.md treated as absent"
else
    fail "C5: rc=$RC out_exists=$([ -e "$OUT" ] && echo yes || echo no)"
fi

# ============================================================================
# C5b — both empty + stale pre-existing output
# ============================================================================
TMP="$(mk_tmp)"
OUT="$TMP/test-codex-context.md"
touch "$TMP/${SID}-intent.md"
touch "$TMP/${SID}-outline.md"
echo "stale prior output" > "$OUT"
run_sut "$TMP" "$SID" "$OUT" >/dev/null 2>&1
RC=$?
if [ "$RC" -eq 0 ] && [ ! -e "$OUT" ]; then
    pass "C5b: both empty + stale output → output deleted"
else
    fail "C5b: rc=$RC out_exists=$([ -e "$OUT" ] && echo yes || echo no)"
fi

# ============================================================================
# C6 — Source comment contains resolved plans-dir path
# ============================================================================
TMP="$(mk_tmp)"
OUT="$TMP/test-codex-context.md"
printf '%s\n' "$INTENT_CONTENT" > "$TMP/${SID}-intent.md"
printf '%s\n' "$OUTLINE_CONTENT" > "$TMP/${SID}-outline.md"
run_sut "$TMP" "$SID" "$OUT" >/dev/null 2>&1
RC=$?
if [ "$RC" -eq 0 ] \
   && grep -qxF "<!-- codex-context-section: intent source=$TMP/${SID}-intent.md -->" "$OUT" \
   && grep -qxF "<!-- codex-context-section: outline source=$TMP/${SID}-outline.md -->" "$OUT"; then
    pass "C6: section markers (#2814) contain the role and the resolved plans-dir path"
else
    fail "C6: rc=$RC — Source comment missing or unresolved"
fi

# ============================================================================
# C7 — Argument validation
# ============================================================================
TMP="$(mk_tmp)"
OUT="$TMP/test-codex-context.md"

run_with_timeout 10 "$SUT" --session-id "$SID" --output "$OUT" >/dev/null 2>&1
RC_NO_PLANS=$?
run_with_timeout 10 "$SUT" --plans-dir "$TMP" --output "$OUT" >/dev/null 2>&1
RC_NO_SID=$?
run_with_timeout 10 "$SUT" --plans-dir "$TMP" --session-id "$SID" >/dev/null 2>&1
RC_NO_OUT=$?
run_with_timeout 10 "$SUT" --plans-dir "$TMP" --session-id "$SID" --output "$OUT" --bogus >/dev/null 2>&1
RC_BOGUS=$?

if [ "$RC_NO_PLANS" -eq 1 ] \
   && [ "$RC_NO_SID" -eq 1 ] \
   && [ "$RC_NO_OUT" -eq 1 ] \
   && [ "$RC_BOGUS" -eq 1 ]; then
    pass "C7: argument validation → exit 1 for missing/unknown flags"
else
    fail "C7: no_plans=$RC_NO_PLANS no_sid=$RC_NO_SID no_out=$RC_NO_OUT bogus=$RC_BOGUS"
fi

# ============================================================================
# C8 — Overwrite stale intent-only output when outline added later
# ============================================================================
TMP="$(mk_tmp)"
OUT="$TMP/test-codex-context.md"
printf '%s\n' "$INTENT_CONTENT" > "$TMP/${SID}-intent.md"
run_sut "$TMP" "$SID" "$OUT" >/dev/null 2>&1
RC1=$?
R1_OK=$([ "$RC1" -eq 0 ] && grep -qxF "## intent" "$OUT" && ! grep -qxF "## outline" "$OUT" && echo yes || echo no)
printf '%s\n' "$OUTLINE_CONTENT" > "$TMP/${SID}-outline.md"
run_sut "$TMP" "$SID" "$OUT" >/dev/null 2>&1
RC2=$?
if [ "$R1_OK" = "yes" ] && [ "$RC2" -eq 0 ] \
   && grep -qxF "## intent" "$OUT" \
   && grep -qxF "## outline" "$OUT"; then
    pass "C8: stale intent-only output replaced with both sections"
else
    fail "C8: round1=$R1_OK rc2=$RC2"
fi

# ============================================================================
# C10 — Path with spaces
# ============================================================================
SPACE_TMP="$(mktemp -d)"
ALL_TMPS+=("$SPACE_TMP")
SPACE_DIR="$SPACE_TMP/with space"
mkdir -p "$SPACE_DIR"
OUT="$SPACE_DIR/test-codex-context.md"
printf '%s\n' "$INTENT_CONTENT" > "$SPACE_DIR/${SID}-intent.md"
printf '%s\n' "$OUTLINE_CONTENT" > "$SPACE_DIR/${SID}-outline.md"
run_sut "$SPACE_DIR" "$SID" "$OUT" >/dev/null 2>&1
RC=$?
SEP_COUNT=$(grep -cE "^---$" "$OUT" 2>/dev/null || echo 0)
S1_LINE=$(grep -nxF "## intent" "$OUT" 2>/dev/null | head -1 | cut -d: -f1)
SEP_LINE=$(grep -nE "^---$" "$OUT" 2>/dev/null | head -1 | cut -d: -f1)
S2_LINE=$(grep -nxF "## outline" "$OUT" 2>/dev/null | head -1 | cut -d: -f1)
if [ "$RC" -eq 0 ] \
   && [ -f "$OUT" ] \
   && [ "$SEP_COUNT" -eq 1 ] \
   && [ -n "$S1_LINE" ] && [ -n "$SEP_LINE" ] && [ -n "$S2_LINE" ] \
   && [ "$S1_LINE" -lt "$SEP_LINE" ] && [ "$SEP_LINE" -lt "$S2_LINE" ]; then
    pass "C10: path with spaces handled correctly"
else
    fail "C10: rc=$RC sep_count=$SEP_COUNT s1=$S1_LINE sep=$SEP_LINE s2=$S2_LINE"
fi

# ============================================================================
# C11 — No trailing newline in inputs
# ============================================================================
TMP="$(mk_tmp)"
OUT="$TMP/test-codex-context.md"
printf '%s' "$INTENT_CONTENT" > "$TMP/${SID}-intent.md"
printf '%s' "$OUTLINE_CONTENT" > "$TMP/${SID}-outline.md"
# Sanity: confirm fixtures truly lack trailing newline.
INT_TAIL=$(tail -c1 "$TMP/${SID}-intent.md" | wc -l | tr -d ' ')
OUT_TAIL=$(tail -c1 "$TMP/${SID}-outline.md" | wc -l | tr -d ' ')
run_sut "$TMP" "$SID" "$OUT" >/dev/null 2>&1
RC=$?
SEP_COUNT=$(grep -cE "^---$" "$OUT" 2>/dev/null || echo 0)
S2_COUNT=$(grep -cE "^## outline$" "$OUT" 2>/dev/null)
S2_COUNT=${S2_COUNT:-0}
S1_LINE=$(grep -nxF "## intent" "$OUT" 2>/dev/null | head -1 | cut -d: -f1)
SEP_LINE=$(grep -nE "^---$" "$OUT" 2>/dev/null | head -1 | cut -d: -f1)
S2_LINE=$(grep -nxF "## outline" "$OUT" 2>/dev/null | head -1 | cut -d: -f1)
if [ "$INT_TAIL" = "0" ] && [ "$OUT_TAIL" = "0" ] \
   && [ "$RC" -eq 0 ] \
   && [ "$SEP_COUNT" -eq 1 ] \
   && [ "$S2_COUNT" -eq 1 ] \
   && [ "$S1_LINE" -lt "$SEP_LINE" ] && [ "$SEP_LINE" -lt "$S2_LINE" ]; then
    pass "C11: no-trailing-newline inputs → newline injected, --- on its own line"
else
    fail "C11: int_tail=$INT_TAIL out_tail=$OUT_TAIL rc=$RC sep=$SEP_COUNT s2=$S2_COUNT order=$S1_LINE,$SEP_LINE,$S2_LINE"
fi

# ============================================================================
# C12-C15 (#1993 S2) — --with-detail opt-in. The detail path comes from bin/approved-plan-paths,
# so the detail file lives in $WORKFLOW_PLANS_DIR and its step state is seeded per sid.
# ============================================================================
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

# ============================================================================
# C9 — No leftover tempfiles in any temp dir used above
# ============================================================================
LEFTOVERS=0
for d in "${ALL_TMPS[@]}"; do
    [ -d "$d" ] || continue
    n=$(find "$d" -name '.build-codex-context.*' 2>/dev/null | wc -l | tr -d ' ')
    LEFTOVERS=$((LEFTOVERS + n))
done
if [ "$LEFTOVERS" -eq 0 ]; then
    pass "C9: no leftover .build-codex-context.* tempfiles"
else
    fail "C9: $LEFTOVERS leftover tempfile(s)"
fi

echo ""
echo "Results: $PASS passed, $FAIL failed"
[ "$FAIL" -eq 0 ]
