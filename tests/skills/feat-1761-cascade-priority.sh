#!/usr/bin/env bash
# tests/skills/feat-1761-cascade-priority.sh
# Tests: skills/_shared/issue-verdict-cascade.md, bin/github-issues/review-survey-verdict-codex.sh
# Tags: issue-create, verdict, cascade, priority, ordering, ssot, scope:issue-specific, pwsh-not-required, TL2
# TL3 gap (what this test does NOT catch):
# - Whether an LLM actually obeys the ordering. Two non-deterministic deciders (the
#   survey worker and the codex reviewer) read this SSOT; no offline test can pin
#   their output. What IS testable — and what this file pins — is that the ordering
#   reaches the codex reviewer's assembled prompt, with fixtures that make every rule decidable.
# Closest-to-action mitigation: this gap is checked at WORKFLOW_USER_VERIFIED preflight
# via bin/check-verification-gate.sh category: skill-orchestration.

set -u

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
node_path() { if command -v cygpath >/dev/null 2>&1; then cygpath -m "$1"; else printf '%s' "$1"; fi; }
RS="$SCRIPT_CHECKOUT_ROOT/bin/github-issues/review-survey-verdict-codex.sh"
RWT="$SCRIPT_CHECKOUT_ROOT/bin/run-with-timeout.sh"
# shellcheck source=tests/lib/harness.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"

WORK="$(mktemp -d)"; readonly WORK
trap 'rm -rf "$WORK"' EXIT
# A codex usage-limit record in the real state dir would stop the mock from ever being launched.
harness_isolate "$WORK/iso"

# first_index <file> <literal>  → 1-based line number of the first occurrence, or empty
first_index() { grep -nF -- "$2" "$1" 2>/dev/null | head -n 1 | cut -d: -f1; }

MOCKDIR="$WORK/bin"; mkdir -p "$MOCKDIR"
cat > "$MOCKDIR/codex" <<'MOCK'
#!/usr/bin/env bash
cat > "${CODEX_PROMPT_LOG:-/dev/null}"
printf '%s\n' '{"verdict":"none","target":null,"children":[],"related":[],"reason":"no overlap"}'
MOCK
chmod +x "$MOCKDIR/codex"

# Multi-condition fixture: EVERY rule's precondition holds at once.
#  #10 shares the root cause with the proposal            → IC-C1 applies
#  #10 also has a meta parent (#99)                       → IC-C2 would apply
#  #11 and #12 are same-class orphans (parent_number null) → IC-C3 would apply
#  all three are plausible siblings                       → IC-C4 would apply
# Only IC-C1 may win. The fixture carries every discriminating field so the
# decision is derivable from the artifact alone.
ART="$WORK/multi.json"
cat > "$ART" <<'JSON'
{ "schema_version": 3,
  "proposal": { "title": "provenance token is consumed twice", "background": "BG", "changes": "CH" },
  "verdict": "reopen", "same_fix": true, "target": 10, "children": [], "related": [11, 12],
  "reason": "#10 is the same root cause",
  "relations_mode": "batched", "relation_errors": [],
  "candidates": [
    { "number": 10, "title": "provenance token consumed twice", "state": "closed", "labels": ["type:task"],
      "body": "same root cause as the proposal", "relation_status": "resolved",
      "parent_number": 99, "parent_is_meta": true, "has_sub_issues": false },
    { "number": 11, "title": "provenance marker cleanup", "state": "open", "labels": ["type:task"],
      "body": "orphan sibling", "relation_status": "resolved",
      "parent_number": null, "parent_is_meta": false, "has_sub_issues": false },
    { "number": 12, "title": "provenance marker rotation", "state": "open", "labels": ["type:task"],
      "body": "orphan sibling", "relation_status": "resolved",
      "parent_number": null, "parent_is_meta": false, "has_sub_issues": false }
  ] }
JSON

