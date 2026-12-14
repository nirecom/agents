#!/usr/bin/env bash
# Tests: agents/survey-code.md, bin/workflow/lib/workflow-init/phases/write-context.js, skills/_shared/survey-artifact-valid.md, skills/clarify-intent/SKILL.md, skills/survey-code/SKILL.md, skills/survey-history/SKILL.md
# Tags: workflow, init, routing, clarify-intent, planning, scope:issue-specific
# Static document grep suite for "shift survey-code/survey-history left into
# workflow-init" (Issue #327) — no process spawning, no network. The files under
# test are the ones listed on the `# Tests:` line above.
set -uo pipefail

REPO_ROOT="$(git -C "$(dirname "$0")" rev-parse --show-toplevel)"
SC_SKILL="$REPO_ROOT/skills/survey-code/SKILL.md"
SH_SKILL="$REPO_ROOT/skills/survey-history/SKILL.md"
CI_SKILL="$REPO_ROOT/skills/clarify-intent/SKILL.md"
SC_AGENT="$REPO_ROOT/agents/survey-code.md"
WC_PHASE="$REPO_ROOT/bin/workflow/lib/workflow-init/phases/write-context.js"

ERRORS=0
PASS_COUNT=0

# ---------------------------------------------------------------------------
# Portable timeout wrapper (macOS does not have `timeout`)
# ---------------------------------------------------------------------------
run_with_timeout() {
    if command -v timeout >/dev/null 2>&1; then
        timeout 120 "$@"
    else
        perl -e 'alarm 120; exec @ARGV' -- "$@"
    fi
}

fail() {
    echo "FAIL: $1"
    ERRORS=$((ERRORS + 1))
}

pass() {
    echo "PASS: $1"
    PASS_COUNT=$((PASS_COUNT + 1))
}

# ---------------------------------------------------------------------------
# Assertion helpers
# ---------------------------------------------------------------------------
assert_file_exists() {
    local id="$1" desc="$2" file="$3"
    if [ -f "$file" ]; then
        pass "${id}. ${desc}"
    else
        fail "${id}. ${desc} — file missing: $file"
    fi
}

assert_file_contains() {
    local id="$1" desc="$2" file="$3" needle="$4"
    if [ ! -f "$file" ]; then
        fail "${id}. ${desc} — file missing: $file"
        return
    fi
    if run_with_timeout grep -qF -- "$needle" "$file"; then
        pass "${id}. ${desc}"
    else
        fail "${id}. ${desc} — not found: '${needle}'"
    fi
}

assert_file_not_contains() {
    local id="$1" desc="$2" file="$3" needle="$4"
    if [ ! -f "$file" ]; then
        fail "${id}. ${desc} — file missing: $file"
        return
    fi
    if run_with_timeout grep -qF -- "$needle" "$file"; then
        fail "${id}. ${desc} — unexpected presence of: '${needle}'"
    else
        pass "${id}. ${desc}"
    fi
}

assert_regex() {
    local id="$1" desc="$2" file="$3" pattern="$4"
    if [ ! -f "$file" ]; then
        fail "${id}. ${desc} — file missing: $file"
        return
    fi
    if run_with_timeout grep -qE -- "$pattern" "$file"; then
        pass "${id}. ${desc}"
    else
        fail "${id}. ${desc} — regex not found: '${pattern}'"
    fi
}

# ===========================================================================
# Group A — context.md schema and the shared subagent dispatch procedure
# ===========================================================================
echo "--- Group A: context.md schema and shared dispatch ---"
# A2/A3: the context.md section schema moved from SKILL.md prose into the
# driver phase write-context.js (workflow-init driver rewrite). The contract
# protected here is unchanged: context.md must emit these sections.
assert_file_contains "A2" "context.md schema emits ## Session metadata (write-context.js)" "$WC_PHASE" "## Session metadata"
assert_file_contains "A3" "context.md schema emits ## Keywords (write-context.js)"         "$WC_PHASE" "## Keywords"
# A5a: the Agent-dispatch text lives in the shared SSOT procedure
# skills/_shared/complexity-and-outline-skip.md, which hands the dispatch one hop further,
# into skills/_shared/jev-two-stage-judge.md (JJ-2, #2460). The contract protected here:
# the chain still ends in an Agent subagent dispatch.
SHARED_SKIP="$REPO_ROOT/skills/_shared/complexity-and-outline-skip.md"
SHARED_JUDGE="$REPO_ROOT/skills/_shared/jev-two-stage-judge.md"
if [ ! -f "$SHARED_SKIP" ]; then
    fail "A5a. shared skip procedure still ends in an Agent subagent dispatch — file missing: $SHARED_SKIP"
elif [ ! -f "$SHARED_JUDGE" ]; then
    fail "A5a. shared skip procedure still ends in an Agent subagent dispatch — file missing: $SHARED_JUDGE"
elif ! run_with_timeout grep -qF -- "skills/_shared/jev-two-stage-judge.md" "$SHARED_SKIP"; then
    fail "A5a. shared skip procedure still ends in an Agent subagent dispatch — shared procedure does not reference 'skills/_shared/jev-two-stage-judge.md'"
elif ! run_with_timeout grep -qF -- "subagent_type:" "$SHARED_JUDGE"; then
    fail "A5a. shared skip procedure still ends in an Agent subagent dispatch — two-stage judge does not carry a 'subagent_type:' dispatch"
