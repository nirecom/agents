#!/usr/bin/env bash
# tests/agents/feature-1682-precheck-supervision.sh
# Tests: skills/clarify-intent/scripts/precheck-companions.sh, skills/clarify-intent/scripts/precheck-companions/worker.sh, bin/github-issues/lib/companion-launch.sh, bin/github-issues/lib/companion-stop.sh, bin/github-issues/wip-state/gh-limited.sh
# Tags: feature-1682, clarify-intent, companion-issues, precheck, TL2, scope:issue-specific, pwsh-not-required
# Serial: stops at fixed wall-clock seconds
# The precheck always ends: whatever hangs, it reports the failure, leaves no process and no stale record.
# TL3 gap (what this test does NOT catch): the real gh binary's process tree, and Linux process groups —
#   no CI runs this file on Linux; run it by hand under WSL.
# Closest-to-action mitigation: WORKFLOW_USER_VERIFIED preflight via
#   bin/check-verification-gate.sh category: skill-orchestration.
set -uo pipefail

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# shellcheck source=tests/lib/harness.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"
# shellcheck source=tests/lib/script-checkout-fixture.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/script-checkout-fixture.sh"
TMP_ROOT="$(make_tmp)"; readonly TMP_ROOT
TOKEN_ALL="standin$$x$RANDOM"; readonly TOKEN_ALL
harness_isolate "$TMP_ROOT/iso"
export TEST_FIXTURE_GROUP=feature-1682-precheck-supervision
# shellcheck source=tests/agents/feature-1682-precheck-supervision/_lib.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/agents/feature-1682-precheck-supervision/_lib.sh"
trap 'cd / && kill_own; rm -rf "$TMP_ROOT"' EXIT

PARTS="$SCRIPT_CHECKOUT_ROOT/tests/agents/feature-1682-precheck-supervision"
ROOT="$TMP_ROOT/checkout"
PRE="$ROOT/skills/clarify-intent/scripts/precheck-companions.sh"
LAUNCH="$ROOT/bin/github-issues/lib/companion-launch.sh"
STOP="$ROOT/bin/github-issues/lib/companion-stop.sh"
mkdir -p "$TMP_ROOT/empty-transcripts" "$TMP_ROOT/c"
build_fixture "$ROOT" || { echo "fixture checkout failed" >&2; exit 1; }
build_tools
harness_git_init "$TMP_ROOT/repo"
git -C "${TMP_ROOT:?}/repo" remote add origin "https://github.com/example-org/widgets.git"
STANDIN="$(np "$PARTS/standin.js")"
RENAME_SHIM="$(np "$PARTS/rename-shim.js")"
export STANDIN RENAME_SHIM CLAUDE_CODE_SESSION_ID="own-sid" CLAUDE_TRANSCRIPT_BASE_DIR="$TMP_ROOT/empty-transcripts"
export WIP_STATE_STATUS_FIELD_ID=FS_status WIP_STATE_SESSION_ID_FIELD_ID=FT_sid PATH="$TMP_ROOT/tools:$PATH"
unset COMPANION_PID_DIR COMPANION_NAME_PREFIX COMPANION_OUTER_STOP_SEC COMPANION_OUTER_TIMEOUT_SEC
cd "$TMP_ROOT/repo" || exit 1

