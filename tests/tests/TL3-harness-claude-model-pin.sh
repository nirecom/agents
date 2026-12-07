#!/usr/bin/env bash
# Tests: tests/lib/tl3-claude.sh
# Tags: TL3, layer:TL3, run-e2e, tl3-support, model-routing, stream-json, scope:common, test-lang-exception:e2e
# Real-host check that tl3_claude decides the model a TL3 `claude -p` run starts on (#3243 S9 b): the
# init record of three real runs carries the asked-for alias — the default (haiku), an explicit
# --model sonnet, and the default again while the parent exports ANTHROPIC_MODEL=opus and the subagent
# model override pair, which tl3_claude must strip. The TL2 twin is tests/tests/tl3-claude-helper.sh.
set -uo pipefail
# TL3 gap (what this test does NOT catch):
# - a subagent started inside the run (--subagent) choosing its own model; only the top-level init is read
# - a CLI that stops writing the init record (the reader then refuses, and this file fails loudly)
# Closest-to-action mitigation: tests/tests/tl3-launch-model-guard.js keeps every TL3 launch on the helper.

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"

# --- skip gates (rules/test/claude-e2e.md acceptance criteria) ----------------
[ -x "$SCRIPT_CHECKOUT_ROOT/bin/get-config-var" ] || { echo "SKIP: bin/get-config-var not executable" >&2; exit 77; }
"$SCRIPT_CHECKOUT_ROOT/bin/get-config-var" --is-off RUN_TL3 off && { echo "SKIP: requires RUN_TL3=on in .env" >&2; exit 77; }
command -v claude >/dev/null 2>&1 || { echo "SKIP: claude CLI not found" >&2; exit 77; }

# shellcheck source=../lib/harness.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"

# Dual-pin per rules/test/fixture-isolation.md, before any hook or bin call.
BASE="$(make_tmp)"; readonly BASE
trap 'rm -rf "$BASE"' EXIT
mkdir -p "$BASE/workflow-state" "$BASE/plans" "$BASE/no-transcripts"
export WORKFLOW_STATE_DIR="$BASE/workflow-state" WORKFLOW_PLANS_DIR="$BASE/plans"
export CLAUDE_TRANSCRIPT_BASE_DIR="$BASE/no-transcripts"
unset CLAUDE_CODE_SESSION_ID CLAUDECODE TL3_MODEL 2>/dev/null || true
WORKFLOW_STATE_DIR="$(np "$WORKFLOW_STATE_DIR")"
WORKFLOW_PLANS_DIR="$(np "$WORKFLOW_PLANS_DIR")"

# Sourced after the pins; TL3_MODEL is unset above, so the default the helper resolves is haiku.
if [ ! -f "$SCRIPT_CHECKOUT_ROOT/tests/lib/tl3-claude.sh" ]; then
  fail "helper present" "tests/lib/tl3-claude.sh not implemented yet"
  echo "Results: $PASS passed, $FAIL failed"
  exit 1
fi
# shellcheck source=../lib/tl3-claude.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/tl3-claude.sh"

READER="$(np "$SCRIPT_CHECKOUT_ROOT/tests/lib/tl3-turn-transcript.js")"
REPO="$BASE/repo"
mkdir -p "$REPO/.claude"
printf '{}\n' >"$REPO/.claude/settings.json"
cd "$REPO" || exit 1

# init_model_of <out-file> — the lower-cased init-record model of a stream-json run, or "<none>".
init_model_of() {
  local m
  m="$(node "$READER" --init-model "$(np "$1")" 2>/dev/null)" || m="<none>"
  printf '%s' "$m" | tr '[:upper:]' '[:lower:]'
}

# assert_model_has <label> <out-file> <alias> <rc> — the run exited 0 and its init model names <alias>.
assert_model_has() {
  local got
  if [ "$4" -eq 0 ]; then pass "$1: claude -p exited 0"; else fail "$1" "claude -p exited $4 (stderr: $(head -c 300 "${2%.jsonl}.err" 2>/dev/null))"; fi
  got="$(init_model_of "$2")"
  case "$got" in
    *"$3"*) pass "$1: init model $got names $3" ;;
    *) fail "$1" "init model $got does not name $3 (stdout head: $(head -c 300 "$2" 2>/dev/null))" ;;
  esac
}

PROMPT="Reply with the single word OK."

case_begin "default-run-starts-on-haiku" "tests/lib/tl3-claude.sh"
tl3_claude -- -p "$PROMPT" --session-id 3243a0de-0000-4000-8000-000000000001 \
  --output-format stream-json --verbose >"$BASE/run-default.jsonl" 2>"$BASE/run-default.err"
assert_model_has "default" "$BASE/run-default.jsonl" haiku "$?"
case_end

case_begin "explicit-model-run-starts-on-sonnet" "tests/lib/tl3-claude.sh"
tl3_claude --model sonnet -- -p "$PROMPT" --session-id 3243a0de-0000-4000-8000-000000000002 \
  --output-format stream-json --verbose >"$BASE/run-sonnet.jsonl" 2>"$BASE/run-sonnet.err"
assert_model_has "--model sonnet" "$BASE/run-sonnet.jsonl" sonnet "$?"
case_end

case_begin "parent-model-env-does-not-reach-the-run" "tests/lib/tl3-claude.sh"
(
  export ANTHROPIC_MODEL=opus CLAUDE_CODE_SUBAGENT_MODEL=opus CLAUDE_CODE_SUBAGENT_MODEL_FORCE=1
  tl3_claude -- -p "$PROMPT" --session-id 3243a0de-0000-4000-8000-000000000003 \
    --output-format stream-json --verbose
) >"$BASE/run-parent-env.jsonl" 2>"$BASE/run-parent-env.err"
assert_model_has "parent ANTHROPIC_MODEL=opus" "$BASE/run-parent-env.jsonl" haiku "$?"
case_end

echo ""
echo "Results: $PASS passed, $FAIL failed"
[[ "$FAIL" -eq 0 ]]
