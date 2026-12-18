#!/bin/bash
# tests/skills/feature-1371-scan-scope.sh
# Tests: skills/review-tests/scripts/run-codex-review-loop.sh
# Tags: review-tests, scan-scope, changed-files, context-injection, scope:issue-specific
#
# #1371: run-codex-review-loop.sh must inject a --context with the PR diff file
# list so the reviewer only evaluates changed files. REVIEW_TESTS_FULL_SCAN=1
# suppresses injection. L3 gap: live codex verdict change, detached-HEAD
# merge-base — see review output for mitigation.

set -uo pipefail

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
LOOP_SH="$SCRIPT_CHECKOUT_ROOT/skills/review-tests/scripts/run-codex-review-loop.sh"

PASS=0
FAIL=0
pass() { echo "PASS: $1"; PASS=$((PASS + 1)); }
fail() { echo "FAIL: $1"; FAIL=$((FAIL + 1)); }

RWT="$SCRIPT_CHECKOUT_ROOT/bin/run-with-timeout.sh"

# ---------------------------------------------------------------------------
# Precondition gate
# ---------------------------------------------------------------------------
if [[ ! -f "$LOOP_SH" ]]; then
    echo "FAIL: precondition missing — skills/review-tests/scripts/run-codex-review-loop.sh"
    echo ""
    echo "Results: 0 passed, 1 failed"
    exit 1
fi

# ---------------------------------------------------------------------------
# Windows-compatible tmpdir
# ---------------------------------------------------------------------------
_NODE_TMPDIR=$(node -e "process.stdout.write(require('os').tmpdir())" 2>/dev/null || echo "")
if [[ "$_NODE_TMPDIR" =~ ^[A-Za-z]: ]]; then
    _DRIVE=$(echo "$_NODE_TMPDIR" | cut -c1 | tr 'A-Z' 'a-z')
    _REST=$(echo "$_NODE_TMPDIR" | cut -c3- | tr '\\' '/')
    _BASH_WIN_TMPDIR="/${_DRIVE}${_REST}"
    TMPDIR_BASE=$(mktemp -d "${_BASH_WIN_TMPDIR}/sc1371.XXXXXXXX")
else
    TMPDIR_BASE=$(mktemp -d)
fi
trap 'rm -rf "$TMPDIR_BASE"' EXIT
# codex-core.sh logs under $HOME/.claude; keep it in the fixture (#2662).
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/home-userprofile-pin.sh"
mkdir -p "$TMPDIR_BASE/home"
pin_home_and_userprofile "$TMPDIR_BASE/home"

# ---------------------------------------------------------------------------
# Build a git fixture repo with a feature branch containing changed files.
# main branch: README.md
# feature branch: adds src/app.js and hooks/foo.js
# ---------------------------------------------------------------------------
FIXTURE_REPO="$TMPDIR_BASE/fixture-repo"
mkdir -p "$FIXTURE_REPO/src" "$FIXTURE_REPO/hooks"
(
    cd "$FIXTURE_REPO"
    git init -q
    git config user.email test@example.com
    git config user.name Test
    git config commit.gpgsign false
    echo "initial" > README.md
    git -c core.hooksPath="" add README.md
    git -c core.hooksPath="" commit -q -m initial
    git -c core.hooksPath="" switch -q -c feature/scope-test
    echo "// app code" > src/app.js
    echo "// hook code" > hooks/foo.js
    git -c core.hooksPath="" add src/app.js hooks/foo.js
    git -c core.hooksPath="" commit -q -m "add scope files"
)

SID="test-sid-1371"
PLANS_DIR="$TMPDIR_BASE/plans"
mkdir -p "$PLANS_DIR"
echo "# Test review draft"  > "$PLANS_DIR/$SID-test-review.md"
echo "# Outline"            > "$PLANS_DIR/$SID-outline.md"

# ---------------------------------------------------------------------------
# Stub bin/run-codex-review-loop to record every --context arg passed.
# The loop script calls "$AGENTS_MAIN_ROOT/bin/run-codex-review-loop".
# We create a fake AGENTS_MAIN_ROOT that intercepts the call.
# ---------------------------------------------------------------------------
FAKE_AGENTS_ROOT="$TMPDIR_BASE/fake-agents-root"
mkdir -p "$FAKE_AGENTS_ROOT/bin" "$FAKE_AGENTS_ROOT/rules"
[[ -d "$SCRIPT_CHECKOUT_ROOT/rules" ]] && cp -r "$SCRIPT_CHECKOUT_ROOT/rules" "$FAKE_AGENTS_ROOT/" 2>/dev/null || true

CONTEXT_LOG="$TMPDIR_BASE/context-args.log"

