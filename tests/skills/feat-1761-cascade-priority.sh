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
SSOT="$SCRIPT_CHECKOUT_ROOT/skills/_shared/issue-verdict-cascade.md"
RS="$SCRIPT_CHECKOUT_ROOT/bin/github-issues/review-survey-verdict-codex.sh"
RWT="$SCRIPT_CHECKOUT_ROOT/bin/run-with-timeout.sh"

PASS=0; FAIL=0
pass() { echo "PASS: $1"; PASS=$((PASS + 1)); }
fail() { echo "FAIL: $1 — $2"; FAIL=$((FAIL + 1)); }

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

# first_index <file> <literal>  → 1-based line number of the first occurrence, or empty
first_index() { grep -nF -- "$2" "$1" 2>/dev/null | head -n 1 | cut -d: -f1; }

echo "=== S8: the ordering actually reaches the codex reviewer, in order ==="
# The SSOT is `cat`-ed into the assembled prompt (S13 step 2). If that step were
# dropped or reordered, the reviewer would decide with no cascade at all.
if [ ! -f "$RS" ] || [ ! -f "$SSOT" ]; then
    fail "S8-cascade-in-prompt"          "RED-EXPECTED: review-survey-verdict-codex.sh and/or the cascade SSOT not yet created"
    fail "S8-cascade-ordered-in-prompt"  "RED-EXPECTED: review-survey-verdict-codex.sh and/or the cascade SSOT not yet created"
    fail "S8-cascade-precedes-candidates" "RED-EXPECTED: review-survey-verdict-codex.sh and/or the cascade SSOT not yet created"
else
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

    PROMPT="$WORK/prompt.txt"
    CODEX_PROMPT_LOG="$PROMPT" PATH="$MOCKDIR:$PATH" \
      "$RWT" 40 bash "$RS" --artifact "$ART" --out "$WORK/final.json" --no-log >/dev/null 2>&1

    if [ ! -s "$PROMPT" ]; then
        fail "S8-cascade-in-prompt"           "the assembled prompt was never captured (codex not invoked?)"
        fail "S8-cascade-ordered-in-prompt"   "the assembled prompt was never captured"
        fail "S8-cascade-precedes-candidates" "the assembled prompt was never captured"
    else
        MISSING=""
        for id in IC-C1 IC-C2 IC-C3 IC-C4; do grep -qF "$id" "$PROMPT" || MISSING="$MISSING $id"; done
        if [ -z "$MISSING" ]; then pass "S8-cascade-in-prompt"; else fail "S8-cascade-in-prompt" "rule(s) absent from the assembled prompt:$MISSING"; fi

        P1=$(first_index "$PROMPT" IC-C1); P2=$(first_index "$PROMPT" IC-C2)
        P3=$(first_index "$PROMPT" IC-C3); P4=$(first_index "$PROMPT" IC-C4)
        if [ -n "$P1" ] && [ -n "$P2" ] && [ -n "$P3" ] && [ -n "$P4" ] \
           && [ "$P1" -lt "$P2" ] && [ "$P2" -lt "$P3" ] && [ "$P3" -lt "$P4" ]; then
            pass "S8-cascade-ordered-in-prompt"
        else
            fail "S8-cascade-ordered-in-prompt" "the cascade reached codex out of order (C1=$P1 C2=$P2 C3=$P3 C4=$P4)"
        fi

        PC=$(first_index "$PROMPT" '[CANDIDATES START]')
        if [ -n "$P4" ] && [ -n "$PC" ] && [ "$P4" -lt "$PC" ]; then
            pass "S8-cascade-precedes-candidates"
        else
            fail "S8-cascade-precedes-candidates" "the rules must be stated before the untrusted candidate block (rules end=$P4, candidates start=$PC)"
        fi
    fi
fi

echo ""
echo "=== S9: the multi-condition fixture carries every field each rule needs ==="
# Guards the fixtures themselves: if a candidate row omitted parent_is_meta, an
# IC-C2-vs-IC-C3 disagreement would be unresolvable and the ordering untestable.
FIXTURE="$WORK/multi.json"
if [ ! -f "$FIXTURE" ]; then
    fail "S9-fixture-fields-complete" "RED-EXPECTED: the multi-condition fixture is only built once the review script exists"
else
    OUT=$("$RWT" 15 node -e "
const d = JSON.parse(require('fs').readFileSync(process.argv[1],'utf8'));
const need = ['number','title','state','labels','body','relation_status','parent_number','parent_is_meta','has_sub_issues'];
const bad = d.candidates.filter(c => need.some(k => !(k in c))).map(c => c.number);
const orphans = d.candidates.filter(c => c.relation_status === 'resolved' && c.parent_number === null).length;
const metaParents = d.candidates.filter(c => c.parent_is_meta === true).length;
process.stdout.write(JSON.stringify({ bad, orphans, metaParents }));" "$(node_path "$FIXTURE")" 2>/dev/null)
    # Every rule's precondition must genuinely hold in the fixture, or the
    # ordering assertion above would be vacuous.
    if printf '%s' "$OUT" | grep -q '"bad":\[\]' \
       && printf '%s' "$OUT" | grep -q '"orphans":2' \
       && printf '%s' "$OUT" | grep -q '"metaParents":1'; then
        pass "S9-fixture-fields-complete"
    else
        fail "S9-fixture-fields-complete" "the multi-condition fixture does not satisfy all four preconditions: $OUT"
    fi
fi

echo ""
echo "Results: $PASS passed, $FAIL failed"
[ "$FAIL" -eq 0 ] && exit 0 || exit 1
