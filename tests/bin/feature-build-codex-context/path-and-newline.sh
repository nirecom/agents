#!/bin/bash
# tests/bin/feature-build-codex-context/path-and-newline.sh — C10 and C11, sourced by the entry.
[ "${TEST_FIXTURE_GROUP:-}" = "feature-build-codex-context" ] || { echo "run through the feature-build-codex-context entry" >&2; exit 1; }

# C10 — Path with spaces
SPACE_DIR="$(mk_tmp)/with space"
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

# C11 — No trailing newline in inputs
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