cat > "$FAKE_AGENTS_ROOT/bin/run-codex-review-loop" <<STUBEOF
#!/bin/bash
# Stub: log every --context argument value, then exit 3 (SKIPPED).
while [[ \$# -gt 0 ]]; do
    if [[ "\$1" == "--context" && -n "\${2:-}" ]]; then
        printf '%s\n' "\$2" >> "${CONTEXT_LOG}"
    fi
    shift
done
echo "## Codex Review: SKIPPED -- stub"
exit 3
STUBEOF
chmod +x "$FAKE_AGENTS_ROOT/bin/run-codex-review-loop"

cat > "$FAKE_AGENTS_ROOT/bin/build-codex-context" <<'BSTUB'
#!/bin/bash
while [[ $# -gt 0 ]]; do
    if [[ "$1" == "--output" && -n "${2:-}" ]]; then
        echo "stub-context" > "$2"; break; fi
    shift; done; exit 0
BSTUB
chmod +x "$FAKE_AGENTS_ROOT/bin/build-codex-context"

# ---------------------------------------------------------------------------
# Helper: read the context log and find a file whose content matches expected
# git diff output (contains the committed changed files).
# ---------------------------------------------------------------------------
context_contains_changed_files() {
    local expected_file="$1"
    [[ -f "$CONTEXT_LOG" ]] || return 1
    while IFS= read -r ctx_path; do
        [[ -f "$ctx_path" ]] || continue
        if grep -qF "$expected_file" "$ctx_path" 2>/dev/null; then
            return 0
        fi
    done < "$CONTEXT_LOG"
    return 1
}

# ===========================================================================
# Case C1a — script passes a --context file containing changed-file names.
#   Run from feature branch; expect stub to receive a --context with a file
#   listing src/app.js and/or hooks/foo.js (the branch-committed changes).
# EXPECTED: FAIL before fix (current script does not inject changed-file context).
# ===========================================================================
rm -f "$CONTEXT_LOG"

( cd "$FIXTURE_REPO" && \
    AGENTS_MAIN_ROOT="$FAKE_AGENTS_ROOT" SESSION_ID="$SID" CLAUDE_CODE_SESSION_ID="$SID" \
    PLANS_DIR="$PLANS_DIR" \
    "$RWT" 120 bash "$LOOP_SH" >/dev/null 2>&1 || true )

if context_contains_changed_files "src/app.js"; then
    pass "C1a: run-codex-review-loop.sh injects --context with changed-file list (src/app.js present)"
elif context_contains_changed_files "hooks/foo.js"; then
    pass "C1a: run-codex-review-loop.sh injects --context with changed-file list (hooks/foo.js present)"
else
    fail "C1a: REGRESSION — no --context containing changed files was passed to run-codex-review-loop"
fi

# ===========================================================================
# Case C1b — REVIEW_TESTS_FULL_SCAN=1 opt-out: changed-file context NOT injected.
#   Even after the fix, REVIEW_TESTS_FULL_SCAN=1 must suppress the scope injection.
#   Before fix: no injection anyway, so this test PASSES regardless.
#   After fix: it verifies the opt-out is respected.
# ===========================================================================
rm -f "$CONTEXT_LOG"
CHANGED_FILE_LOG="$TMPDIR_BASE/changed-files.txt"

( cd "$FIXTURE_REPO" && \
    AGENTS_MAIN_ROOT="$FAKE_AGENTS_ROOT" SESSION_ID="$SID" CLAUDE_CODE_SESSION_ID="$SID" \
    PLANS_DIR="$PLANS_DIR" \
    REVIEW_TESTS_FULL_SCAN=1 \
    "$RWT" 120 bash "$LOOP_SH" >/dev/null 2>&1 || true )

# When full scan: changed-file context MUST NOT be injected as a separate scope file.
# (Normal context files like survey-code.md are allowed — we only check changed-file scope.)
# Heuristic: no context file contains src/app.js (the branch-specific file).
if ! context_contains_changed_files "src/app.js"; then
    pass "C1b: REVIEW_TESTS_FULL_SCAN=1 suppresses changed-file scope injection"
else
    fail "C1b: REGRESSION — changed-file context injected even with REVIEW_TESTS_FULL_SCAN=1"
fi

# ===========================================================================
# Case C2 — Multiple changed files → ALL should appear in the context file.
#   The fixture branch changed both src/app.js and hooks/foo.js.
#   After fix: the context file passed via --context must list both files.
# EXPECTED: FAIL before fix (no --context with changed-files is injected).
# ===========================================================================
rm -f "$CONTEXT_LOG"

( cd "$FIXTURE_REPO" && \
    AGENTS_MAIN_ROOT="$FAKE_AGENTS_ROOT" SESSION_ID="$SID" CLAUDE_CODE_SESSION_ID="$SID" \
    PLANS_DIR="$PLANS_DIR" \
    "$RWT" 120 bash "$LOOP_SH" >/dev/null 2>&1 || true )

both_present=0
if context_contains_changed_files "src/app.js" && context_contains_changed_files "hooks/foo.js"; then
    both_present=1
fi
if [[ "$both_present" -eq 1 ]]; then
    pass "C2: multiple changed files (src/app.js + hooks/foo.js) all appear in --context"
else
    fail "C2: not all changed files appeared in --context (src/app.js=$(context_contains_changed_files "src/app.js" && echo yes || echo no) hooks/foo.js=$(context_contains_changed_files "hooks/foo.js" && echo yes || echo no))"
fi

# ===========================================================================
# Case C3 — File NOT in the PR diff must NOT appear in the context.
#   The fixture branch never touched README.md (it was committed on main before
#   the feature branch diverged). The --context file must not list README.md.
# EXPECTED: FAIL before fix (no --context injected at all; after fix, scope is
#   correct and README.md is absent).
# ===========================================================================
rm -f "$CONTEXT_LOG"

( cd "$FIXTURE_REPO" && \
    AGENTS_MAIN_ROOT="$FAKE_AGENTS_ROOT" SESSION_ID="$SID" CLAUDE_CODE_SESSION_ID="$SID" \
    PLANS_DIR="$PLANS_DIR" \
    "$RWT" 120 bash "$LOOP_SH" >/dev/null 2>&1 || true )

# Before fix: CONTEXT_LOG is empty (no --context passed) → test passes vacuously → FALSE GREEN.
# After fix: --context is passed and must not contain README.md.
# Precondition: a context file must have been injected (CONTEXT_LOG must be non-empty with
# at least one resolvable file path). Without this guard the test passes vacuously whenever
# no --context is injected at all, masking the missing scope-injection behaviour.
c3_precondition_ok=0
if [[ -f "$CONTEXT_LOG" ]]; then
    while IFS= read -r ctx_path; do
        [[ -f "$ctx_path" ]] && c3_precondition_ok=1 && break
    done < "$CONTEXT_LOG"
fi
if [[ "$c3_precondition_ok" -eq 0 ]]; then
    fail "C3: precondition failed — no --context file was injected; cannot verify README.md exclusion (scope injection missing)"
else
    readme_leaked=0
    while IFS= read -r ctx_path; do
        [[ -f "$ctx_path" ]] || continue
        if grep -qF "README.md" "$ctx_path" 2>/dev/null; then
            readme_leaked=1
            break
        fi
    done < "$CONTEXT_LOG"
    if [[ "$readme_leaked" -eq 0 ]]; then
        pass "C3: file not in PR diff (README.md) does NOT appear in --context (exclusion verified)"
    else
        fail "C3: README.md (not in branch diff) leaked into the --context file (scope too broad)"
    fi
fi


# --- S: terminal-guard wording sweep (feature-2327) ---
# Plan: the terminal guard message + Round-2 LOW line ~87 comment

echo ""
echo "--- S: terminal guard wording sweep (feature-2327) ---"

# S1: Absent strings — old "staged-tests" / "tests unchanged" wording must be removed
for ABSENT_STR in \
    "tests/ are unchanged" \
    "Tests changed after" \
    "staged-tests fingerprint" \
    "re-stage tests/" \
    "tests unchanged" \
    "tests were re-edited" \
    "not evidence that tests changed" \
    "compute_staged_tests_fingerprint" \
    "computeStagedTestsToken"
do
  if grep -qF "$ABSENT_STR" "$LOOP_SH" 2>/dev/null; then
    fail "S1 old wording must be removed: '$ABSENT_STR'"
  else
    pass "S1 old wording absent: '$ABSENT_STR'"
  fi
done

# S2: Present strings — new "review scope" / "review-scope fingerprint" wording
for PRESENT_STR in \
    "review scope is unchanged" \
    "Review scope changed after" \
    "review-scope fingerprint" \
    "compute_review_scope_fingerprint" \
    "computeReviewScopeFingerprint"
do
  if grep -qF "$PRESENT_STR" "$LOOP_SH" 2>/dev/null; then
    pass "S2 new wording present: '$PRESENT_STR'"
  else
    fail "S2 new wording missing: '$PRESENT_STR'"
  fi
done

# S3: ok: false / fingerprint failure -> exit 4 HALT path present (static)
if grep -qF "compute_review_scope_fingerprint" "$LOOP_SH" 2>/dev/null; then
  if awk '/compute_review_scope_fingerprint/,/exit [0-9]/' "$LOOP_SH" 2>/dev/null | grep -qF "exit 4"; then
    pass "S3 ok: false -> exit 4 path found near compute_review_scope_fingerprint"
  else
    fail "S3 no exit 4 path near compute_review_scope_fingerprint (ok: false must HALT)"
  fi
else
  fail "S3 compute_review_scope_fingerprint not found — ok: false -> exit 4 cannot be verified"
fi

echo ""
echo "Results: $PASS passed, $FAIL failed"
[ "$FAIL" -eq 0 ]
