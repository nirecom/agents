#!/usr/bin/env bash
# Tests: rules/github-issues.md
# Tags: issue-close, stage, workflow, finalize, issue-create, scope:common
# Pre-implementation tests for issue #444 — N-issues-per-session SSOT.
# Tests S1-S6 are pre-implementation assertions — FAIL until source changes land.
# L3 gap (what this test does NOT catch):
# - None: these are static SKILL.md/rules content assertions; no real claude -p session needed.
# Closest-to-action mitigation: N/A (content assertion; no risk category applies).
set -euo pipefail

# Timeout guard
if [ -z "${_TIMEOUT_WRAPPED:-}" ]; then
    export _TIMEOUT_WRAPPED=1
    if command -v timeout >/dev/null 2>&1; then
        exec timeout 120 bash "$0" "$@"
    else
        exec perl -e 'alarm 120; exec @ARGV' -- bash "$0" "$@"
    fi
fi

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
GITHUB_ISSUES_MD="$SCRIPT_CHECKOUT_ROOT/rules/github-issues.md"
AGENTS_CLAUDE_MD="$SCRIPT_CHECKOUT_ROOT/CLAUDE.md"
ERRORS=0

fail() { echo "FAIL: $1"; ERRORS=$((ERRORS + 1)); }
pass() { echo "PASS: $1"; }

# assert_contains FILE PATTERN DESCRIPTION  (extended regex)
assert_contains() {
    local file="$1" pattern="$2" desc="$3"
    if [ ! -f "$file" ]; then fail "$desc (file not found: $file)"; return 1; fi
    if grep -qE "$pattern" "$file"; then pass "$desc"; else fail "$desc (pattern not found: $pattern in $file)"; fi
}

# assert_absent FILE PATTERN DESCRIPTION  (extended regex)
assert_absent() {
    local file="$1" pattern="$2" desc="$3"
    if [ ! -f "$file" ]; then fail "$desc (file not found: $file)"; return 1; fi
    if grep -qE -- "$pattern" "$file"; then fail "$desc (unexpected pattern '$pattern' present)"; else pass "$desc"; fi
}

echo "=== Issue #444: Session model SSOT tests ==="
echo ""

# ---------------------------------------------------------------------------
# S2: no separate 'primary' term.
# ---------------------------------------------------------------------------
echo ""
echo "--- S2: retired primary term ---"
assert_absent "$GITHUB_ISSUES_MD" "- \*\*primary\*\*|^\*\*primary\*\*" \
    "S2a: rules/github-issues.md Terminology no longer defines 'primary' term separately"

# ---------------------------------------------------------------------------
# S3: relation formula.
# ---------------------------------------------------------------------------
echo ""
echo "--- S3: 1 session = N issues formula ---"
assert_contains "$GITHUB_ISSUES_MD" "1 session = N issues" \
    "S3: rules/github-issues.md contains '1 session = N issues' formula"

# ---------------------------------------------------------------------------
# S5: Old erroneous phrase removed from CLAUDE.md.
# ---------------------------------------------------------------------------
echo ""
echo "--- S5: CLAUDE.md erroneous phrase removed ---"
assert_absent "$AGENTS_CLAUDE_MD" "commits the docs/history\.md entry on the feature branch" \
    "S5: 'commits the docs/history.md entry on the feature branch' phrase removed from CLAUDE.md"

# ---------------------------------------------------------------------------
# S6: SSOT section must not contain operational verbs (Concern 3 regression).
# ---------------------------------------------------------------------------
echo ""
echo "--- S6: SSOT section operational-word absence ---"
if [ ! -f "$GITHUB_ISSUES_MD" ]; then
    fail "S6: SSOT operational-word absence (file not found: $GITHUB_ISSUES_MD)"
else
    # Extract section from '## Session model' to next '^## '.
    SECTION=$(awk '
        /^## Session model/ { in_sec = 1; print; next }
        in_sec && /^## / { exit }
        in_sec { print }
    ' "$GITHUB_ISSUES_MD")

    if [ -z "$SECTION" ]; then
        fail "S6: '## Session model' section not extractable from $GITHUB_ISSUES_MD"
    else
        check_term_absent() {
            local term="$1" label="$2"
            if printf '%s' "$SECTION" | grep -qF -- "$term"; then
                fail "$label (unexpected operational term '$term' inside SSOT section)"
            else
                pass "$label"
            fi
        }
        check_term_absent "gh issue edit"            "S6a: SSOT section excludes 'gh issue edit'"
        check_term_absent "wip-state.sh set"         "S6b: SSOT section excludes 'wip-state.sh set'"
        check_term_absent "--add-label"              "S6c: SSOT section excludes '--add-label'"
        check_term_absent "<!-- issue-close-pr-of"   "S6d: SSOT section excludes '<!-- issue-close-pr-of'"
        check_term_absent "commit-push"              "S6e: SSOT section excludes 'commit-push'"
        check_term_absent "issue-close-stage"        "S6f: SSOT section excludes 'issue-close-stage'"
        check_term_absent "issue-close-finalize"     "S6g: SSOT section excludes 'issue-close-finalize'"
    fi
fi

# ============================================================
echo ""
echo "=== Summary ==="
if [ "$ERRORS" -eq 0 ]; then
    echo "All tests passed."
else
    echo "$ERRORS test(s) failed."
fi
exit "$ERRORS"
