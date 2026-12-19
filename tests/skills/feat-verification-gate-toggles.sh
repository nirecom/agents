#!/usr/bin/env bash
# Tests: .env.example, docs/ops.md, bin/check-verification-gate.sh, bin/select-tests.sh
# Tags: run-tl3, run-tl4, verification-gate, user-verified, scope:common, dup-group-keep:size-hard-limit
# Guards orthogonality of RUN_TL3 (test selection) vs RUN_TL4 (verification-gate ask). TL3 gap: real claude -p path not exercised; structural/grep assertions only.

set -u

# Resolve repo root from this test's own location so it works in any worktree.
_TEST_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"

ENV_EXAMPLE="$SCRIPT_CHECKOUT_ROOT/.env.example"
OPS_MD="$SCRIPT_CHECKOUT_ROOT/docs/ops.md"
CLASSIFIER="$SCRIPT_CHECKOUT_ROOT/bin/check-verification-gate.sh"
SELECT_TESTS="$SCRIPT_CHECKOUT_ROOT/bin/select-tests.sh"
REVIEW_ENV_EXAMPLE="$SCRIPT_CHECKOUT_ROOT/bin/review-env-example"
RUN_WITH_TIMEOUT="$SCRIPT_CHECKOUT_ROOT/bin/run-with-timeout.sh"

PASS=0
FAIL=0

pass() { echo "PASS: $1"; PASS=$((PASS + 1)); }
fail() { echo "FAIL: $1"; FAIL=$((FAIL + 1)); }

# Helper: env_block_for <VAR> — the comment block belonging to <VAR>, mirroring
# bin/review-env-example's parser: walk back from `VAR=`, stop at a blank line or
# a category heading (`^#\s*---.*---\s*$`). A fixed-size lookback window would
# bleed into the neighbouring block and break the negative assertion in case 12.
env_block_for() {
    awk -v var="$1" '
        $0 ~ "^" var "=" { for (i = 1; i <= n; i++) print buf[i]; exit }
        /^[[:space:]]*$/ { n=0; next }
        /^#[[:space:]]*---.*---[[:space:]]*$/ { n=0; next }
        /^#/ { buf[++n] = $0; next }
        { n=0 }
    ' "$ENV_EXAMPLE"
}

# Helper: md_paragraph <file> <substring> — the single blank-line-delimited
# paragraph containing <substring>.
# Paragraph-scoped extraction is mandatory: whole-file greps false-negative pass,
# because RUN_TL3 legitimately survives elsewhere in the same file.
md_paragraph() {
    awk -v needle="$2" '
        /^[[:space:]]*$/ {
            if (hit) { for (i = 1; i <= n; i++) print buf[i]; hit=0; exit }
            n=0; next
        }
        { buf[++n] = $0; if (index($0, needle) > 0) hit=1 }
        END { if (hit) for (i = 1; i <= n; i++) print buf[i] }
    ' "$1"
}

# ============================================================================
# Group B — .env.example split
# ============================================================================

# Case 9 — .env.example defines RUN_TL4=off
echo "=== Case 9: .env.example RUN_TL4=off entry ==="
if [ ! -f "$ENV_EXAMPLE" ]; then
    fail "9. .env.example not found"
elif grep -qE '^RUN_TL4=off[[:space:]]*$' "$ENV_EXAMPLE"; then
    pass "9. 'RUN_TL4=off' entry present"
else
    fail "9. 'RUN_TL4=off' entry missing"
fi

# Case 10 — .env.example still defines RUN_TL3=off (deletion-accident detector)
echo "=== Case 10: .env.example RUN_TL3=off entry retained ==="
if [ ! -f "$ENV_EXAMPLE" ]; then
    fail "10. .env.example not found"
elif grep -qE '^RUN_TL3=off[[:space:]]*$' "$ENV_EXAMPLE"; then
    pass "10. 'RUN_TL3=off' entry retained"
else
    fail "10. 'RUN_TL3=off' entry missing (accidental deletion?)"
fi

# Case 11 — RUN_TL4 comment block mentions both 'verification-gate' and 'commit'
echo "=== Case 11: RUN_TL4 block mentions verification-gate + commit ==="
if [ ! -f "$ENV_EXAMPLE" ]; then
    fail "11. .env.example not found"
else
    block="$(env_block_for RUN_TL4)"
    if [ -z "$block" ]; then
        fail "11. RUN_TL4 comment block not found in .env.example"
    elif printf '%s\n' "$block" | grep -qi 'verification-gate' \
        && printf '%s\n' "$block" | grep -qi 'commit'; then
        pass "11. RUN_TL4 block mentions 'verification-gate' and 'commit'"
    else
        fail "11. RUN_TL4 block missing 'verification-gate' and/or 'commit'"
        printf '%s\n' "$block" | sed 's/^/  | /'
    fi
