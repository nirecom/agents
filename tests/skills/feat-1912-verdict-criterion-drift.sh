#!/usr/bin/env bash
# tests/skills/feat-1912-verdict-criterion-drift.sh
# Tests: bin/github-issues/lib/validate-review-verdict.js, bin/github-issues/review-survey-verdict-codex.sh
# Tags: issue-create, verdict, cascade, same-fix, ssot, drift, prompt-assembly, scope:issue-specific, pwsh-not-required, TL2
# TL3 gap (what this test does NOT catch):
# - Whether a real codex exec / survey subagent DECIDES by the embedded cascade (reach, not obedience; #1912 accepted it).
# - Whether the deployed $HOME/.claude copy matches this worktree copy.
# Closest-to-action mitigation: WORKFLOW_USER_VERIFIED preflight via
# bin/check-verification-gate.sh category: skill-orchestration.
# same_fix lives in the validator map and the reviewer prompt; this file pins the map and the assembled prompt.

set -u

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
node_path() { if command -v cygpath >/dev/null 2>&1; then cygpath -m "$1"; else printf '%s' "$1"; fi; }

VALIDATOR="$SCRIPT_CHECKOUT_ROOT/bin/github-issues/lib/validate-review-verdict.js"
CODEX_SH="$SCRIPT_CHECKOUT_ROOT/bin/github-issues/review-survey-verdict-codex.sh"
RWT="$SCRIPT_CHECKOUT_ROOT/bin/run-with-timeout.sh"
# shellcheck source=tests/lib/harness.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"

WORK="$(mktemp -d)"; readonly WORK
trap 'rm -rf "$WORK"' EXIT
# A codex usage-limit record in the real state dir would stop the mock from ever being launched.
# The sections below run as subprocesses and inherit this pin.
harness_isolate "$WORK/iso"

# Backticks/whitespace stripped so either spelling parses; rows whose second column is
# not a bare boolean (separators, prose tables) are skipped, not mis-parsed.
cat > "$WORK/table-rows.awk" <<'AWK'
/^[[:space:]]*\|/ && NF >= 3 {
  v = $2; b = $3;
  gsub(/[ \t`]/, "", v); gsub(/[ \t`]/, "", b);
  if (b == "true" || b == "false") print v "=" b;
}
AWK

# Restricted to the REVIEW grammar (m.VERDICTS) — the same list the reviewer is
# allowed to answer with, so the subset boundary is taken from the code, not retyped.
cat > "$WORK/map-rows.js" <<'JS'
"use strict";
const m = require(process.argv[2]);
const t = m.SAME_FIX_BY_VERDICT;
if (!t || typeof t !== "object") process.exit(0);
for (const v of m.VERDICTS.slice().sort()) {
  if (Object.prototype.hasOwnProperty.call(t, v)) console.log(v + "=" + JSON.stringify(t[v]));
}
JS

cat > "$WORK/map-has-bulk.js" <<'JS'
"use strict";
const t = require(process.argv[2]).SAME_FIX_BY_VERDICT;
process.exit(t && Object.prototype.hasOwnProperty.call(t, "bulk-sub-of") ? 0 : 1);
JS

cat > "$WORK/survey.json" <<'JSON'
{ "schema_version": 3,
  "proposal": { "title": "P", "background": "B", "changes": "C" },
  "verdict": "none", "target": null, "children": [], "related": [],
  "reason": "survey reason", "same_fix": false,
  "relations_mode": "batched", "relation_errors": [],
  "candidates": [
    { "number": 10, "title": "c10", "state": "open", "labels": [], "body": "b10",
      "relation_status": "resolved", "parent_number": null, "parent_is_meta": false, "has_sub_issues": false }
  ] }
JSON

# table_rows <file> → sorted `verdict=bool` lines for every 2-column markdown row.
table_rows() {
    [ -f "$1" ] || return 0
    awk -F'|' -f "$WORK/table-rows.awk" "$1" | LC_ALL=C sort
}

# `grep -c` prints 0 AND exits 1 on no match, so a `|| echo 0` fallback would append a
# SECOND zero and every later [ -eq ] would die on "0\n0".
count_lines() { local n; n=$(grep -c . "$1" 2>/dev/null) || true; printf '%s' "${n:-0}"; }

first_index() { grep -nF -- "$2" "$1" 2>/dev/null | head -n 1 | cut -d: -f1; }

echo "=== P: SAME_FIX_BY_VERDICT covers the review verdicts (#3145 adds fix-in-session) ==="

case_begin "P2-js-map-covers-six-review-verdicts" "bin/github-issues/lib/validate-review-verdict.js"
JS_ROWS="$WORK/js-rows.txt"
"$RWT" 15 node "$(node_path "$WORK/map-rows.js")" "$(node_path "$VALIDATOR")" 2>/dev/null | LC_ALL=C sort > "$JS_ROWS" || true
JROWS=$(count_lines "$JS_ROWS")
if [ "$JROWS" -eq 6 ] && grep -qx 'fix-in-session=true' "$JS_ROWS"; then
    pass "P2-js-map-covers-six-review-verdicts"
else
    fail "P2-js-map-covers-six-review-verdicts" "SAME_FIX_BY_VERDICT must define every verdict in VERDICTS, fix-in-session = true (parsed rows: $JROWS)"
fi
case_end

case_begin "P5-js-map-keeps-bulk-sub-of" "bin/github-issues/lib/validate-review-verdict.js"
if "$RWT" 15 node "$(node_path "$WORK/map-has-bulk.js")" "$(node_path "$VALIDATOR")" >/dev/null 2>&1; then
    pass "P5-js-map-keeps-bulk-sub-of"
