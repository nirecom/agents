#!/bin/bash
# tests/bin/feature-build-codex-context/plan-refs.sh — C16-C19 (#3337), sourced by the entry after
# with-detail.sh (seed_detail, DETAIL_BODY). --plan-refs keeps the intent body and replaces the other
# plan bodies with the names read_plan_file takes. The issue body is covered with a gh stub in
# feature-2924-codex-context-issues.sh.
[ "${TEST_FIXTURE_GROUP:-}" = "feature-build-codex-context" ] || { echo "run through the feature-build-codex-context entry" >&2; exit 1; }

run_sut_refs() { run_with_timeout 15 "$SUT" --plans-dir "$1" --session-id "$2" --output "$3" --with-detail --plan-refs; }
has() { grep -qF -- "$2" "$1" 2>/dev/null; }
# plan_list <output> — the list beside the context, as "<name>=<file name>:<readable>" in name order.
plan_list() {
    node -e 'const fs = require("fs"), path = require("path");
let rows;
try { rows = JSON.parse(fs.readFileSync(process.argv[1], "utf8")); } catch (e) { console.log("(absent)"); process.exit(0); }
console.log(rows.map((r) => r.name + "=" + path.basename(r.path) + ":" + (fs.existsSync(r.path) ? "yes" : "no")).sort().join(" "));' "$1.plan-files.json"
}

TMP="$(mk_tmp)"; DSID="f3337-refs"; seed_detail "$DSID" complete
printf '%s\n' "$INTENT_CONTENT" > "$TMP/${DSID}-intent.md"
printf '%s\n' "$OUTLINE_CONTENT" > "$TMP/${DSID}-outline.md"
printf '%s\n' "$DETAIL_BODY" > "$WORKFLOW_PLANS_DIR/${DSID}-detail.md"
OUT="$TMP/refs-codex-context.md"
run_sut_refs "$TMP" "$DSID" "$OUT" >/dev/null 2>&1; RC=$?
if [ "$RC" -eq 0 ] && has "$OUT" "This is intent." && has "$OUT" "read_plan_file" \
   && has "$OUT" outline && has "$OUT" detail \
   && ! has "$OUT" "This is outline." && ! has "$OUT" "This is detail."; then
    pass "C16: --plan-refs keeps the intent body and names outline and detail instead of their bodies"
else
    fail "C16: rc=$RC out_exists=$([ -f "$OUT" ] && echo yes || echo no)"
fi

LIST="$(plan_list "$OUT")"
if [ "$LIST" = "detail=${DSID}-detail.md:yes outline=${DSID}-outline.md:yes" ]; then
    pass "C16b: the list beside the context holds the names it offers, each with a file that exists"
else
    fail "C16b: list=$LIST"
fi

run_sut_detail "$TMP" "$DSID" "$OUT" >/dev/null 2>&1; RC=$?
if [ "$LIST" != "(absent)" ] && [ "$RC" -eq 0 ] && has "$OUT" "This is outline." && [ ! -e "$OUT.plan-files.json" ]; then
    pass "C19: a build without --plan-refs removes the list of the build before it"
else
    fail "C19: rc=$RC before=$LIST after=$(plan_list "$OUT")"
fi

BEFORE="$TMP/plain-1.md"; AFTER="$TMP/plain-2.md"
run_sut_detail "$TMP" "$DSID" "$BEFORE" >/dev/null 2>&1; RC1=$?
run_sut_refs "$TMP" "$DSID" "$OUT" >/dev/null 2>&1; RC2=$?
run_sut_detail "$TMP" "$DSID" "$AFTER" >/dev/null 2>&1; RC3=$?
if [ "$RC1/$RC2/$RC3" = 0/0/0 ] && cmp -s "$BEFORE" "$AFTER" && has "$AFTER" "This is outline." \
   && has "$AFTER" "This is detail." && ! has "$AFTER" "read_plan_file"; then
    pass "C17: a build without --plan-refs still carries the bodies, also after a --plan-refs build"
else
    fail "C17: rc=$RC1/$RC2/$RC3"
fi

# The bytes every plan review got before --plan-refs existed, up to the issues part.
WANT="$TMP/plain-want.txt"; GOT="$TMP/plain-got.txt"
mark() { printf '<!-- codex-context-section: %s source=%s -->\n## %s\n' "$1" "$2" "$1"; }
DETAIL_SOURCE="$(sed -n 's/^<!-- codex-context-section: detail source=\(.*\) -->$/\1/p' "$AFTER")"
{
    mark intent "$TMP/${DSID}-intent.md"; printf '%s\n\n---\n\n' "$INTENT_CONTENT"
    mark outline "$TMP/${DSID}-outline.md"; printf '%s\n\n---\n\n' "$OUTLINE_CONTENT"
    mark detail "$DETAIL_SOURCE"; printf '%s\n\n' "$DETAIL_BODY"
} > "$WANT"
sed '/^<!-- codex-context-section: issues /,$d' "$AFTER" > "$GOT"
if [ -n "$DETAIL_SOURCE" ] && cmp -s "$WANT" "$GOT"; then
    pass "C17b: a build without --plan-refs has the same markers, separators and blank lines as before"
else
    fail "C17b: $(diff "$WANT" "$GOT" | head -5)"
fi

TMP="$(mk_tmp)"; DSID="f3337-pending"; seed_detail "$DSID" pending
printf '%s\n' "$INTENT_CONTENT" > "$TMP/${DSID}-intent.md"
printf '%s\n' "$DETAIL_BODY" > "$WORKFLOW_PLANS_DIR/${DSID}-detail.md"
OUT="$TMP/refs-codex-context.md"
run_sut_refs "$TMP" "$DSID" "$OUT" >/dev/null 2>&1; RC=$?
if [ "$RC" -eq 0 ] && has "$OUT" "This is intent." \
   && ! has "$OUT" "${DSID}-detail" && ! has "$OUT" "This is detail." && ! has "$OUT" "section: detail" \
   && ! has "$OUT.plan-files.json" detail; then
    pass "C18: --plan-refs offers no detail while the detail step is pending"
else
    fail "C18: rc=$RC out_exists=$([ -f "$OUT" ] && echo yes || echo no)"
fi
