#!/usr/bin/env bash
# tests/bin/cc-rules-injection-scope-conventions.sh
# Tests: rules/test/fixture-isolation.md, rules/test.md, rules/test/claude-e2e.md
# Tags: rules-injection, rules-scope, frontmatter, conventions, ssot, TL2, scope:common
#
# Detail plan S1 narrows rules/test/fixture-isolation.md from unconditional injection to the same test-file trigger set its sibling rules/test/claude-e2e.md already uses. Layer: TL2 (reads the real rule files in this worktree; no fixtures, no subprocess).
# TL3 gap: whether Claude Code's own path matcher actually resolves these globs against the files a session touches; only a live session's injection receipt shows that. Mitigated at WORKFLOW_USER_VERIFIED preflight via bin/check-verification-gate.sh category: hook-registration.

set -u

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
FIXTURE_RULE="$SCRIPT_CHECKOUT_ROOT/rules/test/fixture-isolation.md"
E2E_RULE="$SCRIPT_CHECKOUT_ROOT/rules/test/claude-e2e.md"
TEST_RULE="$SCRIPT_CHECKOUT_ROOT/rules/test.md"

PASS=0; FAIL=0
pass() { echo "PASS: $1"; PASS=$((PASS + 1)); }
fail() { echo "FAIL: $1"; FAIL=$((FAIL + 1)); }

node_path() { if command -v cygpath >/dev/null 2>&1; then cygpath -m "$1"; else echo "$1"; fi; }

MISSING=0
for f in "$FIXTURE_RULE" "$E2E_RULE" "$TEST_RULE"; do
    [ -f "$f" ] || { echo "FAIL: IMPLEMENTATION MISSING: $f"; MISSING=1; }
done
# Tier 1 also covers the not-yet-applied state: before /write-code lands S1 the file
# still has no frontmatter at all, and every assertion below would be noise.
if [ "$MISSING" -eq 0 ] && ! head -1 "$FIXTURE_RULE" | grep -q '^---$'; then
    echo "FAIL: IMPLEMENTATION MISSING: rules/test/fixture-isolation.md has no frontmatter block (detail plan S1 not applied)"
    MISSING=1
fi
if [ "$MISSING" -eq 1 ]; then
    echo ""
    echo "Results: 0 passed, 1 failed (target not yet implemented — detail plan S1)"
    exit 1
fi

# paths_of <file> -> one glob per line, in file order
paths_of() {
    node -e "
const fs = require('fs');
const t = fs.readFileSync(process.argv[1], 'utf8');
const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(t);
if (!m) { console.log('NO_FRONTMATTER'); process.exit(0); }
const lines = m[1].split(/\r?\n/);
const i = lines.findIndex((l) => /^paths:/.test(l));
if (i < 0) { console.log('NO_PATHS_KEY'); process.exit(0); }
const out = [];
for (let j = i + 1; j < lines.length; j++) {
  const mm = /^\s+-\s+\"?([^\"]*)\"?\s*\$/.exec(lines[j]);
  if (!mm) break;
  out.push(mm[1]);
}
console.log(out.join('\n'));
" "$(node_path "$1")" 2>&1
}

# Placement only: which file names are tests is the test language registry's fact
# (hooks/lib/test-language-registry.json), never restated as globs here.
WANT_GLOBS='tests/**'

GOT_GLOBS="$(paths_of "$FIXTURE_RULE")"

# --- C1: the glob set is EXACTLY the placement glob, nothing else.
# An exact comparison, not a containment check: an extra glob widens the trigger
# surface back out (a name glob would restate the registry). ---
if [ "$GOT_GLOBS" = "$WANT_GLOBS" ]; then
    pass "C1: fixture-isolation.md paths: is exactly the placement glob tests/**"
else
    fail "C1: paths: mismatch — want [$(printf '%s' "$WANT_GLOBS" | tr '\n' ' ')] got [$(printf '%s' "$GOT_GLOBS" | tr '\n' ' ')]"
fi

# --- C2: the two sibling test rules share one trigger set (CPR-ORTH). If a later
# change extends claude-e2e.md's globs, this fails until fixture-isolation.md follows. ---
E2E_GLOBS="$(paths_of "$E2E_RULE")"
if [ "$GOT_GLOBS" = "$E2E_GLOBS" ]; then
    pass "C2: fixture-isolation.md and claude-e2e.md declare an identical trigger set"
else
    fail "C2: sibling trigger sets diverged — claude-e2e.md=[$(printf '%s' "$E2E_GLOBS" | tr '\n' ' ')] fixture-isolation.md=[$(printf '%s' "$GOT_GLOBS" | tr '\n' ' ')]"
fi

# --- C3: the reserved on-demand token must NOT appear here. This rule is
# conditionally injected, not on-demand-only; the two mechanisms are distinct. ---
if grep -q '\.on-demand-only/never-match' "$FIXTURE_RULE"; then
    fail "C3: fixture-isolation.md carries the reserved on-demand token — it is a conditional rule, not an on-demand one"
else
    pass "C3: fixture-isolation.md does not claim the reserved on-demand token"
fi

echo ""
echo "Results: $PASS passed, $FAIL failed"
[ "$FAIL" -gt 0 ] && exit 1
exit 0