else
    fail "P5-js-map-keeps-bulk-sub-of" "the artifact grammar admits bulk-sub-of, so the map must define it (got: absent)"
fi
case_end

echo ""
echo "=== S: the reviewer script does not duplicate the table ==="

# Injection, not restatement: the reviewer must read the same bytes the worker reads.
case_begin "S3-codex-injects-cascade-body" "bin/github-issues/review-survey-verdict-codex.sh"
if [ -f "$CODEX_SH" ] && grep -qE 'cat[[:space:]]+"\$CASCADE_SSOT"' "$CODEX_SH"; then
    pass "S3-codex-injects-cascade-body"
else
    fail "S3-codex-injects-cascade-body" "review-survey-verdict-codex.sh must cat the cascade SSOT into the prompt"
fi
case_end

# Non-duplication checked structurally: the table's ROW FORM must not exist in the reviewer script.
case_begin "S5-codex-does-not-copy-the-table" "bin/github-issues/review-survey-verdict-codex.sh"
n=$(table_rows "$CODEX_SH" | grep -c . || true)
if [ "${n:-0}" -eq 0 ]; then
    pass "S5-codex-does-not-copy-the-table"
else
    fail "S5-codex-does-not-copy-the-table" "found $n same_fix table rows outside the cascade SSOT: $(table_rows "$CODEX_SH" | tr '\n' ' ')"
fi
case_end

echo ""
echo "=== R: the assembled reviewer prompt carries same_fix and the cascade ==="

# Mock codex captures the prompt on stdin — the only way to see the assembled prompt,
# since the script builds it in a 600-mode temp file and deletes it on exit.
MOCKDIR="$WORK/bin"; mkdir -p "$MOCKDIR"
cat > "$MOCKDIR/codex" <<'MOCK'
#!/usr/bin/env bash
cat > "${CODEX_PROMPT_LOG:-/dev/null}"
printf '%s\n' 'FINAL_VERDICT_JSON:'
printf '%s\n' '{"verdict":"none","target":null,"children":[],"related":[],"reason":"no overlap","worth_filing":true,"same_fix":false}'
MOCK
chmod +x "$MOCKDIR/codex"

ART="$WORK/survey.json"
PROMPT="$WORK/prompt.txt"
: > "$PROMPT"
CODEX_PROMPT_LOG="$PROMPT" PATH="$MOCKDIR:$PATH" "$RWT" 60 bash "$CODEX_SH" --artifact "$ART" --out "$WORK/final.json" --no-log >/dev/null 2>&1 || true

case_begin "R1-prompt-captured" "bin/github-issues/review-survey-verdict-codex.sh"
if [ -s "$PROMPT" ]; then
    pass "R1-prompt-captured"
else
    fail "R1-prompt-captured" "the mock codex received no prompt (review-survey-verdict-codex.sh present=$([ -f "$CODEX_SH" ] && echo yes || echo no))"
fi
case_end

# The JSON shape line is the output contract; same_fix elsewhere in the prompt would not
# make it a required key of the answer.
case_begin "R2-same-fix-on-the-json-shape-line" "bin/github-issues/review-survey-verdict-codex.sh"
SHAPE_LINE=$(grep -F '"verdict":"<one of the above>"' "$PROMPT" 2>/dev/null | head -n 1)
if [ -n "$SHAPE_LINE" ] && printf '%s' "$SHAPE_LINE" | grep -qF 'same_fix'; then
    pass "R2-same-fix-on-the-json-shape-line"
else
    fail "R2-same-fix-on-the-json-shape-line" "the output-shape line must require same_fix (got: '${SHAPE_LINE:-<no shape line>}')"
fi
case_end

# Prompt-injection ordering (predates #1912): the rules must be established BEFORE any
# attacker-controlled issue body is read.
case_begin "R4-cascade-precedes-the-untrusted-block" "bin/github-issues/review-survey-verdict-codex.sh"
TI=$(first_index "$PROMPT" 'make-parent')
CI=$(first_index "$PROMPT" '[CANDIDATES START]')
if [ -n "$TI" ] && [ -n "$CI" ] && [ "$TI" -lt "$CI" ]; then
    pass "R4-cascade-precedes-the-untrusted-block"
else
    fail "R4-cascade-precedes-the-untrusted-block" "cascade line=${TI:-<absent>} candidates marker=${CI:-<absent>} (cascade must come first)"
fi
case_end

# --- sections ------------------------------------------------------------------------
# Split out to stay under the 500-line HARD limit (rules/coding/file-split.md):
#   icc1-semantics.sh        properties of the NEW IC-C1 criterion
#   ssot-injection-parity.sh both graders receive the SAME cascade bytes
# run-all.sh globs tests/*.sh only, so sections run via tests/lib/section-runner.sh.
SECTION_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/feat-1912-verdict-criterion-drift"
# shellcheck source=tests/lib/section-runner.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/section-runner.sh"

case_begin "section-icc1-semantics" "bin/github-issues/review-survey-verdict-codex.sh"
run_section "icc1-semantics.sh" 120
case_end

case_begin "section-ssot-injection-parity" "bin/github-issues/review-survey-verdict-codex.sh"
run_section "ssot-injection-parity.sh" 240
case_end

echo ""
echo "Results: $PASS passed, $FAIL failed"
[ "$FAIL" -eq 0 ] && exit 0 || exit 1
