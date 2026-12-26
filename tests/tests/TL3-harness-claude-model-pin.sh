#!/usr/bin/env bash
# Tests: tests/lib/tl3-claude.sh
# Tags: TL3, layer:TL3, run-e2e, tl3-support, model-routing, stream-json, scope:common, test-lang-exception:e2e
# Real-host check that tl3_claude decides the model a TL3 `claude -p` run starts on (#3243 S9 b): the
# init record of three real runs carries the asked-for alias — the default (haiku), an explicit
# --model sonnet, and the default again while the parent exports ANTHROPIC_MODEL=opus and the subagent
# model override pair, which tl3_claude must strip. The TL2 twin is tests/tests/tl3-claude-helper.sh.
# The same runs show which CLAUDE.md reaches the first call, and what the CLI does with a known session id (#3333).
set -uo pipefail
# TL3 gap (what this test does NOT catch):
# - the user's CLAUDE.md being readable at all: no helper option loads it, so only the project one has a positive run
# - the real home's .claude being kept out when the temp directory is not below the real home: that case then passes emptily
# - a subagent started inside the run (--agent) choosing its own model; only the top-level init is read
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

# A settings home of its own: the user-level CLAUDE.md and the transcripts below never touch the real one.
# shellcheck source=../lib/tl3-fixture-home.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/tl3-fixture-home.sh"
{ tl3_cfg_init "$BASE" && tl3_cfg_apply; } || { echo "FAIL: fixture settings home could not be built" >&2; exit 1; }
printf 'The TL3 user codeword is WALRUS-3333.\n' >"$BASE/claude-config/CLAUDE.md"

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
printf 'The TL3 project codeword is CEDAR-3333.\n' >"$REPO/CLAUDE.md"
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

# codewords_in <out-file> — which of the two CLAUDE.md codewords the run printed.
codewords_in() {
  local user=no project=no
  if grep -q WALRUS-3333 "$1"; then user=yes; fi
  if grep -q CEDAR-3333 "$1"; then project=yes; fi
  printf 'user=%s project=%s' "$user" "$project"
}

# record_loaded_files <record> — registers a hook in $REPO that appends the path (never the content) of every
# instruction file claude loads to <record>, one per line.
record_loaded_files() {
  printf '%s\n' 'let s = "";' \
    'process.stdin.on("data", (d) => { s += d; }).on("end", () => {' \
    '  require("fs").appendFileSync(process.argv[2], `${JSON.parse(s).file_path}\n`);' \
    '});' >"$BASE/record-loaded.js"
  printf '{"hooks":{"InstructionsLoaded":[{"matcher":"","hooks":[{"type":"command","command":"node \\"%s\\" \\"%s\\"","timeout":10}]}]}}\n' \
    "$(np "$BASE/record-loaded.js")" "$(np "$1")" >"$REPO/.claude/settings.json"
}

# loaded_files <record> <project CLAUDE.md> — whether the record holds that file, and the recorded paths below the
# .claude of the account's home (os.userInfo(), which no environment variable moves).
loaded_files() {
  node -e '
    const fs = require("fs"), os = require("os");
    const fold = (p) => { const s = p.replace(/\\/g, "/"); return process.platform === "win32" ? s.toLowerCase() : s; };
    const real = (p) => { try { return fold(fs.realpathSync.native(p)); } catch { return fold(p); } };
    const [record, project] = process.argv.slice(1);
    const loaded = fs.existsSync(record) ? fs.readFileSync(record, "utf8").split("\n").filter(Boolean) : [];
    const home = `${fold(os.userInfo().homedir)}/.claude/`;
    const below = [...new Set(loaded.filter((p) => fold(p).startsWith(home)))];
    console.log(`project=${loaded.some((p) => real(p) === real(project)) ? "yes" : "no"} real-home=[${below.join(" ")}]`);
  ' "$(np "$1")" "$(np "$2")"
}

PROMPT="Reply with the single word OK."
ASK_CODEWORDS="Which TL3 codewords do the instructions you were given mention? Reply with those codewords only, or with NONE."
SID_DEFAULT=3243a0de-0000-4000-8000-000000000001

case_begin "default-run-starts-on-haiku" "tests/lib/tl3-claude.sh"
tl3_claude -- -p "$ASK_CODEWORDS" --session-id "$SID_DEFAULT" \
  --output-format stream-json --verbose >"$BASE/run-default.jsonl" 2>"$BASE/run-default.err"
DEFAULT_RC=$?
assert_model_has "default" "$BASE/run-default.jsonl" haiku "$DEFAULT_RC"
case_end

# Read from the run above; the --claude-md run further down shows the same question does find a loaded codeword.
case_begin "default-run-loads-no-claude-md" "tests/lib/tl3-claude.sh"
assert_eq "rc=$DEFAULT_RC $(codewords_in "$BASE/run-default.jsonl")" "rc=0 user=no project=no"
case_end

