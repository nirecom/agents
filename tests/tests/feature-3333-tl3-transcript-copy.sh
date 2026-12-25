#!/usr/bin/env bash
# Tests: tests/lib/tl3-claude.sh, tests/lib/tl3-launch-policy.js
# Tags: TL2, tl3-support, launcher, transcript, launch-ledger, fake-claude, scope:issue-specific, pwsh-not-required, test-lang-exception:e2e
# tl3_claude copies the transcript of a finished launch from the redirected store (CLAUDE_CONFIG_DIR / HOME /
# USERPROFILE) to TL3_TRANSCRIPT_COPY_BASE; a failed copy returns 120. A fake claude writes the transcript.
# TL3 gap (what this test does NOT catch):
# - the real CLI writing its transcript under another layout than <store>/projects/<project>/<id>.jsonl
# Closest-to-action mitigation: checked at WORKFLOW_USER_VERIFIED preflight
# via bin/check-verification-gate.sh category: skill-orchestration.

set -uo pipefail

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"

# POSIX form on purpose: a drive-letter path would split at its colon inside PATH and let the real claude through.
TMP_ROOT="$(make_tmp)"
readonly TMP_ROOT
trap 'rm -rf "$TMP_ROOT"' EXIT
harness_isolate "$TMP_ROOT/state"
export CLAUDE_TRANSCRIPT_BASE_DIR="$TMP_ROOT/transcripts"
unset TL3_MODEL CLAUDE_PROJECT_DIR CLAUDE_CONFIG_DIR CLAUDECODE

HELPER="$SCRIPT_CHECKOUT_ROOT/tests/lib/tl3-claude.sh"
FAKEBIN="$TMP_ROOT/fakebin"
WORK="$TMP_ROOT/work"
PROJECT="proj-a"
mkdir -p "$FAKEBIN" "$WORK" "$CLAUDE_TRANSCRIPT_BASE_DIR"
touch -t 202101010000 "$TMP_ROOT/year-2021"
cd "$WORK" || exit 1

# The fake claude: STUB_STORE names the variable whose store it writes to ("none" writes nothing).
cat >"$FAKEBIN/claude" <<'STUB'
#!/usr/bin/env bash
id="" prev=""
for a in "$@"; do
  case "$prev" in --session-id | --resume) id="$a" ;; esac
  prev="$a"
done
case "$STUB_STORE" in
  CLAUDE_CONFIG_DIR) base="$CLAUDE_CONFIG_DIR/projects" ;;
  HOME) base="$HOME/.claude/projects" ;;
  USERPROFILE) base="$USERPROFILE/.claude/projects" ;;
  *) exit "${STUB_RC:-0}" ;;
esac
dir="$base/$STUB_PROJECT"
mkdir -p "$dir"
if [ "${STUB_UNREADABLE:-}" = 1 ]; then
  mkdir -p "$dir/$id.jsonl"
  exit "${STUB_RC:-0}"
fi
i=0
while [ "$i" -lt "${STUB_LINES:-1}" ]; do
  printf '{"line":%s,"id":"%s"}\n' "$i" "$id" >>"$dir/$id.jsonl"
  i=$((i + 1))
done
touch -t 202001010000 "$dir/$id.jsonl"
if [ "${STUB_SUBAGENT:-}" = 1 ]; then
  mkdir -p "$dir/$id/subagents"
  printf '{"agent":"%s"}\n' "$id" >"$dir/$id/subagents/agent-1.jsonl"
fi
if [ -n "${STUB_SLEEP:-}" ]; then exec sleep "$STUB_SLEEP"; fi
exit "${STUB_RC:-0}"
STUB
chmod +x "$FAKEBIN/claude"
TC_SHADOW="$(PATH="$FAKEBIN:$PATH" command -v claude)"
if [ "$TC_SHADOW" != "$FAKEBIN/claude" ]; then
  echo "FATAL: fake claude does not shadow the real one (resolved: $TC_SHADOW)" >&2
  exit 1
fi

IDS=()
while IFS= read -r line; do IDS+=("${line%$'\r'}"); done < <(node -e 'for (let i = 0; i < 20; i++) console.log(require("crypto").randomUUID())')
BOX_N=0

# new_box — a fresh BOX (stores, copy base, ledger) and a fresh session id in ID.
new_box() {
  ID="${IDS[$BOX_N]:?out of session ids}"
  BOX_N=$((BOX_N + 1))
  BOX="$TMP_ROOT/box-$BOX_N"
  BASE="$BOX/copies"
  LEDGER="$BOX/ledger/launches.jsonl"
  mkdir -p "$BOX/config" "$BOX/home" "$BOX/profile"
}

# source_dir <store> — the project directory the fake claude writes to.
source_dir() {
  case "$1" in
    CLAUDE_CONFIG_DIR) printf '%s' "$BOX/config/projects/$PROJECT" ;;
    HOME) printf '%s' "$BOX/home/.claude/projects/$PROJECT" ;;
    USERPROFILE) printf '%s' "$BOX/profile/.claude/projects/$PROJECT" ;;
  esac
}

