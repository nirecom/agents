#!/bin/bash
# tests/skills/fix-1616-path-a-label-and-board-stdout.sh
# Tests: skills/workflow-init/scripts/path-a-label-and-board.sh
# Tags: workflow-init, github, issues, stdout-contract, gh-cli, scope:common, pwsh-not-required
# #1616: the one gh call site (site1 `gh issue edit --add-label`) is `>/dev/null 2>&1` so stdout
# stays empty, with fail-closed semantics intact (abort marker + stderr + exit 1). The board call runs
# the REAL ensure-board-card.sh against the gh mock; its BOARD_CARD= line must land on stderr (T3-4).
# TL3 gap: real gh stdout/banners, real API rejections, real Projects v2 board; mitigated at
# WORKFLOW_USER_VERIFIED preflight (bin/check-verification-gate.sh category: skill-orchestration).

set -u

# isolation (#2512): pin state and plans dirs once for this file
_ISOLATION_TMP_ROOT="$(mktemp -d)"; readonly _ISOLATION_TMP_ROOT
mkdir -p "$_ISOLATION_TMP_ROOT/workflow-state" "$_ISOLATION_TMP_ROOT/plans"
export WORKFLOW_STATE_DIR="$_ISOLATION_TMP_ROOT/workflow-state" WORKFLOW_PLANS_DIR="$_ISOLATION_TMP_ROOT/plans"
trap 'rm -rf "$_ISOLATION_TMP_ROOT"' EXIT

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
SCRIPT="$SCRIPT_CHECKOUT_ROOT/skills/workflow-init/scripts/path-a-label-and-board.sh"

PASS=0
FAIL=0

pass() { echo "PASS: $1"; PASS=$((PASS + 1)); }
fail() { echo "FAIL: $1"; FAIL=$((FAIL + 1)); }

run_with_timeout() {
    local secs="$1"; shift
    if command -v timeout >/dev/null 2>&1; then
        timeout "$secs" "$@"
    else
        perl -e 'alarm shift; exec @ARGV' "$secs" "$@"
    fi
}

if [ ! -f "$SCRIPT" ]; then
    echo "FAIL: precondition missing — skills/workflow-init/scripts/path-a-label-and-board.sh"
    echo ""
    echo "Results: 0 passed, 1 failed"
    exit 1
fi

TMP=""

# Dedicated mocks.
#   gh                  — emits the issue URL on stdout for a successful
#                         `issue edit --add-label`, the way the real CLI does,
#                         so the leak under test is observable.
#   MOCK_GH_LABEL_RC=<n> forces the gh label edit failure path.
#                         It also answers the reads of the real ensure-board-card.sh
#                         (issue URL, card item id), so no call reaches GitHub.
#   _ISSUE_CREATE_INTERNAL_* — pins the board, so no resolver query or cache.
setup_mock() {
    TMP="$(mktemp -d)"
    FAKE_AGENTS_ROOT="$TMP/agents-root"
    mkdir -p "$TMP/mock-bin" "$TMP/plans" "$FAKE_AGENTS_ROOT"

    cat > "$TMP/mock-bin/gh" <<'MOCKGH'
#!/usr/bin/env bash
ARGS="$*"
echo "gh $ARGS" >> "$MOCK_GH_LOG"
case "$ARGS" in
  issue\ edit\ *--add-label*)
    if [ "${MOCK_GH_LABEL_RC:-0}" != "0" ]; then
        # Canary on BOTH streams: the real gh can print to stdout even when it
        # fails, so the failure path must be proven silent too (T3-2), not just
        # the success path (T3-1).
        echo "GHCANARY_LABEL_STDOUT_LEAK"
        echo "gh: mock label edit failed GHCANARY_LABEL_STDERR_LEAK" >&2
        exit "${MOCK_GH_LABEL_RC}"
    fi
    # Real `gh issue edit` prints the edited issue's URL to stdout on success.
    echo "https://github.com/nirecom/agents/issues/LABELED"
    exit 0
    ;;
  issue\ view\ *--json\ url*)
    echo "https://github.com/example-owner/example-repo/issues/1"
    exit 0
    ;;
  api\ graphql*)
    echo "PVTI_mockitem"
    exit 0
    ;;
esac
exit 0
MOCKGH
    chmod +x "$TMP/mock-bin/gh"

    export _ISSUE_CREATE_INTERNAL_OWNER="example-owner"
    export _ISSUE_CREATE_INTERNAL_PROJECT_NUM="1"
    export _ISSUE_CREATE_INTERNAL_PROJECT_ID="PVT_mockproject"
    mkdir -p "$TMP/workflow"
    export WORKFLOW_STATE_DIR="$TMP/workflow"
    export WORKFLOW_PLANS_DIR="$TMP/plans"

    export MOCK_GH_LOG="$TMP/gh-calls.log"
    : > "$MOCK_GH_LOG"
    export PATH="$TMP/mock-bin:$PATH"
    export AGENTS_MAIN_ROOT="$FAKE_AGENTS_ROOT"
    export PLANS_DIR="$TMP/plans"
    export SESSION_ID="test-sid-1616"
}

