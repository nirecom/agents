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

# CASCADE and WORKER_MD are read by the sourced section fragments under feat-1912-verdict-criterion-drift/.
CASCADE="$SCRIPT_CHECKOUT_ROOT/skills/_shared/issue-verdict-cascade.md"
VALIDATOR="$SCRIPT_CHECKOUT_ROOT/bin/github-issues/lib/validate-review-verdict.js"
WORKER_MD="$SCRIPT_CHECKOUT_ROOT/agents/issue-create-survey-worker.md"
CODEX_SH="$SCRIPT_CHECKOUT_ROOT/bin/github-issues/review-survey-verdict-codex.sh"
RWT="$SCRIPT_CHECKOUT_ROOT/bin/run-with-timeout.sh"

PASS=0; FAIL=0
pass() { echo "PASS: $1"; PASS=$((PASS + 1)); }
fail() { echo "FAIL: $1 — $2"; FAIL=$((FAIL + 1)); }

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

# table_rows <file> → sorted `verdict=bool` lines for every 2-column markdown row.
# Backticks/whitespace stripped so either spelling parses; rows whose second column is
# not a bare boolean (separators, prose tables) are skipped, not mis-parsed.
table_rows() {
    [ -f "$1" ] || return 0
    awk -F'|' '
      /^[[:space:]]*\|/ && NF >= 3 {
        v = $2; b = $3;
        gsub(/[ \t`]/, "", v); gsub(/[ \t`]/, "", b);
        if (b == "true" || b == "false") print v "=" b;
      }' "$1" | LC_ALL=C sort
}

echo "=== P: SAME_FIX_BY_VERDICT covers the review verdicts (#3145 adds fix-in-session) ==="

JS_ROWS="$WORK/js-rows.txt"

: > "$JS_ROWS"
JS_HAS_BULK=no
if [ -f "$VALIDATOR" ]; then
    "$RWT" 15 node -e '
const m = require(process.argv[1]);
const t = m.SAME_FIX_BY_VERDICT;
if (!t || typeof t !== "object") process.exit(0);
// Restricted to the REVIEW grammar (m.VERDICTS) — the same list the reviewer is
// allowed to answer with, so the subset boundary is taken from the code, not retyped.
for (const v of m.VERDICTS.slice().sort()) {
  if (Object.prototype.hasOwnProperty.call(t, v)) console.log(v + "=" + JSON.stringify(t[v]));
}' "$(node_path "$VALIDATOR")" 2>/dev/null | LC_ALL=C sort > "$JS_ROWS" || true
    if "$RWT" 15 node -e '
const t = require(process.argv[1]).SAME_FIX_BY_VERDICT;
process.exit(t && Object.prototype.hasOwnProperty.call(t, "bulk-sub-of") ? 0 : 1);' \
        "$(node_path "$VALIDATOR")" >/dev/null 2>&1; then
        JS_HAS_BULK=yes
    fi
fi

# `grep -c` prints 0 AND exits 1 on no match, so a `|| echo 0` fallback would append a
# SECOND zero and every later [ -eq ] would die on "0\n0".
count_lines() { local n; n=$(grep -c . "$1" 2>/dev/null) || true; printf '%s' "${n:-0}"; }

JROWS=$(count_lines "$JS_ROWS")

if [ "$JROWS" -eq 6 ] && grep -qx 'fix-in-session=true' "$JS_ROWS"; then
    pass "P2-js-map-covers-six-review-verdicts"
else
    fail "P2-js-map-covers-six-review-verdicts" "SAME_FIX_BY_VERDICT must define every verdict in VERDICTS, fix-in-session = true (parsed rows: $JROWS)"
fi

if [ "$JS_HAS_BULK" = "yes" ]; then
    pass "P5-js-map-keeps-bulk-sub-of"
else
    fail "P5-js-map-keeps-bulk-sub-of" "the artifact grammar admits bulk-sub-of, so the map must define it (got: absent)"
fi

echo ""
echo "=== S: the reviewer script does not duplicate the table ==="

