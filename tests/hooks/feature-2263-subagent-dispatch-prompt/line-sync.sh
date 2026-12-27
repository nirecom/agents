#!/usr/bin/env bash
# Tests: hooks/subagent-dispatch-prompt.js, rules/shell-commands.md
# Tags: TL2, hooks, subagent-dispatch, line-sync, negative-control, scope:issue-specific, pwsh-not-required
# R6: the hook's behaviour (which tools it appends for, which JSON key it adds) matches what
# rules/shell-commands.md says. The static copies (canonical line, tool set, key) are compared by
# bin/check-md-contracts.

# TL3 gap (what this test does NOT catch): wording the rule changes elsewhere in the section;
# only the tool trio and the key are compared.

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
. "$(dirname "${BASH_SOURCE[0]}")/_lib.sh"

# section_text <file>: the `## Subagent Dispatch Prompts` section body (empty when absent).
section_text() {
  [ -f "$1" ] || return 0
  awk '/^## Subagent Dispatch Prompts[[:space:]]*$/ { on = 1; print; next } on && /^## / { exit } on { print }' "$1"
}

case_begin "LS3-exemption-tool-set" "hooks/subagent-dispatch-prompt.js"
FX_AGENTS="$TMPROOT/ls-agents"
mkdir -p "$FX_AGENTS"
CANDIDATES=(Bash Edit Glob Grep Read WebFetch WebSearch Write)
for t in "${CANDIDATES[@]}"; do
  # File names are lower-cased: subagent_type must match ^[a-z0-9-]+$ to be looked up at all.
  printf -- '---\nname: ls-%s\ndescription: fixture\ntools: Read, %s\n---\n' "${t,,}" "$t" > "$FX_AGENTS/ls-${t,,}.md"
done
export SDP_LS_AGENTS
SDP_LS_AGENTS="$(np "$FX_AGENTS")"
HOOK_SET=""
for t in "${CANDIDATES[@]}"; do
  [ "$(sdp_probe 'typeof P === "string"' "({tool_name: \"Agent\", tool_input: {subagent_type: \"ls-${t,,}\", prompt: \"Do the task.\"}})" '({agentsDir: env.SDP_LS_AGENTS})')" = "true" ] && HOOK_SET="$HOOK_SET${HOOK_SET:+,}$t"
done
RULE_TOOL_LINE="$(section_text "$RULES_FILE" | grep -E '\bBash\b' | grep -E '\bWrite\b' | grep -E '\bEdit\b' | head -n1)"
RULE_SET=""
for t in "${CANDIDATES[@]}"; do
  printf '%s' "$RULE_TOOL_LINE" | grep -qE "\\b$t\\b" && RULE_SET="$RULE_SET${RULE_SET:+,}$t"
done
check "LS3: the tools that make the hook append are exactly the rule's trio" "${RULE_SET:-<rule-line-missing>}" "$HOOK_SET"
case_end

case_begin "LS4-json-key" "rules/shell-commands.md"
RULE_KEY="$(section_text "$RULES_FILE" | grep -oE '`dispatch_directive`' | head -n1 | tr -d '`')"
check "LS4: the only key the hook adds to a JSON prompt is the rule's key" "${RULE_KEY:-<rule-key-missing>}" \
  "$(sdp_probe '(() => { const o = JSON.parse(P); return Object.keys(o).filter((k) => !(k in JSON.parse(inp.tool_input.prompt))).join(","); })()' \
    '({tool_name: "Agent", tool_input: {subagent_type: "general-purpose", prompt: JSON.stringify({topic: "t"})}})')"
case_end

finish
