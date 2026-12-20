#!/usr/bin/env bash
# Tests: skills/review-code-security/SKILL.md
# Tags: scan, filter, outbound, hook, frontmatter, threat-boundary, scope:common
# Behavioural test: the exit 3 security-scanner launch of bin/codex-review-loop-next-action
# passes the model from resolve-role-model --role reviewer. SKILL.md prose checks removed (#1452).
set -euo pipefail

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
ROOT="$SCRIPT_CHECKOUT_ROOT"
PASS=0
FAIL=0
# shellcheck source=tests/lib/harness.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"
harness_isolate
pass() { echo "  PASS: $1"; PASS=$((PASS + 1)); }
fail() { echo "  FAIL: $1"; FAIL=$((FAIL + 1)); }

echo "=== review-code-security launch behavioural tests ==="

case_begin "security-scanner-launch-model" "skills/review-code-security/SKILL.md"
NA_TMP="$(make_tmp)"
mkdir -p "$NA_TMP/ctl"
NA_OUT=""
if [ -f "$ROOT/bin/codex-review-loop-next-action" ]; then
    NA_OUT="$(cd "$NA_TMP" && run_with_timeout 30 node "$ROOT/bin/codex-review-loop-next-action" \
        --format security-code --stage review-code-security --exit 3 --control-dir "$NA_TMP/ctl" 2>/dev/null || true)"
fi
spawn="$(printf '%s\n' "$NA_OUT" | grep -E '[Ll]aunch (the )?`?security-scanner`?' || true)"
if [ -z "$spawn" ]; then
    fail "7: no security-scanner launch line found"
elif ! printf '%s' "$spawn" | grep -qF 'resolve-role-model'; then
    fail "7: security-scanner launch does not resolve its model via resolve-role-model"
elif ! printf '%s' "$spawn" | grep -qE -- '--role reviewer([^-a-z]|$)'; then
    fail "7: security-scanner launch does not use --role reviewer"
elif ! printf '%s' "$spawn" | grep -qE 'model[=:]'; then
    fail "7: security-scanner launch does not pass a model: parameter"
else
    pass "7: security-scanner launch passes model= from resolve-role-model --role reviewer"
fi
case_end

echo ""
echo "=== Results: $PASS passed, $FAIL failed ==="
[ "$FAIL" -eq 0 ]
