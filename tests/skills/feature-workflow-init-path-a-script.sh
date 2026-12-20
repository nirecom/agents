#!/usr/bin/env bash
# Tests: skills/workflow-init/scripts/path-a-label-and-board.sh
# Tags: workflow-init, refactor, file-split, static-grep, scope:issue-specific
# Static checks for the A2 extraction (Pattern B file-split):
#   H1: script file exists and is non-empty
#   H2: script declares set -uo pipefail and validates argc >= 1

set -u

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
SCRIPT="$SCRIPT_CHECKOUT_ROOT/skills/workflow-init/scripts/path-a-label-and-board.sh"

PASS=0
FAIL=0

pass() { echo "PASS: $1"; PASS=$((PASS + 1)); }
fail() { echo "FAIL: $1"; FAIL=$((FAIL + 1)); }

# H1
if [ -s "$SCRIPT" ]; then
    pass "H1: scripts/path-a-label-and-board.sh exists and is non-empty"
else
    fail "H1: scripts/path-a-label-and-board.sh missing or empty"
fi

# H2
if grep -q 'set -uo pipefail' "$SCRIPT" 2>/dev/null \
   && grep -qE 'if \[ "\$#" -lt 1 \]' "$SCRIPT" 2>/dev/null; then
    pass "H2: script declares 'set -uo pipefail' and validates argc >= 1"
else
    fail "H2: script missing 'set -uo pipefail' or argc validation"
fi

echo ""
echo "Results: $PASS passed, $FAIL failed"
exit $((FAIL > 0 ? 1 : 0))