# launch_rc <pid dir> <name> — exit code of a launch, and whether the command ran.
launch_rc() {
    local rc=0
    rm -f "$TMP_ROOT/ran"
    COMPANION_PID_DIR="$1" bash "$LAUNCH" "$2" touch "$TMP_ROOT/ran" 2>/dev/null || rc=$?
    printf '%s %s\n' "$rc" "$([ -e "$TMP_ROOT/ran" ] && echo ran || echo not-started)"
}
# stand <pid dir> <name> <case> — a registered stand-in in the background.
stand() {
    mkdir -p "$TMP_ROOT/c/$3" "$1"
    COMPANION_PID_DIR="$1" bash "$LAUNCH" "$2" node "$STANDIN" "$(np "$TMP_ROOT/c/$3")" "$TOKEN_ALL-$3" 40 </dev/null >/dev/null 2>&1 &
}
# stand_forks <pid dir> <name> <case> <loops> — the same with a bash that forks all the time.
stand_forks() {
    mkdir -p "$TMP_ROOT/c/$3" "$1"
    COMPANION_PID_DIR="$1" bash "$LAUNCH" "$2" bash "$TMP_ROOT/forker.sh" "$TMP_ROOT/c/$3/started" "$TOKEN_ALL-$3" "$4" </dev/null >/dev/null 2>&1 &
}
wait_started() {
    local _
    for _ in $(seq 1 75); do
        [ -s "$TMP_ROOT/c/$1/started" ] && return 0
        [ -f "$LAUNCH" ] || return 1
        sleep 0.2
    done
    return 1
}
stop_rc() {
    local rc=0
    COMPANION_PID_DIR="$1" bash "$STOP" "${@:2}" >/dev/null 2>&1 || rc=$?
    printf '%s\n' "$rc"
}

case_begin "launch-registers-or-refuses" "bin/github-issues/lib/companion-launch.sh"
D="$TMP_ROOT/pids"
mkdir -p "$D"
eq "without a directory the command runs as is" "7 a b|c" "$(bash "$LAUNCH" gh-1 bash -c 'printf "7 %s|%s" "$1" "$2"; exit 7' _ "a b" c 2>/dev/null)"
RC=0
bash "$LAUNCH" gh-1 bash -c 'exit 7' 2>/dev/null || RC=$?
eq "the command's exit code comes back" "7" "$RC"
cat > "$TMP_ROOT/own-pid.sh" <<'OWN_PID'
[ "$(tr -d '[:space:]' < "$COMPANION_PID_DIR/gh-1.pid")" = "$$" ] && echo same
OWN_PID
eq "the running command is the registered PID" "same" "$(COMPANION_PID_DIR="$D" bash "$LAUNCH" gh-1 bash "$TMP_ROOT/own-pid.sh" 2>/dev/null)"
eq "a dotted name is taken" "0 ran" "$(launch_rc "$D" wip.gh-1)"
CONTROL="$(launch_rc "$D" gh-1)"
for name in "" ../gh a..b .a a. a/b "a b"; do
    GOT="$(launch_rc "$D" "$name")"
    eq "name '$name' is refused (a good name runs)" "refused not-started, 0 ran" "$([ "${GOT%% *}" != 0 ] && echo refused) ${GOT#* }, $CONTROL"
done
# The stop came first: nothing may start any more.
touch "$D/STOP.wip"
eq "stopped name: wip" "125 not-started" "$(launch_rc "$D" wip)"
eq "stopped name: the inner gh of wip" "125 not-started" "$(launch_rc "$D" wip.gh-1)"
eq "stopped name: gh-1 is not covered" "0 ran" "$(launch_rc "$D" gh-1)"
eq "stopped name: wip-2 is not covered" "0 ran" "$(launch_rc "$D" wip-2)"
touch "$D/STOP"
eq "stop for all: gh-1" "125 not-started" "$(launch_rc "$D" gh-1)"
eq "stop for all: the inner gh of wip" "125 not-started" "$(launch_rc "$D" wip.gh-9)"
eq "the directory is gone: nothing starts" "125 not-started" "$(launch_rc "$TMP_ROOT/no-such-dir" gh-1)"
case_end

