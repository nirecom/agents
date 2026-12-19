#!/usr/bin/env bash
# Tests: bin/supervisor-check-session-active
# Tags: supervisor, em-supervisor, supervisor-md, fix-1160, scope:issue-specific
# #1160: the closed-session guard in bin/supervisor-check-session-active checks the issue state via gh.
# L3 gap: a real `gh issue view` call is not exercised here.

set -u

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"

BIN_CHECK_SESSION="$SCRIPT_CHECKOUT_ROOT/bin/supervisor-check-session-active"

PASS=0; FAIL=0; SKIP=0
pass() { echo "PASS: $1"; PASS=$((PASS + 1)); }
fail() { echo "FAIL: $1"; FAIL=$((FAIL + 1)); }
skip() { echo "SKIP: $1"; SKIP=$((SKIP + 1)); }

require_source() {
    local path="$1" label="$2"
    if [ ! -f "$path" ]; then skip "$label (source not implemented yet)"; return 1; fi
    return 0
}

# S3: bin/supervisor-check-session-active contains the gh issue view state check
# (extracted from supervisor.md; must use --json state or jq .state).
run_s3() {
    require_source "$BIN_CHECK_SESSION" "S3: bin/supervisor-check-session-active exists" || return
    if grep -q "\-\-json state\|jq.*\.state\|\.state.*jq" "$BIN_CHECK_SESSION"; then
        pass "S3: bin/supervisor-check-session-active contains gh issue view state check"
    else
        fail "S3: bin/supervisor-check-session-active missing --json state / jq .state (fix #1160 not implemented)"
    fi
}

run_s3

echo ""
echo "Results: $PASS passed, $FAIL failed, $SKIP skipped"
[ "$FAIL" -gt 0 ] && exit 1
exit 0
