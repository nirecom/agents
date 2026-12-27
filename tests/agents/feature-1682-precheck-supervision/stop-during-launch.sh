#!/usr/bin/env bash
# Tests: skills/clarify-intent/scripts/precheck-companions.sh, skills/clarify-intent/scripts/precheck-companions/worker.sh, bin/github-issues/lib/companion-launch.sh, bin/github-issues/lib/companion-stop.sh
# Tags: feature-1682, clarify-intent, companion-issues, precheck, TL2, scope:issue-specific, pwsh-not-required
# Part of feature-1682-precheck-supervision.sh, which sources harness.sh: a stop that comes while a launch is
# under way. First at two held points, so each one is hit for certain; then real stops at staggered moments.
if [ "${BASH_SOURCE[0]}" = "$0" ]; then echo "stop-during-launch.sh: source only" >&2; exit 1; fi

case_begin "stop-during-launch-starts-nothing" "bin/github-issues/lib/companion-launch.sh"
# Read by the launch's bash: holds it once, right before or right after the registration, until a stop mark
# is there, the PID directory is gone, or (control) the file `go` is there. Notes in `at` what is registered.
cat > "$TMP_ROOT/hold.sh" <<'HOLD'
hold_launch() {
    local pid="" _
    [ ! -e "$HOLD_DIR/at" ] || return 0
    { read -r pid < "$HOLD_PID_FILE"; } 2>/dev/null
    case "$HOLD_AT" in
        before) [[ "$BASH_COMMAND" == *'> "$pid_file"' ]] || return 0 ;;
        after) [ -n "$pid" ] || return 0 ;;
    esac
    if [ "$pid" = "$$" ]; then echo registered; else echo "unregistered$pid"; fi > "$HOLD_DIR/at"
    for _ in $(seq 1 200); do
        [ -d "$COMPANION_PID_DIR" ] && [ ! -e "$HOLD_DIR/go" ] && ! compgen -G "$COMPANION_PID_DIR/STOP*" >/dev/null || return 0
        sleep 0.1
    done
    echo timeout >> "$HOLD_DIR/at"
}
trap hold_launch DEBUG
HOLD
# held <before|after> <name> <stop mark, "dir" or "go"> - what was registered when it was held, then the
# launch's exit code and whether the command ran.
held() {
    local d="$TMP_ROOT/p-held-$1-$2-$3" h="$TMP_ROOT/c/held-$1-$2-$3" rc=0 launch_pid _
    mkdir -p "$d" "$h"
    HOLD_AT="$1" HOLD_DIR="$h" HOLD_PID_FILE="$d/$2.pid" BASH_ENV="$TMP_ROOT/hold.sh" COMPANION_PID_DIR="$d" \
        bash "$LAUNCH" "$2" touch "$h/ran" >/dev/null 2>&1 &
    launch_pid=$!
    for _ in $(seq 1 100); do [ -s "$h/at" ] && break; sleep 0.1; done
    case "$3" in
        dir) rm -rf "$d" ;;
        go) touch "$h/go" ;;
        *) touch "$d/$3" ;;
    esac
    wait "$launch_pid" || rc=$?
    printf '%s %s %s\n' "$(tr '\n' ' ' < "$h/at" | sed 's/ $//')" "$rc" "$([ -e "$h/ran" ] && echo ran || echo not-started)" > "$h/result"
}
HELD="before:unregistered after:registered"
for at in $HELD; do
    for what in gh-1:STOP gh-1:dir gh-1:go wip.gh-1:STOP.wip wip.gh-1:dir; do
        held "${at%:*}" "${what%:*}" "${what#*:}" &
    done
done
wait
for at in $HELD; do
    for what in gh-1:STOP gh-1:dir wip.gh-1:STOP.wip wip.gh-1:dir; do
        eq "${what%:*} held ${at%:*} its registration, then ${what#*:}: refused, never started" "${at#*:} 125 not-started" \
            "$(cat "$TMP_ROOT/c/held-${at%:*}-${what%:*}-${what#*:}/result")"
    done
    eq "held ${at%:*} its registration, then let go without a stop: it runs" "${at#*:} 0 ran" "$(cat "$TMP_ROOT/c/held-${at%:*}-gh-1-go/result")"
done
case_end

case_begin "stop-during-launch-leaves-nothing" "bin/github-issues/lib/companion-stop.sh"
# Real stops, before, into and after the registration: many staggered tries.
# Four at a time: twelve taskkill side by side slow each other past the 5 s one stop has.
race() {
    local d="$TMP_ROOT/p-race-$1"
    stand "$d" "$3" "race-$1"
    sleep "$2"
    stop_rc "$d" > "$TMP_ROOT/c/race-$1/stop-rc"
}
I=0
for delay in 0 0.02 0.04 0.06 0.08 0.1 0.13 0.16 0.2 0.25 0.3 0.4; do
    I=$((I + 1))
    race "$I" "$delay" "$([ $((I % 2)) -eq 0 ] && echo wip.gh-1 || echo gh-1)" &
    [ $((I % 4)) -ne 0 ] || wait
done
sleep 1
RCS="$(cat "$TMP_ROOT"/c/race-*/stop-rc | tr -d '\n')"
eq "12 stops during a launch: each reports that nothing is left" "000000000000" "$RCS"
snapshot 'race-[0-9]+'
eq_left "12 stops during a launch: no stand-in is left" "000000000000 0" "$RCS $(left 'race-[0-9]+')" 'race-[0-9]+'
[ -n "$LIST_OK" ] && [ -z "$LIST" ] || kill_own
case_end