else
    pass "A5a. shared skip procedure still ends in an Agent subagent dispatch"
fi

# ===========================================================================
# Group B — survey-code/SKILL.md input precedence
# ===========================================================================
echo "--- Group B: survey-code/SKILL.md ---"
assert_file_contains "B1" "SC accepts context.md as fallback input"         "$SC_SKILL" "context.md"
assert_file_contains "B2" "SC still treats intent.md as primary input"      "$SC_SKILL" "intent.md"
assert_regex          "B3" "SC flags intent.md as preferred"                "$SC_SKILL" "intent\\.md.*preferred|preferred.*intent\\.md"
# B4: any of three acceptable phrasings
if [ ! -f "$SC_SKILL" ]; then
    fail "B4. SC documents empty-claim fallback — file missing: $SC_SKILL"
elif run_with_timeout grep -qF -- "empty claim list" "$SC_SKILL" \
  || run_with_timeout grep -qF -- "empty claim" "$SC_SKILL" \
  || run_with_timeout grep -qF -- "proceed with an empty claim" "$SC_SKILL"; then
    pass "B4. SC documents empty-claim fallback"
else
    fail "B4. SC documents empty-claim fallback — none of {'empty claim list','empty claim','proceed with an empty claim'} found"
fi
assert_file_contains "B5" "SC subagent guard against make-outline-plan"     "$SC_SKILL" "Do NOT invoke make-outline-plan"

# ===========================================================================
# Group C — survey-history/SKILL.md keyword-only mode + input precedence
# ===========================================================================
echo "--- Group C: survey-history/SKILL.md ---"
assert_file_contains "C1" "SH accepts context.md as fallback input"         "$SH_SKILL" "context.md"
assert_regex          "C2" "SH defines keyword-only mode"                   "$SH_SKILL" "[Kk]eyword-only"
assert_file_contains "C3" "SH output includes DEGRADED MODE header"         "$SH_SKILL" "DEGRADED MODE"
assert_file_contains "C4" "SH keyword-only verdicts are indeterminate"      "$SH_SKILL" "indeterminate"
assert_file_contains "C5" "SH caps git log scope with --since="             "$SH_SKILL" "--since="
assert_file_contains "C6" "SH uses '1 year ago' as scope value"             "$SH_SKILL" "1 year ago"
assert_file_contains "C7" "SH mentions gh pr list"                          "$SH_SKILL" "gh pr list"
assert_file_contains "C8" "SH subagent guard against make-outline-plan"     "$SH_SKILL" "Do NOT invoke make-outline-plan"

# ===========================================================================
# Group D — clarify-intent/SKILL.md skip sentinel
# ===========================================================================
echo "--- Group D: clarify-intent/SKILL.md ---"
assert_file_contains "D2" "CI emits WORKFLOW_RESEARCH_NOT_NEEDED sentinel"  "$CI_SKILL" "WORKFLOW_RESEARCH_NOT_NEEDED"

# ===========================================================================
# Group E — agents/survey-code.md exists
# ===========================================================================
echo "--- Group E: agents/survey-code.md ---"
assert_file_exists   "E1" "SC agent file exists"                            "$SC_AGENT"

# ===========================================================================
# Group F — Bug B/C/D fixes (issue #497): SSOT shared validity contract
# ===========================================================================
echo "--- Group F: shared validity contract + one-line pointer references ---"

SHARED_VALID="$REPO_ROOT/skills/_shared/survey-artifact-valid.md"

# F1-F3: shared contract is the SSOT
assert_file_exists       "F1" "Shared validity contract exists"                       "$SHARED_VALID"
assert_file_contains     "F2" "Shared contract defines Verified Claims requirement"   "$SHARED_VALID" "## Verified Claims"
# F3: reference check is prose now (rules/prompt.md §1.6), not an artifact_valid() block.
if [ ! -f "$SHARED_VALID" ]; then
    fail "F3. Shared contract gives reference check — file missing: $SHARED_VALID"
elif ! run_with_timeout grep -qF -- "## Reference check" "$SHARED_VALID"; then
    fail "F3. Shared contract gives reference check — not found: '## Reference check'"
elif ! run_with_timeout grep -qF -- 'grep -qF "## Verified Claims"' "$SHARED_VALID"; then
    fail "F3. Shared contract gives reference check — not found: 'grep -qF \"## Verified Claims\"'"
else
    pass "F3. Shared contract gives reference check"
fi

# F4-F5: Bug B — survey-code SKILL.md Rules section
assert_file_not_contains "F4" "SC SKILL.md no longer contains absolute Read-only line" \
    "$SC_SKILL" "Read-only — do not modify any files"
assert_file_contains     "F5" "SC SKILL.md references shared validity contract" \
    "$SC_SKILL" "skills/_shared/survey-artifact-valid.md"

# ===========================================================================
# Summary
# ===========================================================================
TOTAL=$((PASS_COUNT + ERRORS))
echo ""
echo "==========================================================="
if [ "$ERRORS" -eq 0 ]; then
    echo "All ${TOTAL} tests passed"
else
    echo "${ERRORS} test(s) failed out of ${TOTAL}"
fi
echo "==========================================================="

exit "$ERRORS"
