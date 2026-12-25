#!/usr/bin/env bash
# Tests: bin/review-plan-codex, bin/run-codex-review-loop
# Tags: codex, review, regression, scope:issue-specific, issue-2929, over-limit
# Regression test for #1734 (stdout must carry only the status header past MAX_PLAN_LINES,
# DEFAULT_MAX_PLAN_LINES=20000). #2929: an over-limit plan is no longer head-truncated; it
# ends as FAILED-OVER-LIMIT with no codex call, and the loop exits 12 (OVER_LIMIT).
# TL3 gap: mock `codex` binary + stub build-codex-context; a live
# end-to-end run against the real codex CLI remains the only closer.
set -euo pipefail

AGENTS_ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
REVIEWER="$AGENTS_ROOT/bin/review-plan-codex"
TIMEOUT_SH="$AGENTS_ROOT/bin/run-with-timeout.sh"
ERRORS=0

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# shellcheck source=../lib/harness.sh
. "$AGENTS_ROOT/tests/lib/harness.sh"
# shellcheck source=../lib/codex-reviewer-fixture.sh
. "$AGENTS_ROOT/tests/lib/codex-reviewer-fixture.sh"
cxf_own_codex

fail() { echo "FAIL: $1"; ERRORS=$((ERRORS + 1)); }
pass() { echo "PASS: $1"; }

TMPDIR_BASE=$(mktemp -d)
trap 'rm -rf "$TMPDIR_BASE"' EXIT
# #2434: the loop's control files live under $WORKFLOW_STATE_DIR/<sid>.control/;
# pin both state roots before the first exec so an inherited value cannot point at the real store.
export WORKFLOW_STATE_DIR="$TMPDIR_BASE/workflow-state"
export WORKFLOW_PLANS_DIR="$TMPDIR_BASE/plans-dir"
mkdir -p "$WORKFLOW_STATE_DIR"
unset CLAUDE_CODE_SESSION_ID

# ---------------------------------------------------------------------------
# Setup: 20100-line plan/draft file (over the 20000-line default)
# ---------------------------------------------------------------------------
BIG_PLAN="$TMPDIR_BASE/big-plan.md"
{
  echo "# Oversized Plan"
  seq 1 20099 | sed 's/^/- line /'
} > "$BIG_PLAN"
BIG_PLAN_LINES=$(wc -l < "$BIG_PLAN")
if [[ "$BIG_PLAN_LINES" -ne 20100 ]]; then
  fail "setup: expected 20100-line plan, got $BIG_PLAN_LINES"
fi

# Mock codex bin dir: echoes a minimal valid APPROVED verdict, exits 0.
MOCK_BIN="$TMPDIR_BASE/mock-bin"
mkdir -p "$MOCK_BIN"
cat > "$MOCK_BIN/codex" << 'MOCK_EOF'
#!/usr/bin/env bash
touch "$(dirname "$0")/codex-called"
echo "APPROVED"
echo "plan looks fine"
exit 0
MOCK_EOF
chmod +x "$MOCK_BIN/codex"
CODEX_CALLED="$MOCK_BIN/codex-called"

# assert_over_limit <label> <stdout> <stderr> — #2929: FAILED-OVER-LIMIT, no head truncation, no codex call.
assert_over_limit() {
  local first
  first=$(awk 'NF{print; exit}' "$2" | tr -d '\r')
  if [[ "$first" == "## Codex Review: FAILED-OVER-LIMIT"* ]]; then
    pass "$1: first non-blank stdout line is the FAILED-OVER-LIMIT header"
  else
    fail "$1: first non-blank stdout line is not FAILED-OVER-LIMIT. Got: '$first'"
  fi
  if grep -q "truncating to" "$3"; then
    fail "$1: the plan was head-truncated (stderr: $(cat "$3"))"
  else
    pass "$1: no head truncation"
  fi
  if [[ -f "$CODEX_CALLED" ]]; then
    fail "$1: codex was called on an over-limit plan"
  else
    pass "$1: codex is not called on an over-limit plan"
  fi
}

case_begin "case-a-direct-reviewer" "bin/review-plan-codex"
# ---------------------------------------------------------------------------
# Case A: direct bin/review-plan-codex invocation
# ---------------------------------------------------------------------------
STDOUT_A="$TMPDIR_BASE/case-a-stdout.txt"
STDERR_A="$TMPDIR_BASE/case-a-stderr.txt"

A_EXIT=0
rm -f "$CODEX_CALLED"
PATH="$MOCK_BIN:$PATH" HOME="$TMPDIR_BASE" \
  bash "$TIMEOUT_SH" 120 bash "$REVIEWER" \
    --input "$BIG_PLAN" --format detail-plan --no-log \
    > "$STDOUT_A" 2> "$STDERR_A" || A_EXIT=$?