# launch <store> [VAR=val...] :: <tl3_claude args> — one launch in BOX; sets RC and leaves stderr in $BOX/err.
launch() {
  local store="$1" vars=() a
  shift
  while [ "$1" != "::" ]; do vars+=("$1"); shift; done
  shift
  (
    export PATH="$FAKEBIN:$PATH" STUB_STORE="$store" STUB_PROJECT="$PROJECT"
    export HOME="$BOX/home" USERPROFILE TL3_LAUNCH_LEDGER TL3_TRANSCRIPT_COPY_BASE
    USERPROFILE="$(np "$BOX/profile")"
    TL3_LAUNCH_LEDGER="$(np "$LEDGER")"
    # Only BOX is converted: np fails below a regular file, and an empty value would mean the real home.
    TL3_TRANSCRIPT_COPY_BASE="$(np "$BOX")${BASE#"$BOX"}"
    if [ "$store" = CLAUDE_CONFIG_DIR ]; then CLAUDE_CONFIG_DIR="$(np "$BOX/config")"; export CLAUDE_CONFIG_DIR; fi
    for a in ${vars[@]+"${vars[@]}"}; do export "${a?}"; done
    # shellcheck source=tests/lib/tl3-claude.sh
    . "$HELPER" || exit 97
    tl3_claude "$@" </dev/null
  ) >"$BOX/out" 2>"$BOX/err"
  RC=$?
}

# copy_state <source file> <copied file> — no-source / missing / same / differs.
copy_state() {
  if [ ! -f "$1" ]; then printf 'no-source'
  elif [ ! -f "$2" ]; then printf 'missing'
  elif cmp -s "$1" "$2"; then printf 'same'
  else printf 'differs'; fi
}
lines_of() { if [ -f "$1" ]; then wc -l <"$1" | tr -d ' '; else printf 'missing'; fi; }
# stderr_names <number> — whether stderr carries the number outside the temp path and the session id.
stderr_names() {
  local text
  text="$(cat "$BOX/err")"
  text="${text//$ID/}"
  text="${text//$(np "$BOX")/}"
  text="${text//$BOX/}"
  if [[ "$text" =~ (^|[^0-9])$1([^0-9]|$) ]]; then printf 'named'; else printf 'absent'; fi
}

case_begin "a-transcript-in-each-redirected-store-is-copied-to-the-same-project-with-its-subagents" "tests/lib/tl3-launch-policy.js"
for store in CLAUDE_CONFIG_DIR HOME USERPROFILE; do
  new_box
  launch "$store" STUB_SUBAGENT=1 :: -- -p --session-id "$ID" hello
  src="$(source_dir "$store")"
  main="$(copy_state "$src/$ID.jsonl" "$BASE/$PROJECT/$ID.jsonl")"
  sub="$(copy_state "$src/$ID/subagents/agent-1.jsonl" "$BASE/$PROJECT/$ID/subagents/agent-1.jsonl")"
  assert_eq "$store: rc=$RC transcript=$main subagent=$sub" "$store: rc=0 transcript=same subagent=same"
done
case_end

case_begin "a-timed-out-launch-is-copied-and-still-returns-124" "tests/lib/tl3-claude.sh"
new_box
launch HOME STUB_SLEEP=60 :: --timeout 5 -- -p --session-id "$ID" hello
assert_eq "rc=$RC transcript=$(copy_state "$(source_dir HOME)/$ID.jsonl" "$BASE/$PROJECT/$ID.jsonl")" "rc=124 transcript=same"
case_end

case_begin "an-unwritable-copy-base-returns-120" "tests/lib/tl3-claude.sh"
new_box
printf 'a regular file\n' >"$BOX/blocker"
BASE="$BOX/blocker/copies"
launch HOME :: -- -p --session-id "$ID" hello
assert_eq "rc=$RC" "rc=120"
case_end

case_begin "a-larger-file-at-the-destination-returns-120-and-is-kept" "tests/lib/tl3-claude.sh"
new_box
mkdir -p "$BASE/$PROJECT"
printf '%01000d\n' 0 >"$BASE/$PROJECT/$ID.jsonl"
cp "$BASE/$PROJECT/$ID.jsonl" "$BOX/larger-before"
launch HOME :: -- -p --session-id "$ID" hello
assert_eq "rc=$RC destination=$(copy_state "$BOX/larger-before" "$BASE/$PROJECT/$ID.jsonl")" "rc=120 destination=same"
case_end

case_begin "an-unreadable-source-returns-120" "tests/lib/tl3-claude.sh"
new_box
launch HOME STUB_UNREADABLE=1 :: -- -p --session-id "$ID" hello
assert_eq "rc=$RC" "rc=120"
case_end

