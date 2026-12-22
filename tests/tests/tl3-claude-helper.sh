#!/usr/bin/env bash
# Tests: tests/lib/tl3-claude.sh
# Tags: TL2, tl3-support, model-routing, launcher, fake-claude, scope:common, pwsh-not-required
# tl3_claude (#3243 S4) is the one door a TL3 bash test launches `claude -p` through: it pins --model
# (TL3_MODEL, default haiku), adds --setting-sources project when absent, strips the five model/session env
# names, and wraps the call in bin/run-with-timeout.sh. A fake `claude` and a fake `timeout` on PATH record
# argv / env / timeout seconds, so no real claude ever starts. The JS twin is tests/tests/tl3-claude-helper.js.
# TL3 gap: a fake claude cannot show which model the real CLI ends up on; TL3-harness-claude-model-pin.sh
# reads the init record of real runs for that.

set -uo pipefail

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"

# TMP_ROOT stays in the shell's own (POSIX) form: a drive-letter path would split at its colon inside PATH and
# let the real claude through.
TMP_ROOT="$(make_tmp)"
readonly TMP_ROOT
trap 'rm -rf "$TMP_ROOT"' EXIT
harness_isolate "$TMP_ROOT/state"
unset CLAUDE_CODE_SESSION_ID
export CLAUDE_TRANSCRIPT_BASE_DIR="$TMP_ROOT/transcripts"
mkdir -p "$CLAUDE_TRANSCRIPT_BASE_DIR"
unset TL3_MODEL CLAUDE_PROJECT_DIR CLAUDECODE CLAUDE_CODE_SUBAGENT_MODEL CLAUDE_CODE_SUBAGENT_MODEL_FORCE ANTHROPIC_MODEL

HELPER="$SCRIPT_CHECKOUT_ROOT/tests/lib/tl3-claude.sh"
FAKEBIN="$TMP_ROOT/fakebin"
REC="$TMP_ROOT/rec"
WORK="$TMP_ROOT/work"
mkdir -p "$FAKEBIN" "$WORK"
cd "$WORK" || exit 1
FAKE_OUT=$'\xe5\x81\xbd\xe3\x81\xae claude \xe5\x87\xba\xe5\x8a\x9b: \xe3\x81\x93\xe3\x82\x93\xe3\x81\xab\xe3\x81\xa1\xe3\x81\xaf'

# Fake claude: argv one per line in $TL3_FAKE_REC/argv, the watched env names (sorted) in env, one line per
# call in calls; prints FAKE_OUT and exits with $TL3_FAKE_RC.
printf '%s\n' '#!/usr/bin/env bash' \
  'printf "%s\n" "$@" >"$TL3_FAKE_REC/argv"' \
  'echo call >>"$TL3_FAKE_REC/calls"' \
  'env | grep -E "^(CLAUDECODE|CLAUDE_CODE_SESSION_ID|CLAUDE_CODE_SUBAGENT_MODEL|CLAUDE_CODE_SUBAGENT_MODEL_FORCE|ANTHROPIC_MODEL|TL3_CANARY)=" | sort >"$TL3_FAKE_REC/env"' \
  "printf '%s\n' '$FAKE_OUT'" \
  'exit "$TL3_FAKE_RC"' >"$FAKEBIN/claude"
# Fake timeout: drops -k/-s and their values, records the seconds, runs the rest.
printf '%s\n' '#!/usr/bin/env bash' \
  'while :; do case "$1" in -k|-s) shift 2 ;; --*) shift ;; *) break ;; esac; done' \
  'echo "$1" >>"$TL3_FAKE_REC/timeout"' 'shift' 'exec "$@"' >"$FAKEBIN/timeout"
chmod +x "$FAKEBIN/claude" "$FAKEBIN/timeout"
# Hard stop when the fakes do not shadow the real binaries: this file must never start the real claude.
T3_SHADOW="$(PATH="$FAKEBIN:$PATH" command -v claude)"
if [ "$T3_SHADOW" != "$FAKEBIN/claude" ]; then
  echo "FATAL: fake claude does not shadow the real one (resolved: $T3_SHADOW)" >&2
  exit 1
fi
T3_SHADOW="$(PATH="$FAKEBIN:$PATH" command -v timeout)"
if [ "$T3_SHADOW" != "$FAKEBIN/timeout" ]; then
  echo "FATAL: fake timeout does not shadow the real one (resolved: $T3_SHADOW)" >&2
  exit 1
fi

# t3_run [VAR=val...] :: <tl3_claude args> — sources the helper in a subshell with VAR=val exported and the
# fakes first on PATH, then runs tl3_claude. Sets T3_OUT / T3_ERR / T3_RC; the recordings stay in $REC.
t3_run() {
  local vars=() a
  while [ "$#" -gt 0 ]; do
    a="$1"
    shift
    if [ "$a" = "::" ]; then break; fi
    vars+=("$a")
  done
  rm -rf "$REC"
  mkdir -p "$REC"
  (
    export PATH="$FAKEBIN:$PATH" TL3_FAKE_REC="$REC" TL3_FAKE_RC=0
    for a in "${vars[@]}"; do export "$a"; done
    # shellcheck source=tests/lib/tl3-claude.sh
    . "$HELPER" 2>"$REC/source-err" || exit 97
    tl3_claude "$@" </dev/null
  ) >"$REC/out" 2>"$REC/err"
  T3_RC=$?
  T3_OUT="$(cat "$REC/out")"
  T3_ERR="$(cat "$REC/source-err" "$REC/err" 2>/dev/null)"
}

