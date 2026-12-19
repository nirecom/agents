#!/usr/bin/env bash
# phase4-worktree-backup.sh — PASS (baseline pin)
# Tests: skills/worktree-end/scripts/capture-env.sh
# Tags: TL1, worktree-end, backup, scope:issue-specific
# Pins the existence and basic structure of worktree-end Step 5 backup mechanism.
set -uo pipefail

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
PASS=0; FAIL=0
pass() { echo "PASS: $1"; PASS=$((PASS+1)); }
fail() { echo "FAIL: $1"; FAIL=$((FAIL+1)); }

# capture-env.sh must exist (Step 5.5)
if [ -f "$SCRIPT_CHECKOUT_ROOT/skills/worktree-end/scripts/capture-env.sh" ]; then
  pass "capture-env.sh exists"
else
  fail "capture-env.sh missing"
fi

echo "Results: PASS=$PASS FAIL=$FAIL"
[ "$FAIL" -eq 0 ] && exit 0 || exit 1