cat > "$WORK/fixture-facts.js" <<'JS'
"use strict";
const d = JSON.parse(require("fs").readFileSync(process.argv[2], "utf8"));
const need = ["number", "title", "state", "labels", "body", "relation_status", "parent_number", "parent_is_meta", "has_sub_issues"];
const bad = d.candidates.filter((c) => need.some((k) => !(k in c))).map((c) => c.number);
const orphans = d.candidates.filter((c) => c.relation_status === "resolved" && c.parent_number === null).length;
const metaParents = d.candidates.filter((c) => c.parent_is_meta === true).length;
process.stdout.write(JSON.stringify({ bad, orphans, metaParents }));
JS

# The SSOT is `cat`-ed into the assembled prompt (S13 step 2). If that step were
# dropped or reordered, the reviewer would decide with no cascade at all.
PROMPT="$WORK/prompt.txt"
: > "$PROMPT"
CODEX_PROMPT_LOG="$PROMPT" PATH="$MOCKDIR:$PATH" "$RWT" 40 bash "$RS" --artifact "$ART" --out "$WORK/final.json" --no-log >/dev/null 2>&1

echo "=== S8: the ordering actually reaches the codex reviewer, in order ==="
P1=$(first_index "$PROMPT" IC-C1); P2=$(first_index "$PROMPT" IC-C2)
P3=$(first_index "$PROMPT" IC-C3); P4=$(first_index "$PROMPT" IC-C4)

case_begin "S8-cascade-in-prompt" "bin/github-issues/review-survey-verdict-codex.sh"
MISSING=""
for id in IC-C1 IC-C2 IC-C3 IC-C4; do grep -qF "$id" "$PROMPT" || MISSING="$MISSING $id"; done
if [ ! -s "$PROMPT" ]; then
    fail "S8-cascade-in-prompt" "the assembled prompt was never captured (codex not invoked?)"
elif [ -z "$MISSING" ]; then
    pass "S8-cascade-in-prompt"
else
    fail "S8-cascade-in-prompt" "rule(s) absent from the assembled prompt:$MISSING"
fi
case_end

case_begin "S8-cascade-ordered-in-prompt" "skills/_shared/issue-verdict-cascade.md"
if [ -n "$P1" ] && [ -n "$P2" ] && [ -n "$P3" ] && [ -n "$P4" ] \
   && [ "$P1" -lt "$P2" ] && [ "$P2" -lt "$P3" ] && [ "$P3" -lt "$P4" ]; then
    pass "S8-cascade-ordered-in-prompt"
else
    fail "S8-cascade-ordered-in-prompt" "the cascade reached codex out of order (C1=$P1 C2=$P2 C3=$P3 C4=$P4)"
fi
case_end

case_begin "S8-cascade-precedes-candidates" "bin/github-issues/review-survey-verdict-codex.sh"
PC=$(first_index "$PROMPT" '[CANDIDATES START]')
if [ -n "$P4" ] && [ -n "$PC" ] && [ "$P4" -lt "$PC" ]; then
    pass "S8-cascade-precedes-candidates"
else
    fail "S8-cascade-precedes-candidates" "the rules must be stated before the untrusted candidate block (rules end=$P4, candidates start=$PC)"
fi
case_end

echo ""
echo "=== S9: the multi-condition fixture carries every field each rule needs ==="
# Guards the fixtures themselves: if a candidate row omitted parent_is_meta, an
# IC-C2-vs-IC-C3 disagreement would be unresolvable and the ordering untestable.
case_begin "S9-fixture-fields-complete" "skills/_shared/issue-verdict-cascade.md"
OUT=$("$RWT" 15 node "$(node_path "$WORK/fixture-facts.js")" "$(node_path "$ART")" 2>/dev/null)
# Every rule's precondition must genuinely hold in the fixture, or the
# ordering assertion above would be vacuous.
if [ "$OUT" = '{"bad":[],"orphans":2,"metaParents":1}' ]; then
    pass "S9-fixture-fields-complete"
else
    fail "S9-fixture-fields-complete" "the multi-condition fixture does not satisfy all four preconditions: $OUT"
fi
case_end

echo ""
echo "Results: $PASS passed, $FAIL failed"
[ "$FAIL" -eq 0 ] && exit 0 || exit 1