rec_argv() { if [ -f "$REC/argv" ]; then tr '\n' '|' <"$REC/argv"; fi; }
rec_file() { if [ -f "$REC/$1" ]; then tr '\n' ' ' <"$REC/$1"; fi; }
source_err() { cat "$REC/source-err" 2>/dev/null; }

if [ ! -f "$HELPER" ]; then
  fail "helper present" "tests/lib/tl3-claude.sh not implemented yet"
fi

case_begin "default-launch-pins-haiku-and-project-settings" "tests/lib/tl3-claude.sh"
t3_run :: -- -p hello
assert_eq "rc=$T3_RC argv=$(rec_argv)" "rc=0 argv=--model|haiku|--setting-sources|project|-p|hello|"
assert_eq "stdout: $T3_OUT" "stdout: $FAKE_OUT"
case_end

case_begin "source-logs-the-resolved-model-on-one-stderr-line" "tests/lib/tl3-claude.sh"
t3_run :: -- -p hello
assert_eq "source stderr: $(source_err)" "source stderr: tl3-claude: model=haiku source=default"
case_end

case_begin "exported-tl3-model-wins-with-source-export" "tests/lib/tl3-claude.sh"
t3_run TL3_MODEL=sonnet :: -- -p hello
assert_eq "argv: $(rec_argv)" "argv: --model|sonnet|--setting-sources|project|-p|hello|"
assert_eq "source stderr: $(source_err)" "source stderr: tl3-claude: model=sonnet source=export"
case_end

case_begin "invalid-tl3-model-falls-back-to-haiku-with-a-warning" "tests/lib/tl3-claude.sh"
t3_run TL3_MODEL=bogus-rm3243 :: -- -p hello
assert_eq "rc=$T3_RC argv=$(rec_argv)" "rc=0 argv=--model|haiku|--setting-sources|project|-p|hello|"
if grep -q TL3_MODEL "$REC/source-err" "$REC/err" 2>/dev/null; then
  pass "warning names TL3_MODEL"
else
  fail "warning names TL3_MODEL" "stderr=$T3_ERR"
fi
case_end

case_begin "explicit-model-wins-over-the-exported-one" "tests/lib/tl3-claude.sh"
t3_run TL3_MODEL=sonnet :: --model opus -- -p hello
assert_eq "argv: $(rec_argv)" "argv: --model|opus|--setting-sources|project|-p|hello|"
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
assert_eq "argv: $(rec_argv)" "argv: --model|haiku|-p|--setting-sources|user,project|hello|"
case_end

case_begin "timeout-defaults-to-180-and-takes-the-given-seconds" "tests/lib/tl3-claude.sh"
t3_run :: -- -p hello
assert_eq "default timeout: $(rec_file timeout)" "default timeout: 180 "
t3_run :: --timeout 7 -- -p hello
assert_eq "given timeout: $(rec_file timeout)argv=$(rec_argv)" "given timeout: 7 argv=--model|haiku|--setting-sources|project|-p|hello|"
case_end

case_begin "agent-model-reads-the-agent-frontmatter" "tests/lib/tl3-claude.sh"
CJ_MODEL="$(sed -n 's/^model:[[:space:]]*//p' "$SCRIPT_CHECKOUT_ROOT/agents/complexity-judge.md" | head -n 1 | tr -d '\r')"
assert_eq "frontmatter model: $CJ_MODEL" "frontmatter model: opus"
t3_run TL3_MODEL=sonnet :: --agent-model complexity-judge -- -p --agent complexity-judge hi
assert_eq "argv: $(rec_argv)" "argv: --model|$CJ_MODEL|--setting-sources|project|-p|--agent|complexity-judge|hi|"
case_end

case_begin "exit-status-passes-through" "tests/lib/tl3-claude.sh"
t3_run TL3_FAKE_RC=5 :: -- -p hello
assert_eq "rc: $T3_RC" "rc: 5"
case_end

case_begin "repeated-calls-in-one-shell-give-the-same-argv" "tests/lib/tl3-claude.sh"
t3_run :: -- -p one
T3_FIRST="$(rec_argv)"
T3_TWICE="$(bash -c 'export PATH="$1:$PATH" TL3_FAKE_REC="$2" TL3_FAKE_RC=0; . "$3" 2>/dev/null || exit 97; tl3_claude -- -p one </dev/null >/dev/null 2>&1; tl3_claude -- -p one </dev/null >/dev/null 2>&1; tr "\n" "|" <"$2/argv"; wc -l <"$2/calls"' t3 "$FAKEBIN" "$REC" "$HELPER" | tr -d ' ')"
assert_eq "first=$T3_FIRST after-two-more=$T3_TWICE" "first=--model|haiku|--setting-sources|project|-p|one| after-two-more=--model|haiku|--setting-sources|project|-p|one|3"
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
t3_run :: --project-skill resume-session -- -p hello
assert_eq "argv: $(rec_argv)" "argv: --model|haiku|--setting-sources|project|-p|hello|"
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

echo ""
echo "Results: $PASS passed, $FAIL failed"
[[ "$FAIL" -eq 0 ]]
