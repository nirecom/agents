#!/usr/bin/env bash
# tests/skills/feat-1912-verdict-criterion-drift/ssot-injection-parity.sh
# Tests: skills/_shared/issue-verdict-cascade.md, bin/github-issues/review-survey-verdict-codex.sh
# Tags: issue-create, verdict, cascade, ssot, prompt-assembly, parity, drift, scope:issue-specific, pwsh-not-required, TL2
# TL3 gap: the DEPLOYED $HOME/.claude copy vs the worktree copy is not compared.
# Section of tests/skills/feat-1912-verdict-criterion-drift.sh (subprocess; tests/lib/section-runner.sh).
# V: the prompt assembled by review-survey-verdict-codex.sh (mock codex) carries the cascade verbatim and contiguous.

set -u

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
node_path() { if command -v cygpath >/dev/null 2>&1; then cygpath -m "$1"; else printf '%s' "$1"; fi; }

CASCADE="$SCRIPT_CHECKOUT_ROOT/skills/_shared/issue-verdict-cascade.md"
CODEX_SH="$SCRIPT_CHECKOUT_ROOT/bin/github-issues/review-survey-verdict-codex.sh"
RWT="$SCRIPT_CHECKOUT_ROOT/bin/run-with-timeout.sh"

PASS=0; FAIL=0
pass() { echo "PASS: $1"; PASS=$((PASS + 1)); }
fail() { echo "FAIL: $1 — $2"; FAIL=$((FAIL + 1)); }

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

echo "=== V: the reviewer's prompt carries the cascade verbatim and contiguous ==="

# The prompt lives in a 0600 temp file deleted on exit, so the mock codex keeps a copy
# from stdin — the only way to observe it.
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

if [ -s "$PROMPT" ]; then
    pass "V1-prompt-captured"
else
    fail "V1-prompt-captured" "the mock codex received no prompt (review-survey-verdict-codex.sh present=$([ -f "$CODEX_SH" ] && echo yes || echo no)) — every case below reads it"
fi

# Locate the injected region by the cascade's first line, then compare the next N lines.
# Text equality catches truncation, re-wrap, paraphrase and staleness alike; contiguity
# matters because interleaved rules are no longer an ordered cascade.
INJECTED="$WORK/injected.txt"
: > "$INJECTED"
if [ -s "$PROMPT" ] && [ -f "$CASCADE" ]; then
    CFIRST="$(sed -n '1p' "$CASCADE")"
    CN=$(grep -c '' "$CASCADE")
    START=$(grep -nxF -- "$CFIRST" "$PROMPT" 2>/dev/null | head -n 1 | cut -d: -f1)
    if [ -n "${START:-}" ]; then
        sed -n "${START},$((START + CN - 1))p" "$PROMPT" > "$INJECTED"
    fi
fi

if [ -s "$INJECTED" ] && diff -q "$CASCADE" "$INJECTED" >/dev/null 2>&1; then
    pass "V2-injected-cascade-is-byte-identical-to-the-ssot"
else
    fail "V2-injected-cascade-is-byte-identical-to-the-ssot" "the reviewer's prompt does not contain the cascade verbatim and contiguous; first differing lines: $(diff "$CASCADE" "$INJECTED" 2>&1 | head -n 6 | tr '\n' ' ')"
fi

# Non-vacuity: V2 also passes if the prompt were nothing BUT the cascade.
PN=$(grep -c '' "$PROMPT" 2>/dev/null || printf 0)
IN=$(grep -c '' "$INJECTED" 2>/dev/null || printf 0)
if [ "$PN" -gt "$IN" ] && [ "$IN" -gt 0 ]; then
    pass "V3-cascade-is-embedded-in-a-larger-prompt"
else
    fail "V3-cascade-is-embedded-in-a-larger-prompt" "prompt lines=$PN injected lines=$IN — the cascade must be one part of the reviewer's prompt, not the whole of it"
fi

echo ""
echo "Results: $PASS passed, $FAIL failed"
[ "$FAIL" -eq 0 ] && exit 0 || exit 1
