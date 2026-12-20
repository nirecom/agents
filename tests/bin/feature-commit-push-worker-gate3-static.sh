#!/bin/bash
# tests/bin/feature-commit-push-worker-gate3-static.sh
# Tests: bin/worker-dispatch/workers/commit-push/procedure.js
# Tags: static, agent, skill, commit-push, gate3, unstaged-tracked, scope:common
#
# Static contract test for Gate 3 (commit-push pre-flight staging check).
# #1673 moved the worker from the agents/commit-push-worker.md subagent prompt to
# the deterministic module bin/worker-dispatch/workers/commit-push.js, so the
# contract is asserted against code. The caller-side prose rules (SKILL.md and
# commit-push-dispatch.md wording) are intentionally not asserted (#1452).

set -u

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# commit-push.js is now dispatch-only (rules/coding/file-split.md Pattern A); the
# run() spine that owns Gate 3 lives in the sibling procedure.js, so tests 1-3
# scan that single file — test 2's line-number ordering needs one source.
WORKER_MD="${SCRIPT_CHECKOUT_ROOT}/bin/worker-dispatch/workers/commit-push/procedure.js"

PASS=0
FAIL=0

pass() { echo "PASS: $1"; PASS=$((PASS + 1)); }
fail() { echo "FAIL: $1"; [ -n "${2:-}" ] && echo "    detail: $2"; FAIL=$((FAIL + 1)); }

# Test 1: worker contains literal 'bin/check-unstaged-tracked.sh'
test_1_worker_has_cli_literal() {
    if [ ! -f "$WORKER_MD" ]; then
        fail "1: $WORKER_MD missing"
        return
    fi
    if grep -qF 'check-unstaged-tracked.sh' "$WORKER_MD"; then
        pass "1: procedure.js contains check-unstaged-tracked.sh"
    else
        fail "1: procedure.js missing check-unstaged-tracked.sh literal"
    fi
}

# Test 2: CLI literal appears BEFORE first 'git commit -m' literal
test_2_ordering_cli_before_commit() {
    if [ ! -f "$WORKER_MD" ]; then
        fail "2: $WORKER_MD missing"
        return
    fi
    local cli_line commit_line
    cli_line="$(grep -nF 'check-unstaged-tracked.sh' "$WORKER_MD" | head -n 1 | cut -d: -f1)"
    # argv form: the module spawns git with a "commit" token, not a shell string.
    commit_line="$(grep -nE '"commit"' "$WORKER_MD" | head -n 1 | cut -d: -f1)"
    if [ -z "$cli_line" ]; then
        fail "2: CLI literal not found"
        return
    fi
    if [ -z "$commit_line" ]; then
        fail "2: git \"commit\" argv token not found"
        return
    fi
    if [ "$cli_line" -lt "$commit_line" ]; then
        pass "2: CLI literal (line $cli_line) appears before the git \"commit\" argv token (line $commit_line)"
    else
        fail "2: CLI must appear before the git \"commit\" argv token" "cli=$cli_line commit=$commit_line"
    fi
}

# Test 3: worker contains both new status enum values
test_3_status_enum_values() {
    if [ ! -f "$WORKER_MD" ]; then
        fail "3: $WORKER_MD missing"
        return
    fi
    local has_inc has_chk
    has_inc=0; has_chk=0
    grep -qF 'staging_incomplete' "$WORKER_MD" && has_inc=1
    grep -qF 'staging_check_failed' "$WORKER_MD" && has_chk=1
    if [ "$has_inc" -eq 1 ] && [ "$has_chk" -eq 1 ]; then
        pass "3: procedure.js has staging_incomplete AND staging_check_failed in status enum"
    else
        fail "3: missing status values" "staging_incomplete=$has_inc staging_check_failed=$has_chk"
    fi
}

run_all() {
    test_1_worker_has_cli_literal
    test_2_ordering_cli_before_commit
    test_3_status_enum_values
}

run_all

echo ""
echo "Total: PASS=$PASS FAIL=$FAIL"
exit $FAIL