fi

# Case 12 — RUN_TL3 comment block mentions NEITHER 'verification-gate' NOR 'ask'
#           (proves the split completed — ask wording moved out of RUN_TL3)
echo "=== Case 12: RUN_TL3 block free of verification-gate / ask ==="
if [ ! -f "$ENV_EXAMPLE" ]; then
    fail "12. .env.example not found"
else
    block="$(env_block_for RUN_TL3)"
    if [ -z "$block" ]; then
        fail "12. RUN_TL3 comment block not found in .env.example"
    elif printf '%s\n' "$block" | grep -qi 'verification-gate'; then
        fail "12. RUN_TL3 block still mentions 'verification-gate'"
        printf '%s\n' "$block" | sed 's/^/  | /'
    elif printf '%s\n' "$block" | grep -qiE '\bask(s|ed|ing)?\b'; then
        fail "12. RUN_TL3 block still mentions 'ask'"
        printf '%s\n' "$block" | sed 's/^/  | /'
    else
        pass "12. RUN_TL3 block mentions neither 'verification-gate' nor 'ask'"
    fi
fi

# Case 13 — review-env-example --all: PERFORMED + zero HARD + exit 0 (stdout primary; exit code insufficient alone — see bin/review-env-example).
echo "=== Case 13: review-env-example --all PERFORMED + zero HARD ==="
if [ ! -f "$REVIEW_ENV_EXAMPLE" ]; then
    fail "13. review-env-example not found at $REVIEW_ENV_EXAMPLE"
else
    # cd to repo root: collect_all_targets uses `find .` and is CWD-dependent.
    rev_out="$(cd "$SCRIPT_CHECKOUT_ROOT" && bash "$RUN_WITH_TIMEOUT" 60 bash "$REVIEW_ENV_EXAMPLE" --all 2>&1)"
    rev_rc=$?
    hard_lines="$(printf '%s\n' "$rev_out" | grep -cE '^HARD: \./\.env\.example:')"
    if ! printf '%s\n' "$rev_out" | grep -qF '## Env-example Review: PERFORMED (all-scan mode)'; then
        fail "13. review-env-example did not report PERFORMED (all-scan mode)"
        printf '%s\n' "$rev_out" | head -20 | sed 's/^/  | /'
    elif [ "$hard_lines" -ne 0 ]; then
        fail "13. review-env-example reported $hard_lines HARD finding(s) for ./.env.example"
        printf '%s\n' "$rev_out" | grep -E '^HARD: \./\.env\.example:' | sed 's/^/  | /'
    elif [ "$rev_rc" -ne 0 ]; then
        fail "13. review-env-example exited $rev_rc (run did not complete cleanly)"
        printf '%s\n' "$rev_out" | tail -20 | sed 's/^/  | /'
    else
        pass "13. review-env-example PERFORMED, zero HARD findings, exit 0"
    fi
fi

# Case 20 — RUN_TL4 block discloses that automated TL4 tests do not exist yet:
#           RUN_TL4=on runs no tests, it only re-enables the manual confirmation.
#           Two co-occurring signals are required rather than one literal phrase,
#           so any natural rewording of the disclosure still passes.
echo "=== Case 20: RUN_TL4 block discloses no automated TL4 tests yet ==="
if [ ! -f "$ENV_EXAMPLE" ]; then
    fail "20. .env.example not found"
else
    block="$(env_block_for RUN_TL4)"
    tl4_tests_re='(tl4|automated)[^.]{0,40}tests?|tests?[^.]{0,40}(tl4|automated)'
    absent_re='not[[:space:]]+(yet[[:space:]]+)?(implemented|exist|written|available)'
    absent_re="$absent_re"'|do(es)?[[:space:]]+not[[:space:]]+exist|none[[:space:]]+exist'
    absent_re="$absent_re"'|no[[:space:]]+[a-z0-9 -]{0,24}tests?[[:space:]]+(exist|run)'
    absent_re="$absent_re"'|runs?[[:space:]]+no[[:space:]]+[a-z0-9 -]{0,24}tests?|nothing[[:space:]]+runs'
    if [ -z "$block" ]; then
        fail "20. RUN_TL4 comment block not found in .env.example"
    elif ! printf '%s\n' "$block" | grep -qiE "$tl4_tests_re"; then
        fail "20. RUN_TL4 block does not tie TL4/automated to tests"
        printf '%s\n' "$block" | sed 's/^/  | /'
    elif ! printf '%s\n' "$block" | grep -qiE "$absent_re"; then
        fail "20. RUN_TL4 block does not disclose that no automated TL4 tests exist yet"
        printf '%s\n' "$block" | sed 's/^/  | /'
    else
        pass "20. RUN_TL4 block discloses that no automated TL4 tests exist yet"
    fi
