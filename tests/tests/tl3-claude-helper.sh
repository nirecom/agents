#!/usr/bin/env bash
# Tests: tests/lib/tl3-claude.sh
# Tags: TL2, tl3-support, model-routing, launcher, fake-claude, scope:common, pwsh-not-required, launch-ledger, minimal-config
# tl3_claude (#3243 S4, #3333 S3/S4) is the one door a TL3 bash test launches `claude -p` through: model, minimal
# configuration, session id, launch ledger, refused launches, stripped session env, bin/run-with-timeout.sh.
# A fake `claude` and a fake `timeout` on PATH record argv / env / timeout seconds / the ledger as it was at start,
# so no real claude ever starts. The JS twin is tests/tests/tl3-claude-helper.js.
# TL3 gap: a fake claude cannot show what the real CLI does with the arguments (model, loaded CLAUDE.md, reused id);
# TL3-harness-claude-model-pin.sh reads that from real runs.

set -uo pipefail

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"

# TMP_ROOT stays in the shell's own (POSIX) form: a drive-letter path would split at its colon inside PATH and
# let the real claude through.
TMP_ROOT="$(make_tmp)"
readonly TMP_ROOT
trap 'rm -rf "$TMP_ROOT"' EXIT
harness_isolate "$TMP_ROOT/state"
unset CLAUDE_CODE_SESSION_ID CLAUDE_CODE_DISABLE_CLAUDE_MDS
export CLAUDE_TRANSCRIPT_BASE_DIR="$TMP_ROOT/transcripts"
mkdir -p "$CLAUDE_TRANSCRIPT_BASE_DIR"
unset TL3_MODEL CLAUDE_PROJECT_DIR CLAUDECODE CLAUDE_CODE_SUBAGENT_MODEL CLAUDE_CODE_SUBAGENT_MODEL_FORCE ANTHROPIC_MODEL

HELPER="$SCRIPT_CHECKOUT_ROOT/tests/lib/tl3-claude.sh"
FAKEBIN="$TMP_ROOT/fakebin"
REC="$TMP_ROOT/rec"
WORK="$TMP_ROOT/work"
mkdir -p "$FAKEBIN" "$WORK" "$TMP_ROOT/home"
TL3_LAUNCH_LEDGER="$(np "$TMP_ROOT")/rec/ledger.jsonl"
TL3_TRANSCRIPT_COPY_BASE="$(np "$TMP_ROOT")/copy-base"
# An empty home: every launch looks for its transcript there, and the real one takes seconds to search.
HOME="$TMP_ROOT/home" USERPROFILE="$(np "$TMP_ROOT")/home"
export TL3_LAUNCH_LEDGER TL3_TRANSCRIPT_COPY_BASE HOME USERPROFILE
unset CLAUDE_CONFIG_DIR
cd "$WORK" || exit 1
FAKE_OUT=$'\xe5\x81\xbd\xe3\x81\xae claude \xe5\x87\xba\xe5\x8a\x9b: \xe3\x81\x93\xe3\x82\x93\xe3\x81\xab\xe3\x81\xa1\xe3\x81\xaf'

# Fake claude: argv one per line in $TL3_FAKE_REC/argv, the watched env names (sorted) in env, one line per
# call in calls, all stdin in stdin, the ledger it finds at start in ledger-at-start; prints FAKE_OUT and exits with $TL3_FAKE_RC.
printf '%s\n' '#!/usr/bin/env bash' \
  'if [ -f "${TL3_LAUNCH_LEDGER:-}" ]; then cp "$TL3_LAUNCH_LEDGER" "$TL3_FAKE_REC/ledger-at-start"; fi' \
  'printf "%s\n" "$@" >"$TL3_FAKE_REC/argv"' \
  'echo call >>"$TL3_FAKE_REC/calls"' \
  'cat >>"$TL3_FAKE_REC/stdin"' \
  'printf "%s" "${CLAUDE_CODE_DISABLE_CLAUDE_MDS:-unset}" >"$TL3_FAKE_REC/disable-mds"' \
  'env | grep -E "^(CLAUDECODE|CLAUDE_CODE_SESSION_ID|CLAUDE_CODE_SUBAGENT_MODEL|CLAUDE_CODE_SUBAGENT_MODEL_FORCE|ANTHROPIC_MODEL|TL3_CANARY)=" | sort >"$TL3_FAKE_REC/env"' \
  "printf '%s\n' '$FAKE_OUT'" \
  'exit "$TL3_FAKE_RC"' >"$FAKEBIN/claude"