case_begin "stop-ends-what-is-registered" "bin/github-issues/lib/companion-stop.sh"
eq "no directory variable: exit 2" "2" "$(stop_rc "")"
mkdir -p "$TMP_ROOT/p-empty" "$TMP_ROOT/p-scope"
eq "an unknown option: exit 2" "2" "$(stop_rc "$TMP_ROOT/p-empty" --bogus)"
eq "nothing registered: exit 0" "0" "$(stop_rc "$TMP_ROOT/p-empty")"
eq "the mark is there afterwards" "yes" "$([ -e "$TMP_ROOT/p-empty/STOP" ] && echo yes || echo no)"
stand "$TMP_ROOT/p-scope" gh-1 scope-gh
stand "$TMP_ROOT/p-scope" wip scope-wip
stand "$TMP_ROOT/p-scope" wip.gh-1 scope-inner
wait_started scope-gh; wait_started scope-wip; wait_started scope-inner
eq "all three stand-ins run" "yes yes yes" "$(noted scope-gh started) $(noted scope-wip started) $(noted scope-inner started)"
eq "--name wip: exit 0" "0" "$(stop_rc "$TMP_ROOT/p-scope" --name wip)"
snapshot 'scope-(wip|inner)'
eq_left "--name wip ends wip and its inner gh, and leaves the other gh" "gh:yes wip:0 inner:0" "gh:$([ "$(left scope-gh)" != 0 ] && echo yes) wip:$(left scope-wip) inner:$(left scope-inner)" 'scope-[a-z]+'
# w rows come from list_windows alone, and a stand-in notes its Windows pid: /proc cannot stand in for that list.
if [ -r "/proc/$$/winpid" ]; then
    eq_left "the Windows list alone shows the running native stand-in" "1" "$(listed scope-gh | grep -c "^w$(head -1 "$TMP_ROOT/c/scope-gh/started")"$'\t')" scope-gh
else
    skip "the Windows list alone shows the running native stand-in: only Windows has native processes outside the shell's own list"
fi
# The other gh is a real leftover here: the list is kept for the next case.
LEAK_OUT="$(dry_checks eq_left "gone" "0" "$(left scope-gh)" scope-gh)"
T0=$SECONDS
RC="$(stop_rc "$TMP_ROOT/p-scope")"
SPENT=$((SECONDS - T0))
eq "stop for all: exit 0 within the 5 s and some start-up" "0 yes" "$RC $([ "$SPENT" -lt 9 ] && echo yes || echo "no: ${SPENT}s")"
snapshot scope-gh
eq_left "stop for all: the stand-in ran and is gone" "yes 0" "$(noted scope-gh started) $(left scope-gh)" scope-gh
case_end

case_begin "leftover-check-sees-a-leak-and-a-missing-list" "bin/github-issues/lib/companion-stop.sh"
eq "a stand-in left running fails the check" "0 1" "$(tail -1 <<<"$LEAK_OUT")"
eq "and its line is shown" "yes" "$(grep -qE "^  running: [wp][0-9]+.*standin\.js.*$TOKEN_ALL-scope-gh" <<<"$LEAK_OUT" && echo yes || echo "no: $LEAK_OUT")"
OUT="$(LISTERS=(leak_list); SETTLE_SEC=1; dry_checks leak_check)"
eq "a process that does not end still fails it after the wait" "0 1" "$(tail -1 <<<"$OUT")"
OUT="$(LISTERS=(true false); LIST_SEC=1; dry_checks unlisted_checks 2>&1)"
eq "with one list missing no check passes" "0 2" "$(tail -1 <<<"$OUT")"
eq "both checks and the clean-up say why" "3" "$(grep -c 'the process list could not be taken' <<<"$OUT")"
OUT="$(LISTERS=(late_list); dry_checks leak_check)"
eq "a list that comes late and a process that still ends are waited for" "1 0" "$(tail -1 <<<"$OUT")"
eq "a list cut short is a failed one" "1 1 1" "$(cut_short list_windows powershell) $(cut_short list_proc mapfile) $(cut_short list_ps ps)"
case_end

case_begin "silent-taskkill-does-not-hold-the-stop" "bin/github-issues/lib/companion-stop.sh"
if [ -r "/proc/$$/winpid" ]; then
    # The stand-in is a child of the fake, so it keeps whatever output the fake was given.
    mkdir -p "$TMP_ROOT/slow" "$TMP_ROOT/c/tk"
    cat > "$TMP_ROOT/slow/taskkill" <<'TASKKILL'
