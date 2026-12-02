#!/bin/bash
# tests/bin/feature-1376-context-marker-lifecycle.sh
# Tests: bin/run-codex-review-loop
# Tags: review-tests, codex-context, marker-lifecycle, built-marker, scope:issue-specific
#
# Issue #1376: FORMAT=test-review must force-clear the built marker before checking,
# so every /review-tests invocation rebuilds codex context fresh. Other formats
# (detail-plan, outline-plan) preserve the marker (idempotent expensive context build).
#
# L3 gap: whether rebuilt context includes new test files or parallel FORMAT=test-review
# runs cause a race — L2 cannot simulate true parallel execution of the hook.

set -uo pipefail

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
LOOP_BIN="$SCRIPT_CHECKOUT_ROOT/bin/run-codex-review-loop"

PASS=0
FAIL=0
pass() { echo "PASS: $1"; PASS=$((PASS + 1)); }
fail() { echo "FAIL: $1"; FAIL=$((FAIL + 1)); }

RWT="$SCRIPT_CHECKOUT_ROOT/bin/run-with-timeout.sh"

# ---------------------------------------------------------------------------
# Precondition gate
# ---------------------------------------------------------------------------
if [[ ! -f "$LOOP_BIN" ]]; then
    echo "FAIL: precondition missing — bin/run-codex-review-loop"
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
    TMPDIR_BASE=$(mktemp -d "${_BASH_WIN_TMPDIR}/mk1376.XXXXXXXX")
else
    TMPDIR_BASE=$(mktemp -d)
fi
trap 'rm -rf "$TMPDIR_BASE"' EXIT

# ---------------------------------------------------------------------------
# Helper: run the loop binary with minimal required args.
# Captures whether build-codex-context was invoked by watching the marker file.
# The loop will fail (exit 4 or 3) because codex is unavailable; that is fine —
# we only care about the marker lifecycle BEFORE the codex invocation.
#
# Strategy: replace build-codex-context with a stub that creates a sentinel file
# so we can detect whether it was called.
# ---------------------------------------------------------------------------

SID="test-sid-1376"
PLANS_DIR="$TMPDIR_BASE/plans"
mkdir -p "$PLANS_DIR"

# Minimal required files for the loop binary.
: > "$PLANS_DIR/$SID-test-review.md"
: > "$PLANS_DIR/$SID-outline.md"
: > "$PLANS_DIR/$SID-detail-plan.md"

# #2434: the built markers and codex-context.md are control files under
# $WORKFLOW_STATE_DIR/<sid>.control/ (the <sid>- prefix dropped); pin both roots.
export WORKFLOW_STATE_DIR="$TMPDIR_BASE/workflow-state"
export WORKFLOW_PLANS_DIR="$PLANS_DIR"
CONTROL_DIR="$WORKFLOW_STATE_DIR/$SID.control"
mkdir -p "$CONTROL_DIR"

MARKER_TR="$CONTROL_DIR/codex-context.test-review.built"
MARKER_DP="$CONTROL_DIR/codex-context.detail-plan.built"
# #1993 S3: each format writes its own bundle, <fmt>-codex-context.md.
CONTEXT_OUT="$CONTROL_DIR/test-review-codex-context.md"

# Stub out build-codex-context: create a temporary bin/ that intercepts the call.
STUB_BIN="$TMPDIR_BASE/stubbin"
mkdir -p "$STUB_BIN"
STUB_CALLED_FILE="$TMPDIR_BASE/stub-called"

