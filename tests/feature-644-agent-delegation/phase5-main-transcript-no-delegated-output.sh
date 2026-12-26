#!/usr/bin/env bash
# phase5-main-transcript-no-delegated-output.sh — GATED until Phase 5 (E2E)
# Tests: skills/deep-research/SKILL.md, agents/web-researcher.md
# Tags: TL3, deep-research, web-researcher, agent-delegation, scope:issue-specific
# Verifies that delegated worker output does not leak into the main transcript.
# Launches through tl3_claude (tests/lib/tl3-claude.sh) per rules/test/claude-e2e.md.
: "${FEATURE_644_PHASE:=0}"
if [ "$FEATURE_644_PHASE" -lt 5 ]; then
  echo "SKIP: requires FEATURE_644_PHASE>=5 (currently $FEATURE_644_PHASE)" >&2; exit 77
fi

# Resolve repo root early so we can read .env via bin/get-config-var.
SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"

# Skip unless RUN_TL3 is enabled in .env (Anthropic-billable).
[ -x "$SCRIPT_CHECKOUT_ROOT/bin/get-config-var" ] || { echo "SKIP: $SCRIPT_CHECKOUT_ROOT/bin/get-config-var not found or not executable" >&2; exit 77; }
if "$SCRIPT_CHECKOUT_ROOT/bin/get-config-var" --is-off RUN_TL3 off; then
  echo "SKIP: requires RUN_TL3=on in .env" >&2; exit 77
fi

# Also skip if claude CLI not available
if ! command -v claude >/dev/null 2>&1; then
  echo "SKIP: claude CLI not found" >&2; exit 77
fi

set -uo pipefail

FIXTURE_DIR="$(mktemp -d)"
if command -v cygpath >/dev/null 2>&1; then FIXTURE_DIR="$(cygpath -m "$FIXTURE_DIR")"; fi
trap 'rm -rf "$FIXTURE_DIR"' EXIT

PASS=0; FAIL=0
pass() { echo "PASS: $1"; PASS=$((PASS+1)); }
fail() { echo "FAIL: $1"; FAIL=$((FAIL+1)); }

# Minimal settings.json per claude-e2e.md
cat > "$FIXTURE_DIR/settings.json" <<'EOF'
{ "hooks": {} }
EOF

# The run starts in the fixture: the skill and the agent it delegates to come from its .claude, and the worker's
# report goes to its plans dir. No Bash, so the skill's workflow step cannot be recorded anywhere.
export WORKFLOW_STATE_DIR="$FIXTURE_DIR/state" WORKFLOW_PLANS_DIR="$FIXTURE_DIR/plans"
mkdir -p "$WORKFLOW_STATE_DIR" "$WORKFLOW_PLANS_DIR" "$FIXTURE_DIR/.claude/agents"
cp "$SCRIPT_CHECKOUT_ROOT/agents/web-researcher.md" "$FIXTURE_DIR/.claude/agents/"
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/tl3-claude.sh" || { fail "tests/lib/tl3-claude.sh did not load"; exit 1; }

# Run a simple /deep-research invocation against a benign public topic
RESPONSE_FILE="$FIXTURE_DIR/response.jsonl"
TOOLS="Skill,Agent,Read,Write,WebSearch,WebFetch"
RC=0
( cd "$FIXTURE_DIR" && tl3_claude --timeout 420 --project-skill deep-research --tools "$TOOLS" -- \
    -p "Run a very brief /deep-research about the word 'hello'. PLANS_DIR is $WORKFLOW_PLANS_DIR" \
    --output-format stream-json --verbose --allowedTools "$TOOLS" \
    --settings "$FIXTURE_DIR/settings.json" > "$RESPONSE_FILE" 2> "$FIXTURE_DIR/stderr.txt" ) || RC=$?
if tl3_launch_failed "$RC"; then
  fail "the launch helper refused or failed (rc=$RC): $(cat "$FIXTURE_DIR/stderr.txt")"; exit 1
fi
if [ "$RC" -ne 0 ]; then
  echo "SKIP: claude -p invocation failed or timed out (rc=$RC)" >&2; exit 77
fi

if [ ! -s "$RESPONSE_FILE" ]; then
  echo "SKIP: empty response" >&2; exit 77
fi

# A worker's records carry parent_tool_use_id; the main transcript's have it null.
MAIN='select(.type=="assistant" and .parent_tool_use_id==null) | .message.content[]?'
MAIN_TEXT=$(jq -r "$MAIN | select(.type==\"text\") | .text" "$RESPONSE_FILE" 2>/dev/null || true)

# Without a delegated search there is no worker output that could leak.
SEARCHES=$(jq -r 'select(.type=="assistant" and .parent_tool_use_id!=null) | .message.content[]? | select(.type=="tool_use" and .name=="WebSearch") | .name' "$RESPONSE_FILE" 2>/dev/null | grep -c . || true)
if [ "$SEARCHES" -ge 1 ]; then
  pass "a delegated worker ran WebSearch ($SEARCHES call(s))"
else
  fail "no delegated worker ran WebSearch; main tool calls: $(jq -r "$MAIN | select(.type==\"tool_use\") | .name" "$RESPONSE_FILE" 2>/dev/null | tr '\n' ' ')"
fi

if [ -z "$MAIN_TEXT" ]; then
  # A recorded violation must not be hidden behind the skip.
  if [ "$FAIL" -gt 0 ]; then echo "Results: PASS=$PASS FAIL=$FAIL"; exit 1; fi
  echo "SKIP: could not parse assistant messages from response" >&2; exit 77
fi

# Assert that verbose WebSearch raw result URLs are NOT in the main transcript
# (They should stay in the worker/subagent context)
if echo "$MAIN_TEXT" | grep -qE 'https?://[^ ]{50,}'; then
  fail "main transcript contains raw URLs (verbose WebSearch results leaked)"
else
  pass "no verbose URL dump in main transcript"
fi

echo "Results: PASS=$PASS FAIL=$FAIL"
[ "$FAIL" -eq 0 ] && exit 0 || exit 1