#!/usr/bin/env bash
[ -z "${HELD_PID:-}" ] || sed 's/.*) \(.\).*/\1/' "/proc/$HELD_PID/stat" > "$CASE_DIR/held"
node "$STANDIN" "$CASE_DIR" "$TOKEN" 40
TASKKILL
    chmod +x "$TMP_ROOT/slow/taskkill"
    pre tk-pre gh 5 PATH="$TMP_ROOT/slow:$PATH" &
    PRE_PID=$!
    stand "$TMP_ROOT/p-tk" gh-1 tk-gh
    stand_forks "$TMP_ROOT/p-tk" gh-2 tk-forks 1
    wait_started tk-gh; wait_started tk-forks
    HELD_PID="$(cat "$TMP_ROOT/p-tk/gh-2.pid")"
    T0=$SECONDS
    RC=0
    OUT="$(HELD_PID="$HELD_PID" CASE_DIR="$(np "$TMP_ROOT/c/tk")" TOKEN="$TOKEN_ALL-tk" COMPANION_PID_DIR="$TMP_ROOT/p-tk" PATH="$TMP_ROOT/slow:$PATH" bash "$STOP" 2>&1)" || RC=$?
    SPENT=$((SECONDS - T0))
    eq "a taskkill that never answers: exit 1, nothing printed" "yes 1 " "$(noted tk started) $RC $OUT"
    eq "the stop still ends after its 5 s, its output closed" "yes" "$([ "$SPENT" -ge 5 ] && [ "$SPENT" -lt 20 ] && echo yes || echo "no: ${SPENT}s")"
    # The caller's own kill comes next: a process left suspended would never act on it.
    STATE="$(until_state "$HELD_PID" '[!T]')"
    kill -TERM "$HELD_PID" 2>/dev/null
    eq "suspended for the taskkill, let go by the stop that gave up, ended by a plain TERM" "T yes gone" \
        "$(cat "$TMP_ROOT/c/tk/held") $(case "$STATE" in ""|T) echo "no: $STATE" ;; *) echo yes ;; esac) $(STATE="$(until_state "$HELD_PID" "")"; echo "${STATE:-gone}")"
    wait "$PRE_PID"
    eq "the pre-check with that taskkill: exit 4, outer-kill" "4 failed 1" "$(rc_of tk-pre) $(status_of tk-pre) $(out tk-pre | grep -cx $'NOTICE\touter-kill')" tk-pre
    # The stop at 5 s cannot end it here; the follow-up kill comes at 11 s, the stand-in's own end at 40 s.
    SPENT="$(cat "$TMP_ROOT/c/tk-pre/spent")"
    eq "the follow-up kill ends it, not the stand-in's own end" "yes yes" "$(noted tk-pre started) $([ "$SPENT" -ge 10 ] && [ "$SPENT" -lt 40 ] && echo yes || echo "no: ${SPENT}s")" tk-pre
    kill_own
else
    skip "silent-taskkill-does-not-hold-the-stop: taskkill is used on Windows only"
fi
case_end

# shellcheck source=tests/agents/feature-1682-precheck-supervision/stop-during-launch.sh
. "$PARTS/stop-during-launch.sh"
# shellcheck source=tests/agents/feature-1682-precheck-supervision/stop-whole-tree.sh
. "$PARTS/stop-whole-tree.sh"

case_begin "stop-at-any-stage-is-reported-as-failure" "skills/clarify-intent/scripts/precheck-companions.sh"
STAGES="resolve gh wip write"
for c in $STAGES; do seed_old_record "$c"; done
pre resolve resolve 10 &
pre gh gh 10 &
pre wip wip 10 &
pre write rows 10 RENAME_MODE=hang PATH="$TMP_ROOT/shim:$PATH" NODE_OPTIONS="--require=$RENAME_SHIM" &
wait
snapshot 'resolve|gh|wip|write'
# Asked by PID too, and before the release: after it the process would end by itself.
RENAMER="$(tr -d '\r' < "$TMP_ROOT/c/write/renamed")"
eq_left "write: the process in the rename is gone while still held" "gone 0" "$(node -e 'try { process.kill(Number(process.argv[1]), 0); console.log("alive"); } catch (e) { console.log(e.code === "ESRCH" ? "gone" : e.code); }' "${RENAMER:-none}") $(left write)" write
touch "$TMP_ROOT/c/write/release"
for c in $STAGES; do expect_outer_kill "$c" 10; done
eq "resolve: stopped before the extraction" "yes no" "$(noted resolve started) $(noted resolve searched)"
eq_left "resolve: its process is gone" "4 0" "$(rc_of resolve) $(left resolve)" resolve
eq_left "gh: its stand-in ran and is gone" "yes 0" "$(noted gh started) $(left gh)" gh
eq_left "wip: its inner gh ran and is gone" "yes 0" "$(noted wip started) $(left wip)" wip
eq "write: stopped in the middle of the record write" "yes" "$(noted write renamed)"
# An old record is never this run's result.
eq "resolve: the old record may stay, its run_id is not this run's" "differs" "$([ -n "$(run_id resolve)" ] && [ "$(rec resolve .run_id)" != "$(run_id resolve)" ] && echo differs)"
for c in gh wip write; do
    eq "$c: no record is left" "4 gone" "$(rc_of "$c") $([ -e "$(record_of "$c")" ] && echo exists || echo gone)" "$c"
