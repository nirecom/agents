#!/bin/bash
# Tests: bin/workflow/reconcile-state
# Tags: L2, workflow, reconcile, evidence, scope:issue-specific

# L3 gap (what this test does NOT catch):
# - real hook PreToolUse event in live claude session
# Closest-to-action mitigation: this gap is checked at WORKFLOW_USER_VERIFIED preflight
# via bin/check-verification-gate.sh category: skill-orchestration

set -euo pipefail

[ -f "bin/workflow/reconcile-state" ] || { echo "SKIP: reconcile-state not yet implemented"; exit 0; }

if ! command -v node >/dev/null 2>&1; then
  echo "SKIP: node not available"
  exit 77
fi

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
RECONCILE="$SCRIPT_CHECKOUT_ROOT/bin/workflow/reconcile-state"

TMPDIR_BASE="$(mktemp -d)"
trap 'rm -rf "$TMPDIR_BASE"' EXIT

WORKFLOW_DIR="$TMPDIR_BASE/workflow-state"
mkdir -p "$WORKFLOW_DIR"
export WORKFLOW_STATE_DIR="$WORKFLOW_DIR"

PLANS_DIR="$TMPDIR_BASE/plans"
mkdir -p "$PLANS_DIR"

PASS=0
FAIL=0

run_with_timeout() {
  if command -v timeout >/dev/null 2>&1; then
    timeout 120 "$@"
  else
    perl -e 'alarm 120; exec @ARGV' -- "$@"
  fi
}

check() {
  local desc="$1" expected="$2" actual="$3"
  if [ "$actual" = "$expected" ]; then
    echo "PASS: $desc"
    PASS=$((PASS + 1))
  else
    echo "FAIL: $desc -- expected [$expected] got [$actual]"
    FAIL=$((FAIL + 1))
  fi
}

write_state() {
  local sid="$1" json="$2"
  printf '%s' "$json" > "$WORKFLOW_DIR/${sid}.json"
}

read_state_status() {
  local sid="$1" step="$2"
  local state_file="$WORKFLOW_DIR/${sid}.json"
  if [ ! -f "$state_file" ]; then echo "MISSING"; return; fi
  # Read through the canonical API: since #1733 `steps` is a PROJECTION over the
  # on-disk event stream, not a persisted top-level key.
  (cd "$SCRIPT_CHECKOUT_ROOT" && WORKFLOW_STATE_DIR="$WORKFLOW_DIR" node -e "
    try {
      const s = require('./hooks/workflow-state').readState(process.argv[1]);
      const step = s && s.steps && s.steps['$step'];
      console.log(step && step.status ? step.status : 'MISSING');
    } catch (e) { console.log('MISSING'); }
  " "$sid" 2>/dev/null) || echo "MISSING"
}

run_reconcile() {
  WORKFLOW_STATE_DIR="$WORKFLOW_DIR" WORKFLOW_PLANS_DIR="$PLANS_DIR" \
    run_with_timeout node "$RECONCILE" "$@" 2>/dev/null || true
}

CI_PENDING_STATE() {
  local sid="${1:-test-session}"
  cat <<EOF
{
  "version": 1,
  "session_id": "$sid",
  "created_at": "2026-04-11T10:00:00.000Z",
  "closes_issues": [1094],
  "steps": {
    "workflow_init":     {"status": "complete", "updated_at": "2026-04-11T10:00:30.000Z"},
    "clarify_intent":    {"status": "pending",  "updated_at": null},
    "research":          {"status": "pending",  "updated_at": null},
    "outline":           {"status": "pending",  "updated_at": null},
    "detail":            {"status": "pending",  "updated_at": null},
    "branching_complete":{"status": "pending",  "updated_at": null},
    "write_tests":       {"status": "pending",  "updated_at": null},
    "review_tests":      {"status": "pending",  "updated_at": null},
    "run_tests":         {"status": "pending",  "updated_at": null},
    "review_security":   {"status": "pending",  "updated_at": null},
    "docs":              {"status": "pending",  "updated_at": null},
    "user_verification": {"status": "pending",  "updated_at": null},
    "cleanup":           {"status": "pending",  "updated_at": null},
    "pre_final_report_gate": {"status": "pending", "updated_at": null}
  }
}
EOF
}

echo ""
echo "=== RS-1: --dry-run: state unchanged even with intent.md present ==="

SID="rs1-$$"
write_state "$SID" "$(CI_PENDING_STATE $SID)"
touch "$PLANS_DIR/${SID}-intent.md"

run_reconcile --session "$SID" --dry-run

ACTUAL=$(read_state_status "$SID" "clarify_intent")
check "RS-1. --dry-run: clarify_intent remains pending" "pending" "$ACTUAL"

echo ""
echo "=== RS-2: intent.md present + clarify_intent=pending → repaired to complete ==="

SID="rs2-$$"
write_state "$SID" "$(CI_PENDING_STATE $SID)"
touch "$PLANS_DIR/${SID}-intent.md"
# #2277: completing clarify_intent requires an approval bound to the intent artifact;
# without one the repair is refused (UnapprovedCompletionError).
WORKFLOW_PLANS_DIR="$PLANS_DIR" node "$SCRIPT_CHECKOUT_ROOT/tests/lib/plan-approval-fixture.js" approve "$SID" clarify_intent >/dev/null 2>&1 || true

# #3090: the repair also needs a glossary_check record, bound to the repo reconcile runs from.
RS2_REPO="$TMPDIR_BASE/repo"
git init -q "$RS2_REPO"
git -C "${RS2_REPO:?}" config core.hooksPath /dev/null
# shellcheck source=../lib/glossary-check-record.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/glossary-check-record.sh"
WORKFLOW_PLANS_DIR="$PLANS_DIR" glossary_check_record "$SID" "$RS2_REPO" clarify_intent

cd "$RS2_REPO" || exit 1
run_reconcile --session "$SID"
cd "$SCRIPT_CHECKOUT_ROOT" || exit 1

ACTUAL=$(read_state_status "$SID" "clarify_intent")
check "RS-2. intent.md present → clarify_intent=complete after reconcile" "complete" "$ACTUAL"

echo ""
echo "=== RS-3: no intent.md → clarify_intent stays pending ==="

SID="rs3-$$"
write_state "$SID" "$(CI_PENDING_STATE $SID)"
# Do NOT create intent.md

run_reconcile --session "$SID"

ACTUAL=$(read_state_status "$SID" "clarify_intent")
check "RS-3. no intent.md → clarify_intent remains pending" "pending" "$ACTUAL"

echo ""
echo "=== Results ==="
echo "Total: $PASS passed, $FAIL failed"
exit "$FAIL"