if [[ $A_EXIT -ne 0 ]]; then
  fail "Case A: expected exit 0, got $A_EXIT. stderr: $(cat "$STDERR_A" 2>/dev/null)"
else
  pass "Case A: exits 0"
fi

if grep -q "Warning: plan is" "$STDOUT_A"; then
  fail "Case A: truncation warning leaked onto stdout (regression #1734). stdout: $(cat "$STDOUT_A")"
else
  pass "Case A: stdout does NOT contain 'Warning: plan is'"
fi

assert_over_limit "Case A (20100 lines)" "$STDOUT_A" "$STDERR_A"
case_end

case_begin "case-b-review-loop-pipeline" "bin/run-codex-review-loop"
# ---------------------------------------------------------------------------
# Case B: full pipeline via bin/run-codex-review-loop
# ---------------------------------------------------------------------------
B_CFG="$TMPDIR_BASE/agents-config"
# The whole bin/ and hooks/ trees, as tests/lib/codex-loop-fixture.sh clf_make_root does: a
# hand-picked file list fell behind the loop's dependencies (codex-lang.sh, bin/review-rounds).
mkdir -p "$B_CFG/rules"
cp -r "$AGENTS_ROOT/bin" "$B_CFG/bin"
cp -r "$AGENTS_ROOT/hooks" "$B_CFG/hooks"
mkdir -p "$B_CFG/skills"
cp -r "$AGENTS_ROOT/skills/_shared" "$B_CFG/skills/_shared"

# Stub build-codex-context: just touches --output (mirrors sibling suite pattern)
cat > "$B_CFG/bin/build-codex-context" << 'STUB_EOF'
#!/usr/bin/env bash
while [[ $# -gt 0 ]]; do
  case "$1" in
    --output) touch "$2"; shift 2 ;;
    *) shift ;;
  esac
done
exit 0
STUB_EOF
chmod +x "$B_CFG/bin/build-codex-context"

echo "# core principles stub" > "$B_CFG/rules/core-principles.md"

B_PLANS="$TMPDIR_BASE/plans-dir"
mkdir -p "$B_PLANS"
B_TRADEOFFS="$TMPDIR_BASE/accepted-tradeoffs.txt"
: > "$B_TRADEOFFS"

B_SID="feature-1734-sid"
B_OUT="$TMPDIR_BASE/case-b-combined.txt"

B_EXIT=0
PATH="$MOCK_BIN:$PATH" HOME="$TMPDIR_BASE" \
  bash "$TIMEOUT_SH" 120 bash "$B_CFG/bin/run-codex-review-loop" \
    --format detail-plan --session-id "$B_SID" --plans-dir "$B_PLANS" \
    --draft-file "$BIG_PLAN" --cap 2 \
    --accepted-tradeoffs "$B_TRADEOFFS" --round 1 \
    > "$B_OUT" 2>&1 || B_EXIT=$?

if [[ $B_EXIT -eq 12 ]]; then
  pass "Case B: wrapper exits 12 (OVER_LIMIT), not 4 (HALT)"
else
  fail "Case B: expected exit 12 (OVER_LIMIT), got $B_EXIT. Combined output: $(tail -5 "$B_OUT" 2>/dev/null)"
fi

if grep -q "unrecognized status header" "$B_OUT"; then
  fail "Case B: 'unrecognized status header' die() message present (regression #1734). Output: $(cat "$B_OUT" 2>/dev/null)"
else
  pass "Case B: no 'unrecognized status header' message"
fi
case_end

case_begin "case-c-truncation-boundary" "bin/review-plan-codex"
# ---------------------------------------------------------------------------
# Case C: exact-boundary — 20000 lines (cap, reviewed) vs 20001 lines (one
# over, FAILED-OVER-LIMIT since #2929): `if (( INPUT_LINES > MAX_PLAN_LINES ))`.
# ---------------------------------------------------------------------------
C_PLAN_AT_CAP="$TMPDIR_BASE/plan-20000.md"
{
  echo "# At-Cap Plan"
  seq 1 19999 | sed 's/^/- line /'
} > "$C_PLAN_AT_CAP"
C_PLAN_AT_CAP_LINES=$(wc -l < "$C_PLAN_AT_CAP")
if [[ "$C_PLAN_AT_CAP_LINES" -ne 20000 ]]; then
  fail "setup: expected 20000-line at-cap plan, got $C_PLAN_AT_CAP_LINES"
fi