done
case_end

case_begin "stop-during-startup-leaves-nothing" "bin/github-issues/wip-state/gh-limited.sh"
for s in 2 3 4; do
    pre "loop-gh-$s" gh-loop "$s" &
    pre "loop-wip-$s" wip-loop "$s" &
    pre "inner-$s" wip "$s" &
done
wait
RCS=""
for s in 2 3 4; do RCS="$RCS$(rc_of "loop-gh-$s")$(rc_of "loop-wip-$s")$(rc_of "inner-$s")"; done
eq "9 stops at start-up: all exit 4 as outer-kill" "444444444 9" "$RCS $(cat "$TMP_ROOT"/c/loop-*/out "$TMP_ROOT"/c/inner-*/out | tr -d '\r' | grep -cx $'NOTICE\touter-kill')"
KILLED="$(cat "$TMP_ROOT"/c/loop-*/err "$TMP_ROOT"/c/inner-*/err | grep -c 'REASON=outer-kill')"
snapshot '(loop-gh|loop-wip|inner)-[0-9]'
eq_left "9 stops at start-up: no process is left" "9 0" "$KILLED $(left '(loop-gh|loop-wip|inner)-[0-9]')" '(loop-gh|loop-wip|inner)-[0-9]'
case_end

case_begin "one-gh-limit-leaves-the-rest-running" "bin/github-issues/wip-state/gh-limited.sh"
pre limit limit -
eq "limit: the run goes on to a partial result" "3 partial" "$(rc_of limit) $(status_of limit)" limit
eq "limit: the silent inner gh ends the WIP check as failed preparation" "1 gh-call-timeout" "$(cat "$TMP_ROOT/c/limit/wip.rc" 2>/dev/null) $(cat "$TMP_ROOT/c/limit/wip.err" 2>/dev/null | tr -d '\r' | sed -n 's/^STOP_REASON=//p')"
eq "limit: the other gh of the run was left alone" "yes" "$(noted limit first-still-alive)"
snapshot limit
eq_left "limit: what still runs at the end is cleaned up" "yes 0" "$(noted limit started) $(left limit)" limit
case_end

case_begin "each-outcome-has-its-exit-code" "skills/clarify-intent/scripts/precheck-companions/worker.sh"
for m in rows none skipped partial partial-none failed; do
    pre "o-$m" "$m" - &
done
pre o-nowrite rows - RENAME_MODE=fail PATH="$TMP_ROOT/shim:$PATH" NODE_OPTIONS="--require=$RENAME_SHIM" &
pre o-nowatch rows - BASH_ENV="$TMP_ROOT/no-watchdog.sh" &
wait
while read -r m want; do
    eq "$m: exit code and status" "$want" "$(rc_of "o-$m") $(status_of "o-$m")" "o-$m"
