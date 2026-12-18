#!/usr/bin/env bash
# tests/agents/feature-3275-named-writer-agents.sh
# Tests: agents/test-writer.md, agents/code-writer.md, skills/write-tests/SKILL.md, skills/write-code/SKILL.md
# Tags: TL1, static, prompt, agents, named-agent, dispatch, write-tests, write-code, scope:issue-specific, pwsh-not-required
# #3275 commit 7: the fixed directives of WT-7 (write-tests) and WCD-4 (write-code) move into the
# named agents test-writer and code-writer. Each agent Reads rules/test.md, rules/coding.md and
# rules/shell-commands.md itself, stays within the prompt WARN (100 lines), and the two SKILL.md
# dispatch steps name the agent instead of repeating the directives.
#
# TL3 gap: whether a live named agent receives auto-injected rules and actually performs the Reads.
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
TW="$R/agents/test-writer.md"
CW="$R/agents/code-writer.md"
CANON_TOKEN='counting every blocked or rejected command'
ck() { if [[ "$2" == "$3" ]]; then pass "$1"; else fail "$1" "want=$(printf '%q' "$2") got=$(printf '%q' "${3:0:300}")"; fi; }
has() { if grep -q -F -e "$2" "$1" 2>/dev/null; then printf yes; else printf no; fi; }
hasE() { if grep -q -E -e "$2" "$1" 2>/dev/null; then printf yes; else printf no; fi; }
yn() { if "$@"; then printf yes; else printf no; fi; }
lines_of() { if [[ -f "$1" ]]; then awk 'END{print NR}' "$1"; else printf missing; fi; }
# fm_value <file> <key> — the value of <key>: in the leading --- frontmatter (empty when absent).
fm_value() { awk -v k="$2" 'NR == 1 && $0 != "---" { exit } /^---$/ { n++; if (n == 2) exit; next } n == 1 && index($0, k ":") == 1 { sub("^" k ":[[:space:]]*", ""); print; exit }' "$1" 2>/dev/null || true; }
# read_line <file> <rule-path> <ere> — "yes" when one line names <rule-path>, says Read, and matches <ere>.
read_line() { if grep -F -e "$2" "$1" 2>/dev/null | grep -i -E -e 'read' | grep -q -i -E -e "$3"; then printf yes; else printf no; fi; }
# step_block <file> <anchor-ere> — the step from its anchor line up to the next numbered step or heading.
step_block() { awk -v a="$2" '$0 ~ a { on = 1; print; next } on && /^(WT|WCD)-[0-9]+\. |^## / { exit } on { print }' "$1" 2>/dev/null || true; }

# check_shape <agent> — frontmatter, write tools (so the canonical-line duty still holds), size.
check_shape() {
  local f="$R/agents/$1.md" tools n
  ck "agents/$1.md exists" "yes" "$(yn test -s "$f")"
  ck "agents/$1.md frontmatter name is $1" "$1" "$(fm_value "$f" name)"
  ck "agents/$1.md has a description" "yes" "$(yn test -n "$(fm_value "$f" description)")"
  tools="$(fm_value "$f" tools)"
  for t in Read Bash Write Edit; do
    ck "agents/$1.md tools include $t" "yes" "$(printf '%s' "$tools" | grep -qE -- "\\b$t\\b" && printf yes || printf no)"
  done
  n="$(lines_of "$f")"
  ck "agents/$1.md is at most 100 lines (got $n)" "yes" "$([[ "$n" != missing ]] && [[ "$n" -le 100 ]] && printf yes || printf no)"
}

