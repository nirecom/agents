#!/usr/bin/env bash
# Tests: hooks/stop-confirm-plan-guard.js
# Tags: stop-guard, hook, sentinel, layer2, workflow, confirm, scope:issue-specific
# Layer 2 (#842): a CONFIRM_<STAGE> in the LATEST assistant turn needs a stage-valid follow-up
# after it (intent -> make-outline-plan, outline -> make-detail-plan, detail -> write-tests or
# WORKFLOW_BRANCHING_COMPLETE), else decision:block + exit 2. An echo whose tool call was refused
# asks for nothing. With no workflow state no approval is awaited (only Layer 2 blocks) and L2i, a #3314 regression, is a first approval.

# TL3 gap (what this test does NOT catch):
# - stop-confirm-plan-guard.js firing as a real Claude Code Stop hook in a live session
# Closest-to-action mitigation: WORKFLOW_USER_VERIFIED preflight via
# bin/check-verification-gate.sh category: hook-registration
set -uo pipefail

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# shellcheck source=lib/harness.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"
HOOK="$(np "$SCRIPT_CHECKOUT_ROOT/hooks/stop-confirm-plan-guard.js")"

SG2_TMP="$(make_tmp)"
readonly SG2_TMP
trap 'rm -rf "$SG2_TMP"' EXIT
export WORKFLOW_STATE_DIR="$SG2_TMP/workflow-state" WORKFLOW_PLANS_DIR="$SG2_TMP/plans"
mkdir -p "$WORKFLOW_STATE_DIR" "$WORKFLOW_PLANS_DIR" "$SG2_TMP/cfg" "$SG2_TMP/no-transcripts"
WORKFLOW_STATE_DIR="$(np "$WORKFLOW_STATE_DIR")"
WORKFLOW_PLANS_DIR="$(np "$WORKFLOW_PLANS_DIR")"
export AGENTS_MAIN_ROOT="$(np "$SG2_TMP/cfg")"
CLAUDE_TRANSCRIPT_BASE_DIR="$(np "$SG2_TMP/no-transcripts")"
export CLAUDE_TRANSCRIPT_BASE_DIR CONV_LANG=english
unset CONFIRM_INTENT CONFIRM_OUTLINE CONFIRM_DETAIL CLAUDE_CODE_SESSION_ID 2>/dev/null || true
cd "$SG2_TMP" || exit 1

SID="sg2-test-$$"
PLANS_FWD="${WORKFLOW_PLANS_DIR//\\//}"

# user <content-json> / assistant <content-json> — one transcript entry.
user() { printf '{"type":"user","message":{"role":"user","content":%s}}\n' "$1"; }
assistant() { printf '{"type":"assistant","message":{"role":"assistant","content":%s}}\n' "$1"; }

# expect <pass|block> <label> <transcript-text> [reason-substring] — runs the hook on that transcript.
N=0
expect() {
  local want="$1" label="$2" text="$3" needle="${4:-}" tpath out rc=0
  N=$((N + 1))
  tpath="$(np "$SG2_TMP/t$N.jsonl")"
  printf '%s\n' "$text" > "$tpath"
  out="$(printf '{"session_id":"%s","transcript_path":"%s"}' "$SID" "$tpath" | run_with_timeout 60 node "$HOOK" 2>&1)" || rc=$?
  if [[ "$want" == "pass" ]]; then
    if [[ "$rc" -eq 0 && -z "$out" ]]; then pass "$label"; else fail "$label" "want exit 0 and no output, got rc=$rc out=$out"; fi
  elif [[ "$rc" -eq 2 && "$out" == *'"decision":"block"'* && "$out" == *"Layer 2/follow-up"* && "$out" == *"$needle"* ]]; then
    pass "$label"
  else
    fail "$label" "want a Layer 2 block naming '$needle', got rc=$rc out=$out"
  fi
}

# bash_item <command-json-string> [id] / skill_item <name> — one tool_use content item.
bash_item() { printf '{"type":"tool_use","id":"%s","name":"Bash","input":{"command":"%s"}}' "${2:-b1}" "$1"; }
skill_item() { printf '{"type":"tool_use","id":"s1","name":"Skill","input":{"skill":"%s"}}' "$1"; }
confirm_item() { bash_item "echo \\\"<<WORKFLOW_CONFIRM_$1: approach A>>\\\"" e1; }
BRANCHING="$(bash_item 'echo \"<<WORKFLOW_BRANCHING_COMPLETE: worktree: /tmp/wt>>\"' b2)"
TEXT='{"type":"text","text":"Some narration."}'
GO="$(user '"go"')"
turn() { printf '%s\n%s\n' "$GO" "$(assistant "[$1]")"; }
# result <is_error> — the tool result of the confirm echo (id e1).
result() { user "[{\"type\":\"tool_result\",\"tool_use_id\":\"e1\",\"is_error\":$1,\"content\":\"fixture\"}]"; }

echo "=== a stage-valid follow-up after the echo passes ==="
expect pass "L2a CONFIRM_INTENT + make-outline-plan" "$(turn "$(confirm_item INTENT),$(skill_item make-outline-plan)")"
expect pass "L2p CONFIRM_OUTLINE + make-detail-plan" "$(turn "$(confirm_item OUTLINE),$(skill_item make-detail-plan)")"
expect pass "L2o CONFIRM_DETAIL + write-tests" "$(turn "$(confirm_item DETAIL),$(skill_item write-tests)")"
expect pass "L2c CONFIRM_DETAIL + WORKFLOW_BRANCHING_COMPLETE" "$(turn "$(confirm_item DETAIL),$BRANCHING")"

echo "=== no follow-up after the echo blocks, naming the next skill ==="
expect block "L2b CONFIRM_INTENT with a Skill before it only" "$(turn "$(skill_item clarify-intent),$(confirm_item INTENT)")" make-outline-plan
expect block "L2i CONFIRM_INTENT + a glossary check re-run at the first approval" "$(turn "$(confirm_item INTENT),$(bash_item 'node bin/check-glossary-provenance --staged')")" make-outline-plan
expect block "L2d branching-complete before CONFIRM_DETAIL only" "$(turn "$BRANCHING,$(confirm_item DETAIL)")" write-tests
expect block "L2e CONFIRM_OUTLINE alone" "$(turn "$(confirm_item OUTLINE)")" make-detail-plan
expect block "L2w CONFIRM_OUTLINE + the skill of another stage" "$(turn "$(confirm_item OUTLINE),$(skill_item write-tests)")" make-detail-plan

echo "=== a refused echo asks for nothing, an allowed one does ==="
expect pass "E1 the echo's tool result is an error" "$(turn "$(confirm_item OUTLINE)")
$(result true)"
expect block "E2 the echo's tool result is ok" "$(turn "$(confirm_item OUTLINE)")
$(result false)" make-detail-plan

echo "=== Layer 2 stays quiet without an echo in the latest turn ==="
expect pass "L2f no CONFIRM sentinel" "$(turn "$TEXT,$(bash_item 'ls -la'),$(skill_item make-outline-plan)")"
expect pass "L2g CONFIRM in a past turn only" "$(turn "$(confirm_item INTENT)")
$(user '"next"')
$(assistant "[$TEXT]")"
# Layer 1 (path-leak block) is retired (#2513): a plans-dir path in the reply is not refused.
expect pass "L1-reg a plans-dir path in the reply" "$(turn "{\"type\":\"text\",\"text\":\"See plan at $PLANS_FWD/$SID-intent.md\"}")"

echo ""
echo "Results: $PASS passed, $FAIL failed"
[[ "$FAIL" -eq 0 ]]
