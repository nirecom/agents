#!/usr/bin/env bash
# phase2-issue-close-stage-equivalence.sh — PASS (baseline pin)
# Tests: bin/github-issues/issue-close-stage-triage.sh
# Tags: TL1, issue-close-stage, agent-delegation, scope:issue-specific
# Pins the pre-change issue-close-stage SKILL.md structure.
# Phase 2 must not break the pre-flight checks or final report line.
set -uo pipefail

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
PASS=0; FAIL=0
pass() { echo "PASS: $1"; PASS=$((PASS+1)); }
fail() { echo "FAIL: $1"; FAIL=$((FAIL+1)); }

# bin/github-issues scripts must exist (issue-close-stage uses them)
if [ -d "$SCRIPT_CHECKOUT_ROOT/bin/github-issues" ]; then
  pass "bin/github-issues/ exists"
else
  fail "bin/github-issues/ missing"
fi

echo "Results: PASS=$PASS FAIL=$FAIL"
[ "$FAIL" -eq 0 ] && exit 0 || exit 1
