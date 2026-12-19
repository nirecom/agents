#!/usr/bin/env bash
# tests/hooks/feature-3275-resident-rules.sh
# Tests: hooks/lib/rules-injection-policy.js, bin/check-on-demand-rules.sh
# Tags: TL2, static, rules-injection, on-demand, host-shell, resident-rules, scope:issue-specific, pwsh-not-required, test-lang-exception:text-only
# #3275 commit 8: rules/host-shell.md is registered as an on-demand rule, not an unconditional one.
# The policy file is contributor-editable data, so it is read as text (text-only exception),
# never require()d. Prose of the rule files themselves is not asserted (#1452).
#
# TL3 gap: whether a live session Reads rules/host-shell.md before showing the user a command.
set -euo pipefail

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"
TMPROOT="$(make_tmp)"
readonly TMPROOT
trap 'cd / 2>/dev/null; rm -rf "$TMPROOT"' EXIT
harness_isolate "$TMPROOT/iso"
unset CLAUDE_CODE_SESSION_ID
cd "$TMPROOT" || exit 1

R="$SCRIPT_CHECKOUT_ROOT"
POLICY="$R/hooks/lib/rules-injection-policy.js"
HS_REL='rules/host-shell.md'
HS_ROW='"rules/host-shell.md|skills/write-code/SKILL.md,skills/update-docs/SKILL.md"'
ck() { if [[ "$2" == "$3" ]]; then pass "$1"; else fail "$1" "want=$(printf '%q' "$2") got=$(printf '%q' "${3:0:300}")"; fi; }
# const_body <file> <NAME> — the lines of `const NAME = [` up to its closing `];`.
const_body() { awk -v n="$2" '$0 ~ "^const " n " = \\[" { on = 1; next } on && /^\];/ { exit } on { print }' "$1" 2>/dev/null || true; }
# in_body <body> <fixed> — "yes" when <fixed> occurs on an uncommented line of <body>.
in_body() { if printf '%s\n' "$1" | grep -v -E '^[[:space:]]*//' | grep -q -F -e "$2"; then printf yes; else printf no; fi; }

OD_BODY="$(const_body "$POLICY" ON_DEMAND_READERS)"
UNCOND_BODY="$(const_body "$POLICY" EXPECTED_UNCONDITIONAL)"

case_begin "policy-registers-host-shell-on-demand" "hooks/lib/rules-injection-policy.js"
ck "ON_DEMAND_READERS is found in the policy text (anti-vacuity)" "yes" "$(in_body "$OD_BODY" 'rules/coding.md|')"
ck "EXPECTED_UNCONDITIONAL is found in the policy text (anti-vacuity)" "yes" "$(in_body "$UNCOND_BODY" '"rules/shell-commands.md"')"
ck "ON_DEMAND_READERS has the exact row $HS_ROW" "yes" "$(in_body "$OD_BODY" "$HS_ROW")"
ck "rules/host-shell.md is not in EXPECTED_UNCONDITIONAL" "no" "$(in_body "$UNCOND_BODY" "\"$HS_REL\"")"
case_end

case_begin "on-demand-rules-checker-passes" "bin/check-on-demand-rules.sh"
rc=0
out="$(bash "$R/bin/check-on-demand-rules.sh" --all "$R" 2>&1)" || rc=$?
ck "bin/check-on-demand-rules.sh --all exits 0 on this tree (output: ${out:0:200})" "0" "$rc"
case_end

echo ""
echo "Results: $PASS passed, $FAIL failed, $SKIP skipped"
[[ "$FAIL" -eq 0 ]]
