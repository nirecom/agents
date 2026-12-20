#!/usr/bin/env bash
# feature-2527-release-approval-wait-reasons.sh — #2527: the wait verdicts reach the get-release-approval skill.
# Tests: bin/workflow/lib/next-step/release-wait.js
# Tags: scope:issue-specific, skills, get-release-approval, release-phase, skill-static, TL1, issue-2527
# TL1: static checks over the worktree copy of release-wait.js.
# TL3 gap (not caught here): whether the model, given REASON=web-merge-*, really continues to
# GA-2 instead of stopping at GA-1.
set -uo pipefail

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# shellcheck source=tests/lib/harness.sh
source "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"

GA_TMP="$(make_tmp)"
readonly GA_TMP
trap 'cd / || true; rm -rf "$GA_TMP"' EXIT
harness_isolate "$GA_TMP"
unset CLAUDE_CODE_SESSION_ID 2>/dev/null || true
cd "$GA_TMP" || exit 1

RELEASE_WAIT_JS="$SCRIPT_CHECKOUT_ROOT/bin/workflow/lib/next-step/release-wait.js"

check() { if [[ "$2" == "$3" ]]; then pass "$1"; else fail "$1" "want=[$3] got=[$2]"; fi; }

# Every reason release-wait.js returns together with the skill (an invoke verdict); a verdict
# with skill "" is a blocked one and never reaches the skill.
skill_reasons=""
if [[ -f "$RELEASE_WAIT_JS" ]]; then
  skill_reasons="$(grep -E 'skill:[[:space:]]*SKILL\b' "$RELEASE_WAIT_JS" | sed -n 's/.*reason:[[:space:]]*"\([^"]*\)".*/\1/p' | sort -u)"
fi

case_begin "D2 sanity: release-wait.js returns the skill with the two wait reasons" "bin/workflow/lib/next-step/release-wait.js"
check "reasons returned with skill get-release-approval" "$(printf '%s' "$skill_reasons" | tr '\n' ' ')" "web-merge-not-ready web-merge-pending"
if grep -Eq '^const SKILL[[:space:]]*=.*(STEP_TO_SKILL\.user_verification|"get-release-approval")' "$RELEASE_WAIT_JS" 2>/dev/null; then
  pass "SKILL is the user_verification skill"
else
  fail "SKILL is the user_verification skill" "no matching const SKILL in $RELEASE_WAIT_JS"
fi
case_end

echo ""
echo "Total: PASS=$PASS FAIL=$FAIL SKIP=$SKIP"
exit "$FAIL"
