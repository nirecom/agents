#!/usr/bin/env bash
# tests/skills/feature-2263-subagent-dispatch-prompts.sh
# Tests: agents/web-researcher.md, agents/security-scanner.md, agents/issue-create-survey-worker.md, rules/shell-commands.md, skills/write-code/SKILL.md, skills/write-tests/SKILL.md, agents/sweep-issues-auditor.md
# Tags: TL2, skills, agents, rules, prompt, dispatch, subagent, inventory, scope:issue-specific, pwsh-not-required
# #2263: every Agent-tool dispatch site points at the Subagent Dispatch Prompts section of
# rules/shell-commands.md (inventory), no dispatch site escapes the tables (detection), and
# fixed-output-contract / JSON-input agents are classified against the canonical line.

# TL3 gap (what this test does NOT catch): whether a dispatching model actually copies the
# canonical line into its prompt; only the SKILL text is read. The hook in
# tests/hooks/feature-2263-subagent-dispatch-prompt.sh backs up an omitted line at runtime.

set -uo pipefail

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"
TMPROOT="$(make_tmp)"
readonly TMPROOT
trap 'rm -rf "$TMPROOT"' EXIT
harness_isolate "$TMPROOT/iso"
unset CLAUDE_CODE_SESSION_ID

ck() { if [ "$3" = "$2" ]; then pass "$1"; else fail "$1" "expected [$2] got [$3]"; fi; }

# --- Shared predicates; every part and its negative controls call these with a <root>. ---
SECTION_NAME='Subagent Dispatch Prompts'
JSON_KEY='dispatch_directive'
WRITE_TOOLS_ERE='\b(Bash|Write|Edit)\b'

# inv_verdict <root> <file> <anchor-ere> <lo> <hi> <form>
#   -> yes | file-missing | anchor-missing | no-ref | no-json-key
# A reference line names the section within [anchor+lo, anchor+hi]; form json also needs the key.
inv_verdict() {
  local f="$1/$2" n s e lines
  [ -f "$f" ] || { printf 'file-missing'; return; }
  n="$(grep -n -m1 -E -- "$3" "$f" | cut -d: -f1)"
  [ -n "$n" ] || { printf 'anchor-missing'; return; }
  s=$((n + $4)); [ "$s" -ge 1 ] || s=1
  e=$((n + $5))
  lines="$(sed -n "${s},${e}p" "$f" | grep -F -- "$SECTION_NAME")"
  [ -n "$lines" ] || { printf 'no-ref'; return; }
  if [ "$6" = "json" ]; then
    printf '%s\n' "$lines" | grep -qF -- "$JSON_KEY" || { printf 'no-json-key'; return; }
  fi
  printf 'yes'
}

# agent_tools_line <agent-md> -> the frontmatter tools: value (empty when none)
agent_tools_line() { [ -f "$1" ] && sed -n '1,/^---$/{/^tools:/p}' "$1" | head -n1 | sed 's/^tools:[[:space:]]*//'; }
# agent_exempt <agent-md> -> yes|no : a tools: line exists and names none of Bash/Write/Edit
agent_exempt() {
  local t
  t="$(agent_tools_line "$1")"
  [ -n "$t" ] || { printf 'no'; return; }
  printf '%s' "$t" | grep -qE -- "$WRITE_TOOLS_ERE" && printf 'no' || printf 'yes'
}

# rule_has_unless <rules-md> -> yes|no : the section's canonical line carries the
# output-contract unless clause (same token as S3 in the feature-2140 dispatch-prompts part).
rule_has_unless() {
  [ -f "$1" ] || { printf 'no'; return; }
  awk '/^## Subagent Dispatch Prompts[[:space:]]*$/ { on = 1; next } on && /^## / { exit } on { print }' "$1" \
    | grep -E -- '^[[:space:]]*([>-][[:space:]]*)?Read `<AGENTS_MAIN_ROOT>/rules/shell-commands\.md`' \
    | grep -qE -- 'unless .*output contract.*exact shape' && printf 'yes' || printf 'no'
}

ROWS=0
ROWS_EXPECTED=33  # detection coverage 23 + contract-precedence CP2 10 (#2460, #3275).

PART_DIR="$SCRIPT_CHECKOUT_ROOT/tests/skills/feature-2263-subagent-dispatch-prompts"
. "$PART_DIR/inventory.sh"
. "$PART_DIR/detection.sh"
. "$PART_DIR/contract-precedence.sh"
. "$PART_DIR/negative-controls.sh"

case_begin "budget-rows-executed" "rules/shell-commands.md"
ck "budget: every table row in the four parts executed (a short count means an empty or unreachable table)" \
  "$ROWS_EXPECTED" "$ROWS"
case_end

# #2020: the security-scanner JSON input carries boundary_version_echo, and the input contract tells
# the scanner to end its report with a '## Boundary Version' section holding 'BOUNDARY_VERSION:'.
case_begin "security-scanner-input-contract-boundary-version-echo" "agents/security-scanner.md"
SCAN_IC="$(awk '/^## Input contract[[:space:]]*$/ { on = 1; next } on && /^## / { exit } on { print }' \
  "$SCRIPT_CHECKOUT_ROOT/agents/security-scanner.md" 2>/dev/null)"
for tok in 'boundary_version_echo' '## Boundary Version' 'BOUNDARY_VERSION:'; do
  ck "security-scanner Input contract names '$tok'" "yes" \
    "$(printf '%s\n' "$SCAN_IC" | grep -qF -- "$tok" && printf yes || printf no)"
done
case_end

# #3275: WT-7 / WCD-4 dispatch the named test-writer / code-writer agents. Both carry Bash/Write/Edit,
# so they are not write-less exempt and the dispatch prompt still owes the canonical line.
step_block() { awk -v a="$2" '$0 ~ a { on = 1; print; next } on && /^(WT|WCD)-[0-9]+\. |^## / { exit } on { print }' "$1" 2>/dev/null; }
case_begin "named-writer-agent-dispatch" "skills/write-tests/SKILL.md"
for row in 'skills/write-tests/SKILL.md|^WT-7\. |test-writer' 'skills/write-code/SKILL.md|^WCD-4\. |code-writer'; do
  IFS='|' read -r rel anchor agent <<<"$row"
  ck "$rel step block dispatches subagent_type $agent" "yes" \
    "$(step_block "$SCRIPT_CHECKOUT_ROOT/$rel" "$anchor" | grep -qE -- "subagent_type:[[:space:]]*\"?$agent\"?([^a-z0-9-]|$)" && printf yes || printf no)"
  ck "agents/$agent.md exists and is not write-less exempt (canonical line still owed)" "yes:no" \
    "$([ -f "$SCRIPT_CHECKOUT_ROOT/agents/$agent.md" ] && printf yes || printf no):$(agent_exempt "$SCRIPT_CHECKOUT_ROOT/agents/$agent.md")"
done
case_end

echo ""
echo "Results: $PASS passed, $FAIL failed, $SKIP skipped"
[ "$FAIL" -eq 0 ]