# Fake timeout: drops -k/-s and their values, records the seconds, runs the rest.
printf '%s\n' '#!/usr/bin/env bash' \
  'while :; do case "$1" in -k|-s) shift 2 ;; --*) shift ;; *) break ;; esac; done' \
  'echo "$1" >>"$TL3_FAKE_REC/timeout"' 'shift' 'exec "$@"' >"$FAKEBIN/timeout"
chmod +x "$FAKEBIN/claude" "$FAKEBIN/timeout"
# Hard stop when the fakes do not shadow the real binaries: this file must never start the real claude.
for T3_BIN in claude timeout; do
  T3_SHADOW="$(PATH="$FAKEBIN:$PATH" command -v "$T3_BIN")"
  if [ "$T3_SHADOW" != "$FAKEBIN/$T3_BIN" ]; then
    echo "FATAL: fake $T3_BIN does not shadow the real one (resolved: $T3_SHADOW)" >&2
    exit 1
  fi
done

# t3_run [VAR=val...] :: <tl3_claude args> — sources the helper in a subshell with VAR=val exported and the
# fakes first on PATH, then runs tl3_claude (twice with T3_TIMES=2). Sets T3_OUT / T3_ERR / T3_RC; $REC keeps the rest.
t3_run() {
  local vars=() a
  while [ "$#" -gt 0 ]; do
    a="$1"; shift
    if [ "$a" = "::" ]; then break; fi
    vars+=("$a")
  done
  rm -rf "$REC"; mkdir -p "$REC"
  (
    export PATH="$FAKEBIN:$PATH" TL3_FAKE_REC="$REC" TL3_FAKE_RC=0
    for a in ${vars[@]+"${vars[@]}"}; do export "${a?}"; done
    # shellcheck source=tests/lib/tl3-claude.sh
    [ "${T3_SOURCED:-no}" = yes ] || . "$HELPER" 2>"$REC/source-err" || exit 97
    if [ "${T3_TIMES:-1}" = 2 ]; then tl3_claude "$@" </dev/null; fi
    tl3_claude "$@" </dev/null
  ) >"$REC/out" 2>"$REC/err"
  T3_RC=$?
  T3_OUT="$(cat "$REC/out")"
  T3_ERR="$(cat "$REC/source-err" "$REC/err" 2>/dev/null)"
}

rec_file() { if [ -f "$REC/$1" ]; then tr '\n' ' ' <"$REC/$1"; fi; }
source_err() { cat "$REC/source-err" 2>/dev/null; }

# launch_shape, ledger_rows, launch_per_heredoc_row — read or make the recordings in $REC.
# shellcheck source=tests/tests/tl3-claude-helper/launch-record.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/tests/tl3-claude-helper/launch-record.sh" || { echo "FATAL: launch-record.sh did not load" >&2; exit 1; }
# shellcheck source=tests/tests/tl3-claude-helper/launch-refusals.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/tests/tl3-claude-helper/launch-refusals.sh" || { echo "FATAL: launch-refusals.sh did not load" >&2; exit 1; }

case_begin "default-launch-pins-haiku-and-project-settings" "tests/lib/tl3-claude.sh"
t3_run :: -- -p hello
assert_eq "rc=$T3_RC $(launch_shape core)" "rc=0 haiku project -p|hello|"
assert_eq "stdout: $T3_OUT" "stdout: $FAKE_OUT"
case_end

# The next two cases read the same launch as the one above.
case_begin "source-logs-the-resolved-model-on-one-stderr-line" "tests/lib/tl3-claude.sh"
assert_eq "source stderr: $(source_err)" "source stderr: tl3-claude: model=haiku source=default"
case_end

case_begin "default-launch-is-the-minimal-configuration" "tests/lib/tl3-claude.sh"
assert_eq "$(launch_shape config)" "tools=[] strict=1 no-slash=1 mcp= disable-mds=1"
case_end

case_begin "exported-tl3-model-wins-with-source-export" "tests/lib/tl3-claude.sh"
t3_run TL3_MODEL=sonnet :: -- -p hello
assert_eq "$(launch_shape core)" "sonnet project -p|hello|"
assert_eq "source stderr: $(source_err)" "source stderr: tl3-claude: model=sonnet source=export"
case_end