teardown_mock() {
    if [ -n "${TMP:-}" ] && [ -d "$TMP" ]; then
        export PATH="${PATH#"$TMP/mock-bin:"}"
        rm -rf "$TMP" 2>/dev/null || true
    fi
    unset MOCK_GH_LOG MOCK_GH_LABEL_RC _ISSUE_CREATE_INTERNAL_OWNER \
          _ISSUE_CREATE_INTERNAL_PROJECT_NUM _ISSUE_CREATE_INTERNAL_PROJECT_ID \
          PLANS_DIR SESSION_ID WORKFLOW_STATE_DIR WORKFLOW_PLANS_DIR 2>/dev/null || true
    TMP=""
}

# ---------------------------------------------------------------------------
# T3-1: one sibling, all calls succeed → exit 0 AND stdout completely empty.
# The gh mock emits on stdout, so this is RED if site1 loses its redirection
# or the board script's result line leaks to stdout.
# ---------------------------------------------------------------------------
setup_mock
OUT=$(run_with_timeout 15 bash "$SCRIPT" 101 102 2>/dev/null)
RC=$?
GH_LOG=$(cat "$MOCK_GH_LOG" 2>/dev/null)
if [ "$RC" -eq 0 ] && [ -z "$OUT" ] && echo "$GH_LOG" | grep -q "issue edit 102 .*add-label"; then
    pass "T3-1: sibling labeled successfully → exit 0, stdout empty, label call made"
else
    fail "T3-1: expected exit 0 + empty stdout + label call for 102; got rc=$RC stdout='$OUT' gh-log='$GH_LOG'"
fi
teardown_mock

# ---------------------------------------------------------------------------
# T3-2: gh label edit fails → exit 1, abort marker written, stderr says aborting,
# AND stdout stays empty. Fail-closed regression guard: the fix's redirection
# must not swallow the failure signal, but it must still suppress the raw gh
# output on the failure path (the mock emits GHCANARY_ on both streams).
# ---------------------------------------------------------------------------
setup_mock
export MOCK_GH_LABEL_RC=1
MARKER="$WORKFLOW_STATE_DIR/$SESSION_ID.control/workflow-init-aborted-pathA-multiN-label-failure.md"
ERR_FILE="$TMP/stderr.txt"
OUT=$(run_with_timeout 15 bash "$SCRIPT" 101 102 2>"$ERR_FILE")
RC=$?
ERR=$(cat "$ERR_FILE" 2>/dev/null)
if [ "$RC" -eq 1 ] && [ -f "$MARKER" ] \
   && echo "$ERR" | grep -q "aborting" \
   && [ -z "$OUT" ] \
   && ! echo "$ERR" | grep -q "GHCANARY_"; then
    pass "T3-2: label failure → exit 1, abort marker, 'aborting' on stderr, stdout empty, no canary leak"
else
    fail "T3-2: expected exit 1 + marker + 'aborting' stderr + empty stdout + no GHCANARY_ leak; got rc=$RC marker=$([ -f "$MARKER" ] && echo yes || echo no) stdout='$OUT' stderr='$ERR'"
fi
teardown_mock

# ---------------------------------------------------------------------------
# T3-3 (static): every `gh issue edit ... --add-label` CODE line in the real
# source must silence BOTH streams. Anchored so comment lines (which start with
# '#') never match. Permanent regression guard on the FIXED state.
# ---------------------------------------------------------------------------
T3_3_ERE='^[[:space:]]*(if ! )?gh issue edit .*--add-label'
T3_3_LINES=$(grep -nE "$T3_3_ERE" "$SCRIPT" || true)
if [ -z "$T3_3_LINES" ]; then
    fail "T3-3: no code line matched /$T3_3_ERE/ in $SCRIPT (call site moved or renamed?)"
else
    T3_3_BAD=""
    while IFS= read -r ln; do
        case "$ln" in
            *'>/dev/null 2>&1'*) ;;
            *) T3_3_BAD="$T3_3_BAD$ln"$'\n' ;;
        esac
    done <<< "$T3_3_LINES"
    if [ -z "$T3_3_BAD" ]; then
        pass "T3-3: site1 gh issue edit --add-label fully silenced (>/dev/null 2>&1)"
    else
        fail "T3-3: site1 gh issue edit --add-label still leaks stdout (missing '>/dev/null 2>&1'):
$T3_3_BAD"
    fi
fi

# ---------------------------------------------------------------------------
# T3-4: the real ensure-board-card.sh's result line reaches stderr, one per
# issue, and never stdout.
# ---------------------------------------------------------------------------
setup_mock
ERR_FILE="$TMP/stderr.txt"
OUT=$(run_with_timeout 60 bash "$SCRIPT" --repo-map 0:example-owner/example-repo \
    --repo-map 1:example-owner/example-repo 101 102 2>"$ERR_FILE")
RC=$?
ERR=$(cat "$ERR_FILE" 2>/dev/null)
if [ "$RC" -eq 0 ] && [ -z "$OUT" ] \
   && echo "$ERR" | grep -qx "BOARD_CARD=existing issue=101 reason=existing" \
   && echo "$ERR" | grep -qx "BOARD_CARD=existing issue=102 reason=existing"; then
    pass "T3-4: BOARD_CARD= lines on stderr, stdout empty"
else
    fail "T3-4: expected BOARD_CARD=existing for 101 and 102 on stderr only; got rc=$RC stdout='$OUT' stderr='$ERR'"
fi
teardown_mock

echo ""
echo "Results: $PASS passed, $FAIL failed"
exit $((FAIL > 0 ? 1 : 0))
