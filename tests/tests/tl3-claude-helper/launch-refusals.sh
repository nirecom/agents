# shellcheck shell=bash
# Tests: tests/lib/tl3-claude.sh
# Tags: TL2, tl3-support, launcher, fake-claude, scope:common, shared-lib
# Case bodies of tests/tests/tl3-claude-helper.sh for launches that never reach a running claude: refused claude
# flags, bad tl3_claude arguments, an unwritable ledger, no claude on PATH. The entry sources this file and wraps every call in its own case.
if [ "${BASH_SOURCE[0]}" = "$0" ]; then echo "launch-refusals.sh: source only" >&2; exit 1; fi

# assert_not_launched <what> — the last run returned 2, started no claude and left no ledger row.
assert_not_launched() {
  assert_eq "$1: rc=$T3_RC calls=$(rec_file calls) recorded=$(ledger_rows "$REC/ledger.jsonl")" "$1: rc=2 calls= recorded="
}

refused_claude_flags() {
  local flags
  local -a args
  for flags in --fork-session -c --continue --resume "--resume not-a-uuid" --no-session-persistence "--from-pr 12" --bg --cloud --teleport --from-pr=1 --background -pc -r --session-id --resume= --session-id=not-a-uuid; do
    read -ra args <<<"$flags"
    t3_run :: -- -p hello "${args[@]}"
    assert_not_launched "$flags"
  done
  t3_run :: --tools Read -- -p hello --tools Bash # the JS twin has every form
  assert_not_launched "--tools given twice"
  t3_run :: --mcp-config "$T3_MCP" -- -p hello --mcp-config "$T3_MCP"
  assert_not_launched "--mcp-config given twice"
  t3_run :: --claude-md -- -p hello --settings '{}'
  assert_not_launched "--claude-md with --settings"
}

unwritable_ledger() {
  local named=no
  printf 'a file, not a directory\n' >"$TMP_ROOT/blocker"
  t3_run "TL3_LAUNCH_LEDGER=$(np "$TMP_ROOT/blocker")/launches.jsonl" :: -- -p hello
  case "$T3_ERR" in *TL3_LAUNCH_LEDGER*) named=yes ;; esac
  assert_eq "rc=$T3_RC calls=$(rec_file calls) stderr names the setting: $named" "rc=2 calls= stderr names the setting: yes"
}

# t3_fresh <PATH> <tl3_claude args...> — one launch in a bash of its own that is stopped after 20 s (124), so an
# argument loop that never ends is a failure, not a hang. The last line of $REC/out is tl3_launch_failed's verdict.
t3_fresh() {
  local path="$1"
  shift
  rm -rf "$REC"
  mkdir -p "$REC"
  T3_RC=0
  # shellcheck disable=SC2016 # expanded by the inner bash
  bash "$RWT" 20 "$BASH" -c 'PATH="$1"; export PATH; . "$2" || exit 97; shift 2
    rc=0; tl3_claude "$@" || rc=$?
    if tl3_launch_failed "$rc"; then echo launch-failed; else echo claude-ran; fi
    exit "$rc"' t3_fresh "$path" "$HELPER" "$@" </dev/null >"$REC/out" 2>"$REC/err" || T3_RC=$?
}

bad_launcher_arguments() {
  export TL3_FAKE_REC="$REC" TL3_FAKE_RC=0
  t3_fresh "$FAKEBIN:$PATH" --model
  assert_not_launched "--model without a value"
  t3_fresh "$FAKEBIN:$PATH" --timeout soon -- -p hello
  assert_not_launched "--timeout with no number"
  t3_fresh "$FAKEBIN:$PATH" -p hello
  assert_not_launched "claude arguments without --"
}

# The whole PATH is one directory of wrappers for the commands the helper needs, so no claude can be on it, also
# where claude and node share a directory.
claude_not_on_path() {
  local bin="$TMP_ROOT/no-claude-bin" tool real
  mkdir -p "$bin"
  for tool in bash cat cygpath env mktemp node rm timeout; do
    real="$(type -P "$tool")" || continue
    printf '#!%s\nexec "%s" "$@"\n' "$BASH" "$real" >"$bin/$tool"
    chmod +x "$bin/$tool"
  done
  assert_eq "claude on the reduced PATH: $(PATH="$bin" type -P claude)" "claude on the reduced PATH: "
  t3_fresh "$bin" -- -p hello
  assert_eq "rc=$T3_RC $(tail -n 1 "$REC/out")" "rc=127 launch-failed"
}