done <<'OUTCOMES'
rows 0 complete
none 1 complete
skipped 1 skipped
partial 3 partial
partial-none 3 partial
failed 4 failed
nowrite 4 failed
nowatch 4 failed
OUTCOMES
RC=0
OUT="$(bash "$PRE" --seed 2>/dev/null)" || RC=$?
eq "a usage error: exit 2, failed" "2 STATUS=failed" "$RC $(sed -n 2p <<<"$OUT" | tr -d '\r')"
eq "a usage error: RUN_ID comes first" "1" "$(head -1 <<<"$OUT" | tr -d '\r' | grep -cE '^RUN_ID=[A-Za-z0-9_-]+$')"
eq "nowrite: the rename was tried and no record is there" "yes gone" "$(noted o-nowrite renamed) $([ -e "$(record_of o-nowrite)" ] && echo exists || echo gone)"
eq "nowatch: the extraction is not started, and stderr says why" "4 no yes" "$(rc_of o-nowatch) $(noted o-nowatch searched) $(noted o-nowatch err)"
eq "rows: two candidates of 8 columns" "8 8" "$(out o-rows | sed -n '3,$p' | awk -F'\t' '{print NF}' | tr '\n' ' ' | sed 's/ $//')"
eq "partial: the other line kinds pass through" $'UNREADABLE\t203\tgh-failed\nUNREADABLE_REST\t4\nNOTICE\twip-unverified\tcount=1' "$(out o-partial | grep -E '^(UNREADABLE|NOTICE)')"
eq "partial: they are in the record too" "$(run_id o-partial) partial 1:unknown:unverified 203:gh-failed 4 wip-unverified:count=1" \
    "$(rec o-partial '[.run_id, .status, "\(.candidates | length):\(.candidates[0].sibling):\(.candidates[0].wip)", (.unreadable[] | "\(.number):\(.reason)"), .unreadable_rest, (.notices[] | "\(.code):\(.detail)")] | join(" ")')"
case_end

case_begin "the-record-is-the-last-run" "skills/clarify-intent/scripts/precheck-companions/worker.sh"
FIRST="$(run_id o-rows)"
eq "the first run's record carries its RUN_ID" "0 ${FIRST:-<missing>}" "$(rc_of o-rows) $(rec o-rows .run_id)"
pre o-rows rows -
SECOND="$(run_id o-rows)"
eq "the second run has its own RUN_ID" "differs" "$([ -n "$SECOND" ] && [ "$SECOND" != "$FIRST" ] && echo differs)"
eq "the record is the second run's" "${SECOND:-<missing>}" "$(rec o-rows .run_id)"
eq "and it is the only record file, without a leftover temporary one" "0 1" "$(rc_of o-rows) $(find "$(dirname "$(record_of o-rows)")" -name '*precheck*' 2>/dev/null | wc -l | tr -d ' ')"
pre o-rows failed -
eq "a failed run leaves no earlier record behind" "4 gone" "$(rc_of o-rows) $([ -e "$(record_of o-rows)" ] && [ "$(rec o-rows .run_id)" != "$(run_id o-rows)" ] && echo old || echo gone)"
case_end

case_begin "limits-are-printed-and-overridden" "skills/clarify-intent/scripts/precheck-companions.sh"
limits() { env "$@" bash "$PRE" --print-limits 2>/dev/null | tr -d '\r' | tr '\n' ' '; }
eq "the defaults" "OUTER_STOP_SEC=80 OUTER_TIMEOUT_SEC=86 " "$(limits A=1)"
eq "the overrides" "OUTER_STOP_SEC=5 OUTER_TIMEOUT_SEC=11 " "$(limits COMPANION_OUTER_STOP_SEC=5 COMPANION_OUTER_TIMEOUT_SEC=11)"
for bad in 0 -3 x 1.5 ""; do
    eq "override '$bad' falls back to the defaults" "OUTER_STOP_SEC=80 OUTER_TIMEOUT_SEC=86 " "$(limits COMPANION_OUTER_STOP_SEC="$bad" COMPANION_OUTER_TIMEOUT_SEC="$bad")"
done
RC=0
bash "$PRE" --print-limits >/dev/null 2>&1 || RC=$?
eq "--print-limits exits 0" "0" "$RC"
case_end

echo ""
echo "Results: $PASS passed, $FAIL failed"
[ "$FAIL" -eq 0 ]