C_PLAN_OVER_CAP="$TMPDIR_BASE/plan-20001.md"
{
  echo "# Over-Cap Plan"
  seq 1 20000 | sed 's/^/- line /'
} > "$C_PLAN_OVER_CAP"
C_PLAN_OVER_CAP_LINES=$(wc -l < "$C_PLAN_OVER_CAP")
if [[ "$C_PLAN_OVER_CAP_LINES" -ne 20001 ]]; then
  fail "setup: expected 20001-line over-cap plan, got $C_PLAN_OVER_CAP_LINES"
fi

# --- Case C1: exactly 20000 lines (at the cap) — no truncation, no warning ---
STDOUT_C1="$TMPDIR_BASE/case-c1-stdout.txt"
STDERR_C1="$TMPDIR_BASE/case-c1-stderr.txt"

C1_EXIT=0
PATH="$MOCK_BIN:$PATH" HOME="$TMPDIR_BASE" \
  bash "$TIMEOUT_SH" 120 bash "$REVIEWER" \
    --input "$C_PLAN_AT_CAP" --format detail-plan --no-log \
    > "$STDOUT_C1" 2> "$STDERR_C1" || C1_EXIT=$?

if [[ $C1_EXIT -ne 0 ]]; then
  fail "Case C1 (20000 lines): expected exit 0, got $C1_EXIT. stderr: $(cat "$STDERR_C1" 2>/dev/null)"
else
  pass "Case C1 (20000 lines): exits 0"
fi

if grep -q "Warning: plan is" "$STDOUT_C1"; then
  fail "Case C1 (20000 lines): truncation warning leaked onto stdout at the exact cap. stdout: $(cat "$STDOUT_C1")"
else
  pass "Case C1 (20000 lines): stdout does NOT contain 'Warning: plan is'"
fi

if grep -q "Warning: plan is" "$STDERR_C1"; then
  fail "Case C1 (20000 lines): unexpected truncation warning on stderr at the exact cap (no truncation should occur). stderr: $(cat "$STDERR_C1")"
else
  pass "Case C1 (20000 lines): stderr does NOT contain 'Warning: plan is' (no truncation at the cap)"
fi

# The scope lines (`## Codex Review Scope: ...`, e.g. the model used) may precede the header.
FIRST_STDOUT_LINE_C1=$(awk 'NF && !/^## Codex Review Scope: /{print; exit}' "$STDOUT_C1" | tr -d '\r')
if [[ "$FIRST_STDOUT_LINE_C1" == "## Codex Review: PERFORMED" ]]; then
  pass "Case C1 (20000 lines): first non-blank non-scope stdout line is the PERFORMED status header"
else
  fail "Case C1 (20000 lines): first non-blank stdout line is NOT the status header. Got: '$FIRST_STDOUT_LINE_C1'"
fi

# --- Case C2: exactly 20001 lines (one over the cap) — FAILED-OVER-LIMIT ---
STDOUT_C2="$TMPDIR_BASE/case-c2-stdout.txt"
STDERR_C2="$TMPDIR_BASE/case-c2-stderr.txt"

C2_EXIT=0
rm -f "$CODEX_CALLED"
PATH="$MOCK_BIN:$PATH" HOME="$TMPDIR_BASE" \
  bash "$TIMEOUT_SH" 120 bash "$REVIEWER" \
    --input "$C_PLAN_OVER_CAP" --format detail-plan --no-log \
    > "$STDOUT_C2" 2> "$STDERR_C2" || C2_EXIT=$?

if [[ $C2_EXIT -ne 0 ]]; then
  fail "Case C2 (20001 lines): expected exit 0, got $C2_EXIT. stderr: $(cat "$STDERR_C2" 2>/dev/null)"
else
  pass "Case C2 (20001 lines): exits 0"
fi

if grep -q "Warning: plan is" "$STDOUT_C2"; then
  fail "Case C2 (20001 lines): truncation warning leaked onto stdout (regression #1734). stdout: $(cat "$STDOUT_C2")"
else
  pass "Case C2 (20001 lines): stdout does NOT contain 'Warning: plan is'"
fi

assert_over_limit "Case C2 (20001 lines)" "$STDOUT_C2" "$STDERR_C2"
case_end

# Test design self-check: normal = Case A (direct) + Case B (pipeline); edge
# = Case C's 20000/20001 boundary. Other categories N/A — single-bug regression
# on stdout/stderr routing, no new input handling or branches.

# ---------------------------------------------------------------------------
# Summary
# ---------------------------------------------------------------------------
echo ""
if [[ $ERRORS -eq 0 ]]; then
  echo "All tests passed."
  exit 0
else
  echo "$ERRORS test(s) failed."
  exit 1
fi
