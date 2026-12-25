#!/usr/bin/env bash
# Tests: tests/hooks/TL3-hook-skill-dispatch-payload.sh, tests/hooks/TL3-codegraph-cli-contract.sh
# Tags: TL2, tl3-support, skip-gate, fail-closed, fake-claude, fake-codegraph, scope:common, pwsh-not-required
# Past its environment gates a TL3 lane must report a failing subject as FAIL: a SKIP there reads as
# "not applicable" and hides the finding. The lanes run whole, against fake CLIs on PATH.
# Intended exception: the skill-dispatch lane's R2/P3 still SKIP on a failed launch or no record; the plan left them out of scope.
# TL3 gap: the fakes show how a lane judges a failure, not that the real CLIs succeed; RUN_TL3 runs of the lanes do.

set -uo pipefail

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# shellcheck source=tests/lib/harness.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"

# POSIX form on purpose: a drive-letter path splits at its colon inside PATH and lets the real CLIs through.
TMP_ROOT="$(make_tmp)"; readonly TMP_ROOT
trap 'rm -rf "$TMP_ROOT"' EXIT
harness_isolate "$TMP_ROOT/state"
# The skill-dispatch lane launches the fake through tl3_claude: its ledger row and transcript copy stay in temp.
export TL3_LAUNCH_LEDGER="$TMP_ROOT/ledger/launches.jsonl" TL3_TRANSCRIPT_COPY_BASE="$TMP_ROOT/copy-base"
# An empty home: every launch looks for its transcript there, and the real one takes seconds to search.
mkdir -p "$TMP_ROOT/home"
HOME="$TMP_ROOT/home" USERPROFILE="$(np "$TMP_ROOT")/home"
export HOME USERPROFILE
unset CLAUDE_CODE_SESSION_ID CLAUDE_CONFIG_DIR
command -v jq >/dev/null 2>&1 || { echo "SKIP: jq not found (the skill-dispatch lane needs it)"; exit 77; }

FAKEBIN="$TMP_ROOT/fakebin"
mkdir -p "$FAKEBIN" "$TMP_ROOT/cfg"

# $LANE_MODE: launch-fails | silent (exit 0, no Skill call) | r4-fails (only the second launch fails) | works.
cat > "$FAKEBIN/claude" <<'EOF'
#!/usr/bin/env bash
sid=""; prev=""
for a in "$@"; do [ "$prev" = "--session-id" ] && sid="$a"; prev="$a"; done
case "$PWD" in */r4/repo) skill=resume-session ;; *) skill=tl3-payload-probe ;; esac
if [ "$LANE_MODE" = launch-fails ] || { [ "$LANE_MODE" = r4-fails ] && [ "$skill" = resume-session ]; }; then
  echo "fake launch error" >&2; exit 1
fi
[ "$LANE_MODE" = silent ] || printf '{"session_id":"%s","cwd":"/","hook_event_name":"PostToolUse","tool_name":"Skill","tool_input":{"skill":"%s"},"tool_response":{"success":true}}\n' "$sid" "$skill" >> "$TL3_RECORD_FILE"
echo '{"type":"result","is_error":false}'
EOF
# $LANE_MODE: version-broken makes M37 fail; `init` always fails.
cat > "$FAKEBIN/codegraph" <<'EOF'
#!/usr/bin/env bash
case "${1:-}" in
  --version) if [ "$LANE_MODE" = version-broken ]; then echo "not a version"; else echo "1.2.3"; fi ;;
  init) echo "fake init error" >&2; exit 1 ;;
esac
EOF
chmod +x "$FAKEBIN/claude" "$FAKEBIN/codegraph"
for cli in claude codegraph; do
  got="$(PATH="$FAKEBIN:$PATH" command -v "$cli")"
  [ "$got" = "$FAKEBIN/$cli" ] || { echo "FATAL: fake $cli does not shadow the real one (resolved: $got)" >&2; exit 1; }
done

# assert_lane <lane> <mode> <want-rc> <want-verdicts>: runs the lane and compares its exit code and its PASS/FAIL/SKIP
# lines, as "R1=PASS R2=FAIL". The empty Claude config dir and dead endpoint keep a leaked real CLI unbilled.
assert_lane() {
  local out rc=0 got
  out="$(LANE_MODE="$2" RUN_TL3=on PATH="$FAKEBIN:$PATH" CLAUDE_CONFIG_DIR="$TMP_ROOT/cfg" ANTHROPIC_BASE_URL="http://127.0.0.1:1" \
    bash "$SCRIPT_CHECKOUT_ROOT/bin/run-with-timeout.sh" 120 bash "$SCRIPT_CHECKOUT_ROOT/tests/hooks/$1" 2>&1)" || rc=$?
  got="$(printf '%s\n' "$out" | sed -nE 's/^[[:space:]]*(PASS|FAIL|SKIP): ((R|P|M)[0-9]+):.*/\2=\1/p' | tr '\n' ' ')"
  assert_eq "rc=$rc ${got% }" "rc=$3 $4"
  [ "rc=$rc ${got% }" = "rc=$3 $4" ] || printf '%s\n' "$out" | sed 's/^/    | /'
}

SKILL_LANE=TL3-hook-skill-dispatch-payload.sh
CODEGRAPH_LANE=TL3-codegraph-cli-contract.sh

case_begin "skill-dispatch-first-launch-failure-is-skip" "tests/hooks/TL3-hook-skill-dispatch-payload.sh"
assert_lane "$SKILL_LANE" launch-fails 0 "R1=PASS R2=SKIP"
case_end

case_begin "skill-dispatch-r4-without-a-recorded-dispatch-is-fail" "tests/hooks/TL3-hook-skill-dispatch-payload.sh"
assert_lane "$SKILL_LANE" silent 1 "R1=PASS R2=SKIP P3=SKIP R4=FAIL"
case_end

case_begin "skill-dispatch-second-launch-failure-is-fail" "tests/hooks/TL3-hook-skill-dispatch-payload.sh"
assert_lane "$SKILL_LANE" r4-fails 1 "R1=PASS R2=PASS P3=PASS R4=FAIL"
case_end

case_begin "skill-dispatch-passes-when-every-launch-dispatches" "tests/hooks/TL3-hook-skill-dispatch-payload.sh"
assert_lane "$SKILL_LANE" works 0 "R1=PASS R2=PASS P3=PASS R4=PASS"
case_end

case_begin "codegraph-init-failure-alone-is-skip" "tests/hooks/TL3-codegraph-cli-contract.sh"
assert_lane "$CODEGRAPH_LANE" version-ok 77 "M37=PASS M38=PASS"
case_end

case_begin "codegraph-init-failure-does-not-hide-an-earlier-fail" "tests/hooks/TL3-codegraph-cli-contract.sh"
assert_lane "$CODEGRAPH_LANE" version-broken 1 "M37=FAIL M38=PASS"
case_end

echo ""
echo "Results: $PASS passed, $FAIL failed"
[[ "$FAIL" -eq 0 ]]