case_begin "invalid-tl3-model-falls-back-to-haiku-with-a-warning" "tests/lib/tl3-claude.sh"
t3_run TL3_MODEL=bogus-rm3243 :: -- -p hello
assert_eq "rc=$T3_RC $(launch_shape core)" "rc=0 haiku project -p|hello|"
if grep -q TL3_MODEL "$REC/source-err" "$REC/err" 2>/dev/null; then
  pass "warning names TL3_MODEL"
else
  fail "warning names TL3_MODEL" "stderr=$T3_ERR"
fi
case_end

case_begin "explicit-model-wins-over-the-exported-one" "tests/lib/tl3-claude.sh"
t3_run TL3_MODEL=sonnet :: --model opus -- -p hello
assert_eq "$(launch_shape core)" "opus project -p|hello|"
case_end

case_begin "disallowed-explicit-model-stops-with-exit-2" "tests/lib/tl3-claude.sh"
t3_run :: --model gpt -- -p hello
assert_eq "gpt: rc=$T3_RC calls=$(rec_file calls)" "gpt: rc=2 calls="
t3_run :: --model "opus extra" -- -p hello
assert_eq "opus extra: rc=$T3_RC calls=$(rec_file calls)" "opus extra: rc=2 calls="
case_end

case_begin "the-five-model-and-session-env-names-never-reach-claude" "tests/lib/tl3-claude.sh"
t3_run CLAUDECODE=1 CLAUDE_CODE_SESSION_ID=sid-x CLAUDE_CODE_SUBAGENT_MODEL=opus CLAUDE_CODE_SUBAGENT_MODEL_FORCE=1 ANTHROPIC_MODEL=opus TL3_CANARY=kept :: -- -p hello
assert_eq "rc=$T3_RC child env: $(rec_file env)" "rc=0 child env: TL3_CANARY=kept "
case_end

case_begin "setting-sources-is-added-only-when-absent" "tests/lib/tl3-claude.sh"
t3_run :: -- -p --setting-sources user,project hello
assert_eq "$(launch_shape core)" "haiku user,project -p|hello|"
case_end

case_begin "timeout-defaults-to-180-and-takes-the-given-seconds" "tests/lib/tl3-claude.sh"
t3_run :: -- -p hello
assert_eq "default timeout: $(rec_file timeout)" "default timeout: 180 "
t3_run :: --timeout 7 -- -p hello
assert_eq "given timeout: $(rec_file timeout)$(launch_shape core)" "given timeout: 7 haiku project -p|hello|"
case_end

case_begin "agent-model-reads-the-agent-frontmatter" "tests/lib/tl3-claude.sh"
CJ_MODEL="$(sed -n 's/^model:[[:space:]]*//p' "$SCRIPT_CHECKOUT_ROOT/agents/complexity-judge.md" | head -n 1 | tr -d '\r')"
assert_eq "frontmatter model: $CJ_MODEL" "frontmatter model: opus"
t3_run TL3_MODEL=sonnet :: --agent-model complexity-judge -- -p --agent complexity-judge hi
assert_eq "$(launch_shape core)" "$CJ_MODEL project -p|--agent|complexity-judge|hi|"
case_end

case_begin "exit-status-passes-through" "tests/lib/tl3-claude.sh"
t3_run TL3_FAKE_RC=5 :: -- -p hello
assert_eq "rc: $T3_RC" "rc: 5"
case_end

case_begin "repeated-calls-in-one-shell-give-the-same-argv" "tests/lib/tl3-claude.sh"
t3_run :: -- -p one
T3_FIRST="$(launch_shape core) $(launch_shape config)"
t3_run T3_TIMES=2 :: -- -p one
assert_eq "calls=$(rec_file calls)second=$(launch_shape core) $(launch_shape config)" "calls=call call second=$T3_FIRST"
case_end

case_begin "a-launch-inside-a-read-loop-leaves-the-rows-to-the-loop" "tests/lib/tl3-claude.sh"
launch_per_heredoc_row
assert_eq "calls=$(rec_file calls)last=$(launch_shape core) stdin read by claude=[$(rec_file stdin)]" "calls=call call call last=haiku project -p|third row| stdin read by claude=[]"
if [ -f "$REC/stdin" ]; then pass "the fake claude read its stdin to the end"; else fail "the fake claude read its stdin to the end"; fi
case_end