# check_reads <agent> — the three Reads of the plan, plus the per-language and escalation Reads.
check_reads() {
  local f="$R/agents/$1.md"
  ck "$1 Reads rules/test.md" "yes" "$(read_line "$f" 'rules/test.md' '.')"
  ck "$1 Reads rules/coding.md" "yes" "$(read_line "$f" 'rules/coding.md' '.')"
  ck "$1 Reads rules/shell-commands.md before the first Bash command and before writing a file" "yes" \
    "$(read_line "$f" 'rules/shell-commands.md' 'before the first Bash command.*before writing a file')"
  ck "$1 Reads rules/coding/<lang>.md for each language present" "yes" "$(has "$f" 'rules/coding/<lang>.md')"
  ck "$1 Reads rules/user-escalation.md before a system-state-changing command" "yes" \
    "$(read_line "$f" 'rules/user-escalation.md' 'system-state-changing')"
  ck "$1 does not copy the canonical line (the dispatch prompt carries it; CPR-SSOT)" "no" "$(has "$f" "$CANON_TOKEN")"
  ck "$1 forbids presenting diffs or waiting for confirmation" "yes" "$(hasE "$f" '[Dd]o not present diffs|[Nn]o diffs')"
}

# check_dispatch <skill-rel> <anchor-ere> <agent> — the SKILL.md step names the agent, keeps the
# model slot and the canonical-line duty, and drops the directives the agent now owns.
check_dispatch() {
  local blk
  blk="$(step_block "$R/$1" "$2")"
  ck "$1 dispatch step exists (precondition)" "yes" "$(yn test -n "$blk")"
  ck "$1 dispatch step names subagent_type $3" "yes" \
    "$(printf '%s\n' "$blk" | grep -qE -- "subagent_type:[[:space:]]*\"?$3\"?([^a-z0-9-]|$)" && printf yes || printf no)"
  ck "$1 dispatch step keeps the model slot" "yes" "$(printf '%s\n' "$blk" | grep -qF -- 'model:' && printf yes || printf no)"
  ck "$1 dispatch step still points at the Subagent Dispatch Prompts canonical line" "yes" \
    "$(printf '%s\n' "$blk" | grep -qF -- 'Subagent Dispatch Prompts' && printf yes || printf no)"
  ck "$1 dispatch step no longer repeats the shell-commands Read directive" "no" \
    "$(printf '%s\n' "$blk" | grep -qE -- 'Read `rules/shell-commands\.md` before the first Bash command' && printf yes || printf no)"
  ck "$1 dispatch step no longer repeats the user-escalation Read directive" "no" \
    "$(printf '%s\n' "$blk" | grep -qF -- 'Read `rules/user-escalation.md`' && printf yes || printf no)"
  ck "$1 dispatch step no longer says general-purpose dispatch" "no" \
    "$(printf '%s\n' "$blk" | grep -qF -- 'general-purpose dispatch' && printf yes || printf no)"
}

case_begin "test-writer-definition-shape" "agents/test-writer.md"
check_shape test-writer
case_end

case_begin "code-writer-definition-shape" "agents/code-writer.md"
check_shape code-writer
case_end

case_begin "test-writer-reads-three-rules" "agents/test-writer.md"
check_reads test-writer
case_end

case_begin "code-writer-reads-three-rules" "agents/code-writer.md"
check_reads code-writer
case_end

case_begin "test-writer-carries-wt7-policies" "agents/test-writer.md"
ck "test-writer edits only test files, never source code" "yes" "$(hasE "$TW" 'never modify source code|only test files')"
ck "test-writer applies the A-layer essence of skills/write-code/SKILL.md to Bash/PowerShell/JSON/YAML tests" "yes" "$(has "$TW" 'A-layer language essence')"
ck "test-writer runs tests with a timeout" "yes" "$(hasE "$TW" '[Tt]imeout')"
case_end

case_begin "code-writer-carries-wcd4-policies" "agents/code-writer.md"
ck "code-writer Reads rules/coding.md before the first Edit" "yes" "$(read_line "$CW" 'rules/coding.md' 'before the first Edit')"
ck "code-writer Reads rules/architecture-principles.md before a guard, gate, or check" "yes" "$(read_line "$CW" 'rules/architecture-principles.md' 'guard')"
ck "code-writer Reads rules/ops.md before a destructive or system-state-changing command" "yes" "$(read_line "$CW" 'rules/ops.md' 'destructive')"
ck "code-writer keeps the lint-tool absence notice" "yes" "$(has "$CW" 'check skipped')"
ck "code-writer caps self-repair at 3 iterations" "yes" "$(hasE "$CW" '[Ss]elf-repair.*3')"
ck "code-writer reports scope expansion in the final summary" "yes" "$(hasE "$CW" '[Ss]cope.expansion')"
case_end

