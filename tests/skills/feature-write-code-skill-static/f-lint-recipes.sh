#!/bin/bash
# Tests: skills/write-code/SKILL.md
# Tags: skill, static, lint, eslint, run-eslint, named-agent, scope:issue-specific
# Fragment of tests/skills/feature-write-code-skill-static.sh, sourced after _lib.sh (not
# standalone): the JavaScript/TypeScript lint recipes go through bin/run-eslint (#2739).

# x. A bare `npx eslint` exits 2 without a repo config and is skipped by the absence policy,
# so the recipe rows must call the wrapper; TypeScript keeps its type check.
# #3275 moves the WCD-4 fixed directives into agents/code-writer.md, so the recipe table may
# live in either file — but in exactly one of them (CPR-SSOT): two copies drift apart.
echo "=== x. JS/TS lint recipes use bin/run-eslint ==="
CODE_WRITER_AGENT="$REPO_ROOT/agents/code-writer.md"
LINT_SRC=""
LINT_SRC_COUNT=0
for cand in "$WRITE_CODE_SKILL" "$CODE_WRITER_AGENT"; do
    if [ -f "$cand" ] && grep -qE '^\| *JavaScript *\|' "$cand"; then
        LINT_SRC="$cand"
        LINT_SRC_COUNT=$((LINT_SRC_COUNT + 1))
    fi
done
if [ "$LINT_SRC_COUNT" -eq 1 ]; then
    pass "x. the lint recipe table lives in exactly one file (${LINT_SRC#"$REPO_ROOT"/})"
else
    fail "x. the lint recipe table must live in exactly one of skills/write-code/SKILL.md and agents/code-writer.md (found in $LINT_SRC_COUNT)"
fi
if [ -n "$LINT_SRC" ]; then
    js_row=$(grep -E '^\| *JavaScript *\|' "$LINT_SRC" | head -1)
    ts_row=$(grep -E '^\| *TypeScript *\|' "$LINT_SRC" | head -1)
    [ -n "$js_row" ] && pass "x. JavaScript recipe row present" || fail "x. JavaScript recipe row missing"
    [ -n "$ts_row" ] && pass "x. TypeScript recipe row present" || fail "x. TypeScript recipe row missing"
    printf '%s\n' "$js_row" | grep -qF 'bin/run-eslint' \
        && pass "x. JavaScript row calls bin/run-eslint" \
        || fail "x. JavaScript row does not call bin/run-eslint: $js_row"
    printf '%s\n' "$ts_row" | grep -qF 'bin/run-eslint' \
        && pass "x. TypeScript row calls bin/run-eslint" \
        || fail "x. TypeScript row does not call bin/run-eslint: $ts_row"
    printf '%s\n' "$ts_row" | grep -qF 'npx tsc --noEmit' \
        && pass "x. TypeScript row keeps npx tsc --noEmit" \
        || fail "x. TypeScript row lost npx tsc --noEmit: $ts_row"
else
    fail "x. no JavaScript recipe row in skills/write-code/SKILL.md or agents/code-writer.md"
fi
for cand in "$WRITE_CODE_SKILL" "$CODE_WRITER_AGENT"; do
    [ -f "$cand" ] || continue
    if has_fixed 'npx eslint' "$cand"; then
        fail "x. ${cand#"$REPO_ROOT"/} still contains 'npx eslint'"
    else
        pass "x. ${cand#"$REPO_ROOT"/} does not contain 'npx eslint'"
    fi
done