# installed_skills — the project skills under the cwd of the run, one word each.
installed_skills() { if [ -d "$WORK/.claude/skills" ]; then ls "$WORK/.claude/skills" | tr '\n' ' '; fi; }
same_tree() { if diff -r "$SCRIPT_CHECKOUT_ROOT/skills/$1" "$WORK/.claude/skills/$1" >/dev/null 2>&1; then printf 'same'; else printf 'differs'; fi; }

case_begin "project-skill-is-not-installed-by-default" "tests/lib/tl3-claude.sh"
rm -rf "$WORK/.claude"
t3_run :: -- -p hello
assert_eq "calls=$(rec_file calls)skills=$(installed_skills)" "calls=call skills="
case_end

case_begin "project-skill-installs-the-checkout-copy-into-the-cwd" "tests/lib/tl3-claude.sh"
rm -rf "$WORK/.claude"
t3_run :: --project-skill resume-session --project-skill clarify-intent -- -p hello
assert_eq "rc=$T3_RC skills=$(installed_skills)" "rc=0 skills=clarify-intent resume-session "
assert_eq "resume-session $(same_tree resume-session), clarify-intent $(same_tree clarify-intent)" "resume-session same, clarify-intent same"
case_end

case_begin "project-skill-keeps-the-setting-sources" "tests/lib/tl3-claude.sh"
assert_eq "in the launch above: $(launch_shape core)" "in the launch above: haiku project -p|hello|"
case_end

case_begin "unknown-project-skill-stops-with-exit-2-unlaunched" "tests/lib/tl3-claude.sh"
for T3_SKILL in no-such-skill-3113 ../skills/resume-session _shared; do
  rm -rf "$WORK/.claude"
  t3_run :: --project-skill "$T3_SKILL" -- -p hello
  assert_eq "$T3_SKILL: rc=$T3_RC calls=$(rec_file calls) skills=$(installed_skills)" "$T3_SKILL: rc=2 calls= skills="
done
rm -rf "$WORK/.claude"
t3_run :: --model gpt --project-skill resume-session -- -p hello
assert_eq "bad model: rc=$T3_RC calls=$(rec_file calls) skills=$(installed_skills)" "bad model: rc=2 calls= skills="
case_end

# --- #3333 S3 / S4: minimal configuration, session id, launch ledger ---
T3_SID=3333a0de-0000-4000-8000-000000000001 T3_SELF=tests/tests/tl3-claude-helper.sh T3_MCP="$(np "$TMP_ROOT")/mcp.json"
# shellcheck source=tests/lib/tl3-claude.sh
. "$HELPER" 2>/dev/null && T3_SOURCED=yes # one source for the many launches below, to keep this file fast

# t3_option <expected config> <helper option...> — the option changes the configuration only, not the rest.
t3_option() {
  local want="$1"; shift; rm -rf "$WORK/.claude"
  t3_run :: "$@" -- -p hello
  assert_eq "$* -> rc=$T3_RC $(launch_shape core) $(launch_shape config)" "$* -> rc=0 haiku project -p|hello| $want"
}

case_begin "each-option-adds-only-its-own-part" "tests/lib/tl3-claude.sh"
t3_option "tools=[Read,Bash] strict=1 no-slash=1 mcp= disable-mds=1" --tools Read,Bash
t3_option "tools=[] strict=1 no-slash= mcp= disable-mds=1" --project-skill resume-session
t3_option "tools=[] strict=1 no-slash= mcp= disable-mds=1" --skills
assert_eq "--skills copies: $(installed_skills)" "--skills copies: "
T3_HOME="$(np "$(node -p 'os.userInfo().homedir')")"
t3_option "tools=[] strict=1 no-slash=1 mcp= disable-mds=unset settings={\"claudeMdExcludes\":[\"$T3_HOME/.claude/**\"]}" --claude-md
t3_option "tools=[] strict=1 no-slash=1 mcp=[$T3_MCP] disable-mds=1" --mcp-config "$T3_MCP"
case_end

case_begin "claude-md-launch-drops-an-inherited-disable-switch" "tests/lib/tl3-claude.sh"
t3_run CLAUDE_CODE_DISABLE_CLAUDE_MDS=1 :: --claude-md -- -p hello; assert_eq "rc=$T3_RC disable-mds=$(rec_file disable-mds)" "rc=0 disable-mds=unset"
case_end

case_begin "callers-own-model-wins-over-the-model-option" "tests/lib/tl3-claude.sh"
t3_run :: --model opus -- -p hello --model sonnet
assert_eq "rc=$T3_RC $(launch_shape core)" "rc=0 sonnet project -p|hello|"
case_end

