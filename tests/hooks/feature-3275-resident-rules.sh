#!/usr/bin/env bash
# tests/hooks/feature-3275-resident-rules.sh
# Tests: hooks/lib/rules-injection-policy.js, rules/host-shell.md, rules/shell-commands.md, rules/user-escalation.md, CLAUDE.md, skills/write-code/SKILL.md, skills/update-docs/SKILL.md
# Tags: TL2, static, rules-injection, on-demand, host-shell, resident-rules, claude-md, pointer, scope:issue-specific, pwsh-not-required, test-lang-exception:text-only
# #3275 commit 8: the host / curl / QNAP / Docker sections leave the always-injected
# rules/shell-commands.md for the on-demand rules/host-shell.md (8a), and CLAUDE.md drops its
# pointers to rules that are injected anyway (8b). The policy file is contributor-editable data,
# so it is read as text (text-only exception), never require()d.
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
HS="$R/rules/host-shell.md"
SC="$R/rules/shell-commands.md"
CM="$R/CLAUDE.md"
HS_REL='rules/host-shell.md'
HS_ROW='"rules/host-shell.md|skills/write-code/SKILL.md,skills/update-docs/SKILL.md"'
SC_MAX_CHARS=4800
ck() { if [[ "$2" == "$3" ]]; then pass "$1"; else fail "$1" "want=$(printf '%q' "$2") got=$(printf '%q' "${3:0:300}")"; fi; }
has() { if grep -q -F -e "$2" "$1" 2>/dev/null; then printf yes; else printf no; fi; }
hasE() { if grep -q -E -e "$2" "$1" 2>/dev/null; then printf yes; else printf no; fi; }
node_path() { if command -v cygpath >/dev/null 2>&1; then cygpath -m "$1"; else printf '%s' "$1"; fi; }
# chars_of <file> — the character count (not bytes) of <file>, or "missing".
chars_of() { if [[ -f "$1" ]]; then node -e 'process.stdout.write(String([...require("fs").readFileSync(process.argv[1], "utf8")].length))' "$(node_path "$1")"; else printf missing; fi; }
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

case_begin "host-shell-is-on-demand-and-holds-moved-sections" "rules/host-shell.md"
ck "rules/host-shell.md exists" "yes" "$([[ -s "$HS" ]] && printf yes || printf no)"
ck "host-shell.md carries the never-match paths token" "yes" "$(has "$HS" '.on-demand-only/never-match')"
ck "host-shell.md carries the on-demand-only injection marker" "yes" "$(has "$HS" '<!-- injection: on-demand-only')"
for h in 'Host Shell Defaults' 'QNAP / Docker HTTP Checks' 'Docker Restart Caveat'; do
  ck "host-shell.md has the '## $h' section" "yes" "$(hasE "$HS" "^## $h[[:space:]]*$")"
done
ck "host-shell.md keeps the curl.exe rule" "yes" "$(has "$HS" 'curl.exe')"
ck "host-shell.md keeps the PowerShell equivalents table" "yes" "$(has "$HS" 'Select-String')"
ck "host-shell.md keeps the Docker restart pointer" "yes" "$(has "$HS" 'rules/claude-config-source.md')"
rc=0
out="$(bash "$R/bin/check-on-demand-rules.sh" --all "$R" 2>&1)" || rc=$?
ck "bin/check-on-demand-rules.sh --all exits 0 on this tree (output: ${out:0:200})" "0" "$rc"
case_end

case_begin "shell-commands-drops-moved-sections" "rules/shell-commands.md"
for h in 'Host Shell Defaults' 'QNAP / Docker HTTP Checks' 'Docker Restart Caveat'; do
  ck "shell-commands.md no longer has '## $h'" "no" "$(hasE "$SC" "^## $h")"
done
ck "shell-commands.md no longer carries the PowerShell equivalents table (one owner)" "no" "$(has "$SC" 'Select-String')"
ck "shell-commands.md points at rules/host-shell.md" "yes" "$(has "$SC" "$HS_REL")"
ck "shell-commands.md keeps its Subagent Dispatch Prompts section" "yes" "$(hasE "$SC" '^## Subagent Dispatch Prompts[[:space:]]*$')"
ck "shell-commands.md keeps the canonical line" "yes" \
  "$(has "$SC" 'Read `<AGENTS_MAIN_ROOT>/rules/shell-commands.md` before the first Bash command and before writing a file')"
ck "shell-commands.md keeps the Command-Line Issuance Discipline section" "yes" "$(hasE "$SC" '^## Command-Line Issuance Discipline')"
n="$(chars_of "$SC")"
ck "shell-commands.md is at most $SC_MAX_CHARS characters (got $n)" "yes" "$([[ "$n" != missing ]] && [[ "$n" -le "$SC_MAX_CHARS" ]] && printf yes || printf no)"
case_end

case_begin "write-code-reads-host-shell" "skills/write-code/SKILL.md"
ck "skills/write-code/SKILL.md has a Read line for rules/host-shell.md" "yes" \
  "$(grep -F -e "$HS_REL" "$R/skills/write-code/SKILL.md" 2>/dev/null | grep -qi 'read' && printf yes || printf no)"
case_end

case_begin "update-docs-reads-host-shell" "skills/update-docs/SKILL.md"
ck "skills/update-docs/SKILL.md has a Read line for rules/host-shell.md" "yes" \
  "$(grep -F -e "$HS_REL" "$R/skills/update-docs/SKILL.md" 2>/dev/null | grep -qi 'read' && printf yes || printf no)"
case_end

case_begin "user-escalation-points-at-host-shell" "rules/user-escalation.md"
ck "rules/user-escalation.md names rules/host-shell.md for platform-aware script authoring" "yes" \
  "$(grep -F -e "$HS_REL" "$R/rules/user-escalation.md" 2>/dev/null | grep -qi 'platform' && printf yes || printf no)"
case_end

case_begin "claude-md-lists-host-shell-with-trigger" "CLAUDE.md"
ck "CLAUDE.md lists rules/host-shell.md on a line naming the .ps1 trigger" "yes" \
  "$(grep -F -e "$HS_REL" "$CM" 2>/dev/null | grep -qF '.ps1' && printf yes || printf no)"
case_end

case_begin "claude-md-drops-resident-rule-pointers" "CLAUDE.md"
for rule in rules/core-principles.md rules/workflow-off.md rules/supervisor-reporting.md rules/stop-guard-exemptions.md; do
  ck "CLAUDE.md no longer points at the always-injected $rule" "no" "$(has "$CM" "$rule")"
done
ck "CLAUDE.md still tells the session to run next-step after each skill" "yes" "$(has "$CM" 'bin/workflow/next-step')"
ck "CLAUDE.md keeps the --list sentence" "yes" "$(has "$CM" 'next-step" --list')"
ck "CLAUDE.md keeps the emergency reset sentinel" "yes" "$(has "$CM" 'WORKFLOW_RESET_FROM_')"
ck "CLAUDE.md no longer spells out the per-ACTION meanings (next-step's NEXT_HINT owns them)" "no" "$(has "$CM" '`invoke` means')"
case_end

echo ""
echo "Results: $PASS passed, $FAIL failed, $SKIP skipped"
[[ "$FAIL" -eq 0 ]]