# bys_line <file> <ere> <after> — the number of the first line of "## Before you start" that comes after
# line <after> and matches <ere> (case-insensitive); 0 when there is none.
bys_line() {
  awk -v re="$2" -v after="$3" '
    /^## / { on = ($0 == "## Before you start"); next }
    on && NR > after && tolower($0) ~ re { print NR; found = 1; exit }
    END { if (!found) print 0 }' "$1"
}

# check_first_turn <agent> — the path root, then the unconditional Reads, then the conditional ones.
check_first_turn() {
  local f="$R/agents/$1.md" marker esc n p seen=" "
  n="$(bys_line "$f" 'agents root.*(working directory|cwd)|(working directory|cwd).*agents root' 0)"
  ck "$1 resolves rules/ and skills/ paths against the agents root, not the working directory" "yes" "$(yn test "$n" -gt 0)"
  marker="$(bys_line "$f" 'even for a one-line|header-only' 0)"
  ck "$1 states the first Reads hold even for a one-line or header-only edit" "yes" "$(yn test "$marker" -gt 0)"
  esc="$(bys_line "$f" 'rules/user-escalation[.]md' 0)"
  for p in 'rules/shell-commands[.]md' 'rules/coding[.]md' 'rules/coding/<lang>[.]md' 'rules/test[.]md'; do
    n="$(bys_line "$f" "$p" "$marker")"
    ck "$1 lists $p between the unconditional marker and the first conditional Read" "yes" \
      "$([[ "$marker" -gt 0 && "$n" -gt 0 && "$n" -lt "$esc" ]] && printf yes || printf no)"
    ck "$1 gives $p a line of its own" "no" "$([[ "$n" -eq 0 || "$seen" == *" $n "* ]] && printf yes || printf no)"
    seen+="$n "
  done
  for p in 'python[.]md' 'nodejs[.]md'; do
    n="$(bys_line "$f" "$p" "$marker")"
    ck "$1 maps a language to $p inside the unconditional list" "yes" \
      "$([[ "$marker" -gt 0 && "$n" -gt 0 && "$n" -lt "$esc" ]] && printf yes || printf no)"
  done
}

case_begin "test-writer-first-turn-reads-unconditional" "agents/test-writer.md"
check_first_turn test-writer
case_end

case_begin "code-writer-first-turn-reads-unconditional" "agents/code-writer.md"
check_first_turn code-writer
UNCOND="$(bys_line "$CW" 'even for a one-line|header-only' 0)"
LAST_READ="$(bys_line "$CW" 'rules/test[.]md' "$UNCOND")"
for p in 'rules/architecture-principles[.]md' 'rules/ops[.]md'; do
  ck "code-writer keeps $p conditional, after the unconditional list" "yes" \
    "$([[ "$UNCOND" -gt 0 && "$LAST_READ" -gt 0 && "$(bys_line "$CW" "$p" 0)" -gt "$LAST_READ" ]] && printf yes || printf no)"
done
case_end

case_begin "write-tests-dispatches-test-writer" "skills/write-tests/SKILL.md"
check_dispatch skills/write-tests/SKILL.md '^WT-7\. ' test-writer
case_end

case_begin "write-code-dispatches-code-writer" "skills/write-code/SKILL.md"
check_dispatch skills/write-code/SKILL.md '^WCD-4\. ' code-writer
case_end

echo ""
echo "Results: $PASS passed, $FAIL failed, $SKIP skipped"
[[ "$FAIL" -eq 0 ]]