case_begin "ledger-row-is-written-before-claude-starts" "tests/lib/tl3-claude.sh"
t3_run :: -- -p hello --session-id "$T3_SID"
assert_eq "at start: $(ledger_rows "$REC/ledger-at-start")" "at start: $T3_SID $T3_SELF at,session_id,test true"
case_end

case_begin "session-id-is-kept-resumed-or-created" "tests/lib/tl3-claude.sh"
assert_eq "given in the launch above: $(launch_shape ids)" "given in the launch above: $T3_SID"
for T3_FLAGS in "--resume $T3_SID" "-r $T3_SID" "--session-id=$T3_SID"; do # the JS twin has every form
  read -ra T3_ARGS <<<"$T3_FLAGS"
  t3_run :: -- -p hello "${T3_ARGS[@]}"
  T3_ROW="$(ledger_rows "$REC/ledger-at-start")"
  assert_eq "$T3_FLAGS: id flags=$(grep -cE '^(-r|--resume|--session-id)(=|$)' "$REC/argv") recorded=${T3_ROW%% *}" "$T3_FLAGS: id flags=1 recorded=$T3_SID"
done
t3_run T3_TIMES=2 :: -- -p hello
T3_NEW="$(launch_shape ids)"
T3_ROWS="$(ledger_rows "$REC/ledger-at-start" | cut -d ' ' -f 1)"
if [[ "$T3_NEW" =~ ^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$ ]]; then pass "created id is one uuid"; else fail "created id is one uuid" "got=$T3_NEW"; fi
assert_eq "second launch recorded: $(printf '%s\n' "$T3_ROWS" | tail -n 1), distinct ids: $(printf '%s\n' "$T3_ROWS" | sort -u | grep -c .)" "second launch recorded: $T3_NEW, distinct ids: 2"
case_end

case_begin "launches-without-a-recordable-id-are-refused" "tests/lib/tl3-claude.sh"
refused_claude_flags
case_end

case_begin "bad-launcher-arguments-stop-with-exit-2-unlaunched" "tests/lib/tl3-claude.sh"
bad_launcher_arguments
case_end

case_begin "missing-claude-returns-127-as-a-failed-launch" "tests/lib/tl3-claude.sh"
claude_not_on_path
case_end

case_begin "unwritable-ledger-stops-the-launch" "tests/lib/tl3-claude.sh"
T3_SOURCED=no
unwritable_ledger
case_end

# The preload makes os.userInfo() answer a temp directory, so the real home is never written.
case_begin "default-ledger-does-not-follow-a-swapped-home" "tests/lib/tl3-claude.sh"
T3_ACCOUNT="$TMP_ROOT/account-home" T3_SWAPPED="$TMP_ROOT/swapped-home"
mkdir -p "$T3_ACCOUNT" "$T3_SWAPPED"
printf '%s\n' 'const os = require("os"); const real = os.userInfo;' \
  'os.userInfo = (...a) => ({ ...real(...a), homedir: process.env.TL3_ACCOUNT_HOME });' >"$TMP_ROOT/account-home.js"
t3_run TL3_LAUNCH_LEDGER= "TL3_ACCOUNT_HOME=$(np "$T3_ACCOUNT")" "HOME=$T3_SWAPPED" "USERPROFILE=$(np "$T3_SWAPPED")" "NODE_OPTIONS=--require $(np "$TMP_ROOT/account-home.js")" :: --claude-md -- -p hello --session-id "$T3_SID"
T3_ROW="$(ledger_rows "$T3_ACCOUNT/.agents/tl3-launch-ledger/launches.jsonl")"
assert_eq "rc=$T3_RC account home: ${T3_ROW%% *} swapped home: $(ls -A "$T3_SWAPPED")" "rc=0 account home: $T3_SID swapped home: "
case_end

case_begin "claude-md-exclusion-does-not-follow-a-swapped-home" "tests/lib/tl3-claude.sh"
assert_eq "in the launch above: $(launch_shape config)" "in the launch above: tools=[] strict=1 no-slash=1 mcp= disable-mds=unset settings={\"claudeMdExcludes\":[\"$(np "$T3_ACCOUNT")/.claude/**\"]}"
case_end

echo ""
echo "Results: $PASS passed, $FAIL failed"
[[ "$FAIL" -eq 0 ]]