case_begin "a-failed-copy-wins-over-the-exit-code-of-claude-which-stderr-names" "tests/lib/tl3-claude.sh"
new_box
printf 'a regular file\n' >"$BOX/blocker"
BASE="$BOX/blocker/copies"
launch HOME STUB_RC=37 :: -- -p --session-id "$ID" hello
assert_eq "rc=$RC exit code of claude on stderr: $(stderr_names 37)" "rc=120 exit code of claude on stderr: named"
case_end

case_begin "a-resumed-session-overwrites-its-shorter-copy" "tests/lib/tl3-launch-policy.js"
new_box
launch HOME STUB_LINES=1 :: -- -p --session-id "$ID" hello
assert_eq "first: rc=$RC lines=$(lines_of "$BASE/$PROJECT/$ID.jsonl")" "first: rc=0 lines=1"
launch HOME STUB_LINES=2 :: -- -p --resume "$ID" again
assert_eq "resumed: rc=$RC lines=$(lines_of "$BASE/$PROJECT/$ID.jsonl")" "resumed: rc=0 lines=3"
case_end

case_begin "a-launch-without-a-transcript-keeps-the-exit-code-of-claude" "tests/lib/tl3-claude.sh"
for rc in 0 37; do
  new_box
  launch none "STUB_RC=$rc" :: -- -p --session-id "$ID" hello
  assert_eq "claude $rc: rc=$RC copies=$(find "$BASE" -type f 2>/dev/null | wc -l | tr -d ' ')" "claude $rc: rc=$rc copies=0"
done
case_end

case_begin "a-copied-launch-keeps-the-nonzero-exit-code-of-claude" "tests/lib/tl3-claude.sh"
new_box
launch HOME STUB_RC=37 :: -- -p --session-id "$ID" hello
assert_eq "rc=$RC transcript=$(copy_state "$(source_dir HOME)/$ID.jsonl" "$BASE/$PROJECT/$ID.jsonl")" "rc=37 transcript=same"
case_end

case_begin "a-transcript-already-in-the-standard-store-is-left-alone" "tests/lib/tl3-launch-policy.js"
new_box
BASE="$BOX/home/.claude/projects"
launch HOME :: -- -p --session-id "$ID" hello
if [ "$BASE/$PROJECT/$ID.jsonl" -ot "$TMP_ROOT/year-2021" ]; then rewritten=no; else rewritten=yes; fi
assert_eq "rc=$RC lines=$(lines_of "$BASE/$PROJECT/$ID.jsonl") rewritten=$rewritten" "rc=0 lines=1 rewritten=no"
case_end

# failed_verdict <code> — true / false, or undefined when the helper has no tl3_launch_failed.
failed_verdict() {
  (
    # shellcheck source=tests/lib/tl3-claude.sh
    . "$HELPER" 2>/dev/null
    if ! declare -F tl3_launch_failed >/dev/null; then echo undefined
    elif tl3_launch_failed "$1"; then echo true
    else echo false; fi
  )
}

case_begin "tl3-launch-failed-is-true-only-for-the-failures-of-the-helper" "tests/lib/tl3-claude.sh"
while IFS='|' read -r code want; do
  code="${code//[[:space:]]/}"
  want="${want//[[:space:]]/}"
  [ -n "$code" ] || continue
  assert_eq "$code: $(failed_verdict "$code")" "$code: $want"
done <<'TABLE'
2   | true
120 | true
126 | true
127 | true
0   | false
1   | false
77  | false
124 | false
TABLE
case_end

case_begin "the-ledger-and-the-transcripts-of-the-real-home-stay-untouched" "tests/lib/tl3-claude.sh"
REAL_HOME="$(node -p 'require("os").userInfo().homedir')"
REAL_HOME="${REAL_HOME%$'\r'}"
REAL_HOME="${REAL_HOME//\\//}"
if [ -d "$REAL_HOME" ]; then pass "the real home resolves"; else fail "the real home resolves" "not a directory: $REAL_HOME"; fi
leaked="" recorded=0
for ((i = 0; i < BOX_N; i++)); do
  if compgen -G "$REAL_HOME/.claude/projects/*/${IDS[$i]}*" >/dev/null; then leaked+="transcript:${IDS[$i]} "; fi
  if grep -qsF "${IDS[$i]}" "$REAL_HOME"/.agents/tl3-launch-ledger/launches.jsonl*; then leaked+="ledger:${IDS[$i]} "; fi
  if grep -qsF "${IDS[$i]}" "$TMP_ROOT/box-$((i + 1))/ledger/launches.jsonl"; then recorded=$((recorded + 1)); fi
done
assert_eq "leaked: ${leaked:-none}" "leaked: none"
assert_eq "launches in the fixture ledgers: $recorded" "launches in the fixture ledgers: $BOX_N"
case_end

echo ""
echo "Results: $PASS passed, $FAIL failed"
[[ "$FAIL" -eq 0 ]]