fi

# ============================================================================
# Group C — doc SSOT (paragraph-scoped; whole-file grep would false-negative pass)
# ============================================================================

# Case 16 — docs/ops.md: the ask paragraph references RUN_TL4 (and not RUN_TL3),
#           while the test-execution paragraph still references RUN_TL3
echo "=== Case 16: docs/ops.md ask paragraph on RUN_TL4, exec paragraph on RUN_TL3 ==="
if [ ! -f "$OPS_MD" ]; then
    fail "16. docs/ops.md not found"
else
    ask_para="$(md_paragraph "$OPS_MD" 'verification-gate ask')"
    exec_para="$(md_paragraph "$OPS_MD" 'exit 77')"
    if [ -z "$ask_para" ]; then
        fail "16. verification-gate ask paragraph not found in docs/ops.md"
    elif ! printf '%s\n' "$ask_para" | grep -qF 'RUN_TL4'; then
        fail "16. ask paragraph does not reference RUN_TL4"
        printf '%s\n' "$ask_para" | sed 's/^/  | /'
    elif printf '%s\n' "$ask_para" | grep -qF 'RUN_TL3'; then
        fail "16. ask paragraph still references RUN_TL3"
        printf '%s\n' "$ask_para" | sed 's/^/  | /'
    elif [ -z "$exec_para" ]; then
        fail "16. test-execution paragraph not found in docs/ops.md"
    elif printf '%s\n' "$exec_para" | grep -qF 'RUN_TL3'; then
        pass "16. ask paragraph on RUN_TL4; test-execution paragraph retains RUN_TL3"
    else
        fail "16. test-execution paragraph lost its RUN_TL3 reference"
        printf '%s\n' "$exec_para" | sed 's/^/  | /'
    fi
fi

# ============================================================================
# Group D — non-regression
# ============================================================================

# Case 17 — check-verification-gate.sh references none of RUN_TL3 / RUN_TL4 /
#           get-config-var / confirm-off (classifier purity)
echo "=== Case 17: classifier purity ==="
if [ ! -f "$CLASSIFIER" ]; then
    fail "17. check-verification-gate.sh not found"
elif grep -qE 'RUN_TL3|RUN_TL4|get-config-var|confirm-off' "$CLASSIFIER"; then
    fail "17. classifier references a toggle or config reader (impurity)"
    grep -nE 'RUN_TL3|RUN_TL4|get-config-var|confirm-off' "$CLASSIFIER" | sed 's/^/  | /'
else
    pass "17. classifier is pure (no RUN_TL3/RUN_TL4/get-config-var/confirm-off)"
fi

# Case 18 — bin/select-tests.sh references RUN_TL3 and NOT RUN_TL4
#           (out-of-scope file protection: the selection gate stays on RUN_TL3)
echo "=== Case 18: select-tests.sh gate stays on RUN_TL3 ==="
if [ ! -f "$SELECT_TESTS" ]; then
    fail "18. select-tests.sh not found"
elif ! grep -qF 'RUN_TL3' "$SELECT_TESTS"; then
    fail "18. select-tests.sh no longer references RUN_TL3"
elif grep -qF 'RUN_TL4' "$SELECT_TESTS"; then
    fail "18. select-tests.sh references RUN_TL4 (ask toggle leaked into selection gate)"
    grep -nF 'RUN_TL4' "$SELECT_TESTS" | sed 's/^/  | /'
else
    pass "18. select-tests.sh references RUN_TL3 only"
fi

# Case 19 — T17 regression: zero `get-config-var --is-off` matches under skills/
echo "=== Case 19: T17 zero-match in skills/ ==="
matches="$(grep -rlnE 'get-config-var[[:space:]]+--is-off' "$SCRIPT_CHECKOUT_ROOT/skills/" 2>/dev/null || true)"
if [ -z "$matches" ]; then
    pass "19. zero 'get-config-var --is-off' matches under skills/"
else
    fail "19. found 'get-config-var --is-off' under skills/ (T17 violation)"
    printf '%s\n' "$matches" | sed 's/^/  | /'
fi

# ============================================================================
# Summary
# ============================================================================
echo ""
echo "Results: PASS=$PASS FAIL=$FAIL"
[ "$FAIL" -eq 0 ] && exit 0 || exit 1