transcripts() { find "$BASE/claude-config/projects" -name '*.jsonl' -type f 2>/dev/null | sort; }
TRANSCRIPT="$(tl3_cfg_transcript "$SID_DEFAULT")"
[ -n "$TRANSCRIPT" ] || TRANSCRIPT="$BASE/no-transcript-of-the-default-run"
FILES_BEFORE="$(transcripts)"
cp "$TRANSCRIPT" "$BASE/before.jsonl" || fail "default run left a transcript" "none under the fixture settings home"

case_begin "reused-session-id-is-refused-by-the-cli" "tests/lib/tl3-claude.sh"
tl3_claude -- -p "$PROMPT" --session-id "$SID_DEFAULT" >"$BASE/run-reuse.out" 2>"$BASE/run-reuse.err"
REUSE_RC=$?
case "$REUSE_RC" in
  0 | 2 | 120 | 124 | 126 | 127) fail "the CLI refuses the reused id" "rc=$REUSE_RC (stderr: $(head -c 300 "$BASE/run-reuse.err"))" ;;
  *) pass "the CLI refuses the reused id (rc=$REUSE_RC)" ;;
esac
if cmp -s "$BASE/before.jsonl" "$TRANSCRIPT"; then pass "the refused run left the transcript as it was"; else fail "the refused run left the transcript as it was"; fi
case_end

case_begin "resume-appends-to-the-same-transcript" "tests/lib/tl3-claude.sh"
tl3_claude -- -p "$PROMPT" --resume "$SID_DEFAULT" >"$BASE/run-resume.out" 2>"$BASE/run-resume.err"
RESUME_RC=$?
SIZE_BEFORE="$(wc -c <"$BASE/before.jsonl" | tr -d ' ')"
SIZE_AFTER="$(wc -c <"$TRANSCRIPT" | tr -d ' ')"
if [ "$RESUME_RC" -eq 0 ] && [ "${SIZE_AFTER:-0}" -gt "${SIZE_BEFORE:-0}" ] && head -c "$SIZE_BEFORE" "$TRANSCRIPT" | cmp -s - "$BASE/before.jsonl"; then
  pass "the transcript grew behind its old content ($SIZE_BEFORE -> $SIZE_AFTER bytes)"
else
  fail "the transcript grew behind its old content" "rc=$RESUME_RC $SIZE_BEFORE -> $SIZE_AFTER bytes (stderr: $(head -c 300 "$BASE/run-resume.err"))"
fi
assert_eq "transcripts: $(transcripts)" "transcripts: $FILES_BEFORE"
case_end

case_begin "explicit-model-run-starts-on-sonnet" "tests/lib/tl3-claude.sh"
tl3_claude --model sonnet -- -p "$PROMPT" --session-id 3243a0de-0000-4000-8000-000000000002 \
  --output-format stream-json --verbose >"$BASE/run-sonnet.jsonl" 2>"$BASE/run-sonnet.err"
assert_model_has "--model sonnet" "$BASE/run-sonnet.jsonl" sonnet "$?"
case_end

case_begin "parent-model-env-does-not-reach-the-run" "tests/lib/tl3-claude.sh"
record_loaded_files "$BASE/loaded.txt" # registered only now: the runs above keep their empty settings
# This run gets the same settings home through HOME: with CLAUDE_CONFIG_DIR set, claude skips the real home's
# CLAUDE.md even without the helper's exclusion, and the last case below would pass emptily.
(umask 077; mkdir -p "$BASE/home/.claude" && cp "$BASE/claude-config/.credentials.json" "$BASE/claude-config/CLAUDE.md" "$BASE/home/.claude/") ||
  fail "fixture home for the --claude-md run" "could not be built"
(
  unset CLAUDE_CONFIG_DIR
  HOME="$(np "$BASE/home")" USERPROFILE="$(np "$BASE/home")"
  export HOME USERPROFILE
  export ANTHROPIC_MODEL=opus CLAUDE_CODE_SUBAGENT_MODEL=opus CLAUDE_CODE_SUBAGENT_MODEL_FORCE=1
  tl3_claude --claude-md -- -p "$ASK_CODEWORDS" --session-id 3243a0de-0000-4000-8000-000000000003 \
    --output-format stream-json --verbose
) >"$BASE/run-parent-env.jsonl" 2>"$BASE/run-parent-env.err"
assert_model_has "parent ANTHROPIC_MODEL=opus" "$BASE/run-parent-env.jsonl" haiku "$?"
case_end

# Read from the run above.
case_begin "claude-md-option-loads-the-project-file-and-not-the-user-one" "tests/lib/tl3-claude.sh"
assert_eq "$(codewords_in "$BASE/run-parent-env.jsonl")" "user=no project=yes"
case_end

# Read from the same run: claude walks up from the fixture to the real home's .claude.
case_begin "claude-md-option-loads-nothing-from-the-real-home" "tests/lib/tl3-claude.sh"
assert_eq "$(loaded_files "$BASE/loaded.txt" "$REPO/CLAUDE.md")" "project=yes real-home=[]"
case_end

echo ""
echo "Results: $PASS passed, $FAIL failed"
[[ "$FAIL" -eq 0 ]]