# Injection, not restatement: the reviewer must read the same bytes the worker reads.
if [ -f "$CODEX_SH" ] && grep -qE 'cat[[:space:]]+"\$CASCADE_SSOT"' "$CODEX_SH"; then
    pass "S3-codex-injects-cascade-body"
else
    fail "S3-codex-injects-cascade-body" "review-survey-verdict-codex.sh must cat the cascade SSOT into the prompt"
fi

# Non-duplication checked structurally: the table's ROW FORM must not exist in the reviewer script.
n=$(table_rows "$CODEX_SH" | grep -c . || true)
if [ "${n:-0}" -eq 0 ]; then
    pass "S5-codex-does-not-copy-the-table"
else
    fail "S5-codex-does-not-copy-the-table" "found $n same_fix table rows outside the cascade SSOT: $(table_rows "$CODEX_SH" | tr '\n' ' ')"
fi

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
"$RWT" 15 node -e '
const fs = require("fs");
fs.writeFileSync(process.argv[1], JSON.stringify({
  schema_version: 3,
  proposal: { title: "P", background: "B", changes: "C" },
  verdict: "none", target: null, children: [], related: [],
  reason: "survey reason", same_fix: false,
  relations_mode: "batched", relation_errors: [],
  candidates: [
    { number: 10, title: "c10", state: "open", labels: [], body: "b10",
      relation_status: "resolved", parent_number: null, parent_is_meta: false, has_sub_issues: false }
  ]
}, null, 2));' "$(node_path "$ART")"

PROMPT="$WORK/prompt.txt"
: > "$PROMPT"
if [ -f "$CODEX_SH" ]; then
    CODEX_PROMPT_LOG="$PROMPT" PATH="$MOCKDIR:$PATH" \
        "$RWT" 60 bash "$CODEX_SH" --artifact "$ART" --out "$WORK/final.json" --no-log \
        >/dev/null 2>&1 || true
fi

first_index() { grep -nF -- "$2" "$1" 2>/dev/null | head -n 1 | cut -d: -f1; }

if [ -s "$PROMPT" ]; then
    pass "R1-prompt-captured"
else
    fail "R1-prompt-captured" "the mock codex received no prompt (review-survey-verdict-codex.sh present=$([ -f "$CODEX_SH" ] && echo yes || echo no))"
fi

# The JSON shape line is the output contract; same_fix elsewhere in the prompt would not
# make it a required key of the answer.
SHAPE_LINE=$(grep -F '"verdict":"<one of the above>"' "$PROMPT" 2>/dev/null | head -n 1)
if [ -n "$SHAPE_LINE" ] && printf '%s' "$SHAPE_LINE" | grep -qF 'same_fix'; then
    pass "R2-same-fix-on-the-json-shape-line"
else
    fail "R2-same-fix-on-the-json-shape-line" "the output-shape line must require same_fix (got: '${SHAPE_LINE:-<no shape line>}')"
fi

# Prompt-injection ordering (predates #1912): the rules must be established BEFORE any
# attacker-controlled issue body is read.
TI=$(first_index "$PROMPT" 'make-parent')
CI=$(first_index "$PROMPT" '[CANDIDATES START]')
if [ -n "$TI" ] && [ -n "$CI" ] && [ "$TI" -lt "$CI" ]; then
    pass "R4-cascade-precedes-the-untrusted-block"
else
    fail "R4-cascade-precedes-the-untrusted-block" "cascade line=${TI:-<absent>} candidates marker=${CI:-<absent>} (cascade must come first)"
fi


# --- sections ------------------------------------------------------------------------
# Split out to stay under the 500-line HARD limit (rules/coding/file-split.md):
#   icc1-semantics.sh        properties of the NEW IC-C1 criterion
#   ssot-injection-parity.sh both graders receive the SAME cascade bytes
# run-all.sh globs tests/*.sh only, so sections run via tests/lib/section-runner.sh.
SECTION_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/feat-1912-verdict-criterion-drift"
# shellcheck source=./lib/section-runner.sh
. "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/../lib/section-runner.sh"

run_section "icc1-semantics.sh" 120
run_section "ssot-injection-parity.sh" 240

echo ""
echo "Results: $PASS passed, $FAIL failed"
[ "$FAIL" -eq 0 ] && exit 0 || exit 1
