#!/usr/bin/env bash
# Tests: tests/lib/tl3-claude-bin.sh
# Tags: TL2, tl3-support, launcher, fake-claude, launch-ledger, scope:issue-specific, issue-3333, pwsh-not-required
# tests/lib/tl3-claude-bin.sh (#3333 S5) stands in for the claude binary where product code starts it through
# CLAUDE_BIN: it hands its arguments to tl3_claude and nothing else. A fake claude and a fake timeout on PATH
# record argv / stdin / the seconds, so no real claude ever starts.
# TL3 gap (what this test does NOT catch):
# - a real classification through CLAUDE_BIN; the real-claude cases of tests/bin/feature-2020-threat-metrics.js run it

set -uo pipefail

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"

# POSIX form on purpose: a drive-letter path would split at its colon inside PATH and let the real claude through.
TMP_ROOT="$(make_tmp)"
readonly TMP_ROOT
trap 'rm -rf "$TMP_ROOT"' EXIT
harness_isolate "$TMP_ROOT/state"
unset CLAUDE_CODE_SESSION_ID CLAUDECODE TL3_MODEL CLAUDE_PROJECT_DIR
export CLAUDE_TRANSCRIPT_BASE_DIR="$TMP_ROOT/transcripts"
FAKEBIN="$TMP_ROOT/fakebin"
REC="$TMP_ROOT/rec"
mkdir -p "$CLAUDE_TRANSCRIPT_BASE_DIR" "$FAKEBIN" "$REC" "$TMP_ROOT/work" "$TMP_ROOT/home"
TL3_LAUNCH_LEDGER="$(np "$TMP_ROOT")/ledger.jsonl"
TL3_TRANSCRIPT_COPY_BASE="$(np "$TMP_ROOT")/copy-base"
# An empty home: the launch looks for its transcript there, and the real one takes seconds to search.
HOME="$TMP_ROOT/home" USERPROFILE="$(np "$TMP_ROOT")/home"
export TL3_LAUNCH_LEDGER TL3_TRANSCRIPT_COPY_BASE HOME USERPROFILE TL3_FAKE_REC="$REC"
unset CLAUDE_CONFIG_DIR
cd "$TMP_ROOT/work" || exit 1

BIN="$SCRIPT_CHECKOUT_ROOT/tests/lib/tl3-claude-bin.sh"

# Fake claude: argv NUL-separated, stdin as bytes; prints one line and exits 5.
printf '%s\n' '#!/usr/bin/env bash' 'printf "%s\0" "$@" >"$TL3_FAKE_REC/argv"' 'cat >"$TL3_FAKE_REC/stdin"' \
  'echo fake-claude-out' 'exit 5' >"$FAKEBIN/claude"
printf '%s\n' '#!/usr/bin/env bash' \
  'while :; do case "$1" in -k|-s) shift 2 ;; --*) shift ;; *) break ;; esac; done' \
  'echo "$1" >"$TL3_FAKE_REC/timeout"' 'shift' 'exec "$@"' >"$FAKEBIN/timeout"
chmod +x "$FAKEBIN/claude" "$FAKEBIN/timeout"
export PATH="$FAKEBIN:$PATH"
if [ "$(command -v claude)" != "$FAKEBIN/claude" ]; then
  echo "FATAL: fake claude does not shadow the real one (resolved: $(command -v claude))" >&2
  exit 1
fi

# One launch in the form classify.js uses for CLAUDE_BIN; every case below reads its recordings.
BIN_ARGS=(-p "two words  here" "it's \"quoted\" \$HOME \\back" "" --model claude-sonnet-5-5 --settings '{"disableAllHooks":true}')
printf 'line 1: \xe5\x85\xa5\xe5\x8a\x9b\n"line 2"\nno newline at the end' >"$TMP_ROOT/stdin-want"
# shellcheck disable=SC2016  # expanded by the inner bash
bash -c 'exec "$0" "$@"' "$BIN" "${BIN_ARGS[@]}" <"$TMP_ROOT/stdin-want" >"$TMP_ROOT/out" 2>"$TMP_ROOT/err"
BIN_RC=$?

case_begin "arguments-reach-claude-unchanged-and-in-order" "tests/lib/tl3-claude-bin.sh"
GOT=()
if [ -f "$REC/argv" ]; then
  while IFS= read -r -d '' ARG; do GOT+=("$ARG"); done <"$REC/argv"
fi
# The launch helper puts its own arguments around the caller's, so the caller's run is looked for as a block.
FOUND=no
for ((AT = 0; AT + ${#BIN_ARGS[@]} <= ${#GOT[@]}; AT++)); do
  SAME=yes
  for I in "${!BIN_ARGS[@]}"; do
    if [ "${GOT[AT + I]}" != "${BIN_ARGS[I]}" ]; then SAME=no; break; fi
  done
  if [ "$SAME" = yes ]; then FOUND=yes; fi
done
assert_eq "arguments found as one block: $FOUND" "arguments found as one block: yes"
case_end

case_begin "stdin-reaches-claude-byte-for-byte" "tests/lib/tl3-claude-bin.sh"
if cmp -s "$TMP_ROOT/stdin-want" "$REC/stdin"; then
  pass "stdin is identical"
else
  fail "stdin is identical" "got=$(od -c "$REC/stdin" 2>/dev/null | head -n 3)"
fi
case_end

case_begin "exit-status-and-stdout-come-back" "tests/lib/tl3-claude-bin.sh"
assert_eq "rc=$BIN_RC stdout=$(cat "$TMP_ROOT/out")" "rc=5 stdout=fake-claude-out"
case_end

case_begin "ledger-names-the-bin-file-as-the-test" "tests/lib/tl3-claude-bin.sh"
LEDGER_TESTS=""
if [ -f "$TMP_ROOT/ledger.jsonl" ]; then
  LEDGER_TESTS="$(node -e 'process.stdout.write(require("fs").readFileSync(process.argv[1], "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l).test).join(" "))' "$TL3_LAUNCH_LEDGER")"
fi
assert_eq "recorded: $LEDGER_TESTS" "recorded: tests/lib/tl3-claude-bin.sh"
case_end

case_begin "helper-timeout-ends-before-the-170-seconds-of-classify" "tests/lib/tl3-claude-bin.sh"
assert_eq "seconds: $(cat "$REC/timeout" 2>/dev/null)" "seconds: 160"
case_end

echo ""
echo "Results: $PASS passed, $FAIL failed"
[[ "$FAIL" -eq 0 ]]