cat > "$STUB_BIN/build-codex-context" <<'STUBEOF'
#!/bin/bash
# Stub for build-codex-context: record invocation, write placeholder context.
touch "$STUB_CALLED_FILE_PATH"
# Parse --output flag to write placeholder content.
while [[ $# -gt 0 ]]; do
    if [[ "$1" == "--output" && -n "${2:-}" ]]; then
        echo "stub-context" > "$2"
        break
    fi
    shift
done
exit 0
STUBEOF
chmod +x "$STUB_BIN/build-codex-context"

# Stub out review-plan-codex too so the loop reaches the reviewer then exits 3.
cat > "$STUB_BIN/review-plan-codex" <<'RPCEOF'
#!/bin/bash
echo "## Codex Review: SKIPPED — codex unavailable (stub)"
exit 0
RPCEOF
chmod +x "$STUB_BIN/review-plan-codex"

# Launch the loop from a local fake checkout that has the stub bin/ plus copies
# of the real loop, its libs and rules/ from the real SCRIPT_CHECKOUT_ROOT.
FAKE_AGENTS="$TMPDIR_BASE/fake-agents"
mkdir -p "$FAKE_AGENTS/bin" "$FAKE_AGENTS/rules"
cp "$STUB_BIN/build-codex-context" "$FAKE_AGENTS/bin/"
cp "$STUB_BIN/review-plan-codex" "$FAKE_AGENTS/bin/"
# Symlink rules so core-principles.md is reachable.
if [[ -d "$SCRIPT_CHECKOUT_ROOT/rules" ]]; then
    cp -r "$SCRIPT_CHECKOUT_ROOT/rules" "$FAKE_AGENTS/" 2>/dev/null || true
fi
# Also copy the loop itself, bin/run-with-timeout.sh and review-loop-verdict if present.
for f in run-codex-review-loop run-with-timeout.sh review-loop-verdict; do
    [[ -f "$SCRIPT_CHECKOUT_ROOT/bin/$f" ]] && cp "$SCRIPT_CHECKOUT_ROOT/bin/$f" "$FAKE_AGENTS/bin/" 2>/dev/null || true
done
mkdir -p "$FAKE_AGENTS/bin/lib/codex-review-loop"
cp "$SCRIPT_CHECKOUT_ROOT/bin/lib/codex-review-loop/"*.sh "$FAKE_AGENTS/bin/lib/codex-review-loop/" 2>/dev/null || true
# The loop sources bin/lib/safe-state-path.sh (#2434 rename of safe-plans-path.sh);
# name its absence instead of leaving cases 9-12 to fail without a reason.
if [[ -f "$SCRIPT_CHECKOUT_ROOT/bin/lib/safe-state-path.sh" ]]; then
    cp "$SCRIPT_CHECKOUT_ROOT/bin/lib/safe-state-path.sh" "$FAKE_AGENTS/bin/lib/safe-state-path.sh"
else
    fail "implementation missing: bin/lib/safe-state-path.sh (cases 9-12 cannot reach the marker logic until it exists)"
fi
cp "$SCRIPT_CHECKOUT_ROOT/bin/concern-ledger" "$FAKE_AGENTS/bin/concern-ledger" 2>/dev/null || true
chmod +x "$FAKE_AGENTS/bin/concern-ledger" 2>/dev/null || true
cp "$SCRIPT_CHECKOUT_ROOT/bin/lib/concern-ledger.sh" "$FAKE_AGENTS/bin/lib/concern-ledger.sh" 2>/dev/null || true
mkdir -p "$FAKE_AGENTS/bin/lib/concern-ledger"
cp "$SCRIPT_CHECKOUT_ROOT"/bin/lib/concern-ledger/*.sh "$FAKE_AGENTS/bin/lib/concern-ledger/" 2>/dev/null || true
# The review record (#2938): the loop's preflight runs bin/review-rounds, which requires
# hooks/workflow-state and hooks/lib from the same tree (as feature-603's mock checkout does).
cp "$SCRIPT_CHECKOUT_ROOT/bin/review-rounds" "$FAKE_AGENTS/bin/review-rounds" 2>/dev/null || true
cp -r "$SCRIPT_CHECKOUT_ROOT/bin/lib/." "$FAKE_AGENTS/bin/lib/" 2>/dev/null || true
mkdir -p "$FAKE_AGENTS/hooks"
cp -r "$SCRIPT_CHECKOUT_ROOT/hooks/lib" "$SCRIPT_CHECKOUT_ROOT/hooks/workflow-state" "$SCRIPT_CHECKOUT_ROOT/hooks/pm-session" "$FAKE_AGENTS/hooks/" 2>/dev/null || true

run_loop() {
    local format="$1" round="${2:-1}"
    STUB_CALLED_FILE_PATH="$STUB_CALLED_FILE" \
    export STUB_CALLED_FILE_PATH
    "$RWT" 120 bash "$FAKE_AGENTS/bin/run-codex-review-loop" \
        --format "$format" \
        --session-id "$SID" \
        --plans-dir "$PLANS_DIR" \
        --draft-file "$PLANS_DIR/$SID-${format}.md" \
        --cap 1 \
        --accepted-tradeoffs "$PLANS_DIR/$SID-outline.md" \
        --round "$round" \
        2>/dev/null || true
}

# ===========================================================================
# Case 9 — FORMAT=test-review + stale marker exists → marker cleared, context
#           rebuilt (stub invoked) even though marker was present at entry.
# EXPECTED: FAIL before fix (loop skips build when marker exists).
# ===========================================================================
rm -f "$STUB_CALLED_FILE" "$MARKER_TR"
# Pre-plant a stale marker (simulates previous /review-tests run).
: > "$MARKER_TR"
marker_mtime_before=$(stat -c %Y "$MARKER_TR" 2>/dev/null || stat -f %m "$MARKER_TR" 2>/dev/null || echo "0")

run_loop "test-review"

if [[ -f "$STUB_CALLED_FILE" ]]; then
    pass "9: FORMAT=test-review + stale marker → build-codex-context invoked (marker cleared)"
else
    fail "9: FORMAT=test-review + stale marker → build-codex-context NOT invoked (stale context reused)"
fi
rm -f "$STUB_CALLED_FILE" "$MARKER_TR" "$CONTEXT_OUT"

# ===========================================================================
# Case 10 — FORMAT=test-review + no marker → fresh context built.
#            (This should pass both before and after; it's a base-case sanity.)
# ===========================================================================
rm -f "$STUB_CALLED_FILE" "$MARKER_TR"
run_loop "test-review"

if [[ -f "$STUB_CALLED_FILE" ]]; then
    pass "10: FORMAT=test-review + no marker → build-codex-context invoked (fresh context built)"
else
    fail "10: FORMAT=test-review + no marker → build-codex-context NOT invoked (context not built)"
fi
rm -f "$STUB_CALLED_FILE" "$MARKER_TR" "$CONTEXT_OUT"

# ===========================================================================
# Case 11 (regression guard) — FORMAT=detail-plan + stale marker → marker
#           PRESERVED; build NOT invoked (expensive context reused as intended).
# EXPECTED: PASS both before and after fix (only test-review gets forced rebuild).
# ===========================================================================
rm -f "$STUB_CALLED_FILE" "$MARKER_DP"
: > "$MARKER_DP"   # pre-plant stale marker

run_loop "detail-plan"

if [[ ! -f "$STUB_CALLED_FILE" ]]; then
    pass "11: FORMAT=detail-plan + stale marker → build NOT invoked (marker preserved)"
else
    fail "11: REGRESSION — FORMAT=detail-plan forced a rebuild when marker was present"
fi
rm -f "$STUB_CALLED_FILE" "$MARKER_DP" "$CONTEXT_OUT"

# ===========================================================================
# Case 12 (C5) — Stale context file → stderr warning.
# When FORMAT=test-review and stale context (codex-context.md) exists, the script
# must emit a warning containing "stale" or "rebuilding" to stderr.
# Source NOT yet implemented → FAILS (fail-before-fix). After fix: detect stale
# context, print warning, proceed to rebuild.
# EXPECTED: FAIL before fix (no stale warning is emitted by current code).
# ===========================================================================
rm -f "$STUB_CALLED_FILE" "$MARKER_TR" "$CONTEXT_OUT"

# Pre-plant BOTH a stale marker AND a stale context file.
: > "$MARKER_TR"
echo "stale-context-content" > "$CONTEXT_OUT"

# Capture stderr separately for this run.
STDERR_FILE_12="$TMPDIR_BASE/stderr-case12.txt"

STUB_CALLED_FILE_PATH="$STUB_CALLED_FILE" \
export STUB_CALLED_FILE_PATH
"$RWT" 120 bash "$FAKE_AGENTS/bin/run-codex-review-loop" \
    --format "test-review" \
    --session-id "$SID" \
    --plans-dir "$PLANS_DIR" \
    --draft-file "$PLANS_DIR/$SID-test-review.md" \
    --cap 1 \
    --accepted-tradeoffs "$PLANS_DIR/$SID-outline.md" \
    --round 1 \
    2>"$STDERR_FILE_12" >/dev/null || true

STDERR_CONTENT_12="$(cat "$STDERR_FILE_12" 2>/dev/null || echo "")"
if echo "$STDERR_CONTENT_12" | grep -qi "stale\|rebuilding"; then
    pass "12: FORMAT=test-review + stale context file → stderr warning contains 'stale' or 'rebuilding'"
else
    fail "12: FORMAT=test-review + stale context file → no stale/rebuilding warning in stderr (got: $(echo "$STDERR_CONTENT_12" | head -3 | tr '\n' '|'))"
fi
rm -f "$STUB_CALLED_FILE" "$MARKER_TR" "$CONTEXT_OUT" "$STDERR_FILE_12"

# ===========================================================================
# Case 13 (#1993 S3) — the rebuilt test-review bundle lands at test-review-codex-context.md,
# and the shared legacy name codex-context.md is not written.
# ===========================================================================
rm -f "$STUB_CALLED_FILE" "$MARKER_TR" "$CONTEXT_OUT" "$CONTROL_DIR/codex-context.md"
run_loop "test-review"
if [[ -f "$STUB_CALLED_FILE" && -f "$CONTEXT_OUT" && ! -e "$CONTROL_DIR/codex-context.md" ]]; then
    pass "13: FORMAT=test-review → bundle written to test-review-codex-context.md only"
else
    fail "13: FORMAT=test-review → want test-review-codex-context.md and no codex-context.md (got: $(ls "$CONTROL_DIR" 2>/dev/null | tr '\n' ' '))"
fi
rm -f "$STUB_CALLED_FILE" "$MARKER_TR" "$CONTEXT_OUT" "$CONTROL_DIR/codex-context.md"

echo ""
echo "Results: $PASS passed, $FAIL failed"
[ "$FAIL" -eq 0 ]
