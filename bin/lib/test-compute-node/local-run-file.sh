#!/usr/bin/env bash
# One run-tests baseline re-run on the local test compute node (#2488; the body rtb_exec_one ran
# in-process before). Usage: local-run-file.sh <wt> <rel-path> <timeout> <logdir> <seq>.
# Launches through run_all_exec (<wt>/bin/lib/run-all-launch.sh when present, else this checkout's),
# with a per-run isolation dir and a +10 s watchdog over the launcher's own TIMEOUT. Leaves
# <logdir>/<seq>.{state,timedout,unrunnable,unsupported,decoyhit,nolaunch,res,out,err} and the
# exit code in <logdir>/<seq>.rc. Exit: that code, or 2 when the test was never launched.
# The carried keys (RUN_TL3, RUN_TL4, TL3_MODEL, TL3_LAUNCH_LEDGER) come from run_all_carried_read of this checkout's launcher (environment first).

RTB_EXEC_LIB_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)" || exit 2
# shellcheck source=bin/lib/run-tests-baseline-exec.sh
. "$RTB_EXEC_LIB_DIR/run-tests-baseline-exec.sh" || exit 2
# The caller's HOME, PATH, ... exactly as rtb_exec_one had them before the hop through node.
rtb_exec_hop_restore

wt="${1:-}" rel="${2:-}" timeout="${3:-}" logdir="${4:-}" i="${5:-}"
[ -n "$wt" ] && [ -n "$rel" ] && [ -n "$logdir" ] || exit 2
case "$i" in ''|*[!0-9]*) exit 2 ;; esac
case "$timeout" in ''|*[!0-9]*) timeout="$RTB_TIMEOUT_DEFAULT" ;; esac
mkdir -p "$logdir" 2>/dev/null || exit 2

launcher="$wt/bin/lib/run-all-launch.sh"
[ -f "$launcher" ] || launcher="$RTB_EXEC_LIB_DIR/run-all-launch.sh"
[ -f "$launcher" ] || exit 2
# The carried keys are read here, from this checkout's launcher and before any root decoy
# (#2997). The command substitution keeps its functions out of this shell, so the declare -F
# checks below still see only the base launcher.
carried=""
cur="$RTB_EXEC_LIB_DIR/run-all-launch.sh"
if [ -f "$cur" ]; then
    # shellcheck source=bin/lib/run-all-launch.sh
    carried="$( . "$cur" >/dev/null 2>&1 && run_all_carried_read 2>/dev/null )" || carried=""
fi
# Per-run workflow/plans/transcript dirs: a base test must never resolve the live
# session or write real workflow state. HOME stays; build caches live in the host temp area.
iso="$(mktemp -d 2>/dev/null)" || exit 2
if command -v cygpath >/dev/null 2>&1; then iso="$(cygpath -m "$iso")"; fi
mkdir -p "$iso/workflow" "$iso/plans" "$iso/transcripts" 2>/dev/null || { rm -rf "$iso"; exit 2; }

rm -f "$logdir/$i.timedout" "$logdir/$i.nolaunch" "$logdir/$i.unsupported" "$logdir/$i.decoyhit" \
    "$logdir/$i.state" "$logdir/$i.unrunnable" "$logdir/$i.rc"
# The result dir, as tests/run-all.sh gives it: cases.tsv and fail-details.tsv land there (#2956).
rm -rf "$logdir/$i.res"
mkdir -p "$logdir/$i.res" 2>/dev/null || { rm -rf "$iso"; exit 2; }

# Job control gives each background job its own process group, so the watchdog
# can take down the whole test tree, not just the launching subshell.
set -m
(
    # Base code is sourced only in this subshell; a setup failure is flagged apart from the test's exit code.
    # shellcheck source=bin/lib/run-all-launch.sh
    . "$launcher" || { : >"$logdir/$i.nolaunch"; exit 2; }
    cd "$wt" || { : >"$logdir/$i.nolaunch"; exit 2; }
    unset CLAUDE_SESSION_ID CLAUDE_CODE_SESSION_ID CLAUDE_ENV_FILE
    unset RUN_ALL_EXEC_STATE RUN_ALL_EXEC_MISSING RUN_ALL_EXEC_LAUNCHED RUN_ALL_EXEC_HITS
    export WORKFLOW_STATE_DIR="$iso/workflow" \
        WORKFLOW_PLANS_DIR="$iso/plans" CLAUDE_TRANSCRIPT_BASE_DIR="$iso/transcripts" \
        RUN_ALL_TIMEOUT_SECONDS="$timeout"
    while IFS= read -r line; do
        # shellcheck disable=SC2163  # line holds KEY=VALUE
        if [ -n "$line" ]; then export "$line"; fi
    done <<<"$carried"
    # The base test finds its tools from its own checkout; the launcher's decoy pin
    # makes any reach through a root variable visible instead of silently working.
    if declare -F run_all_pin_root_decoy >/dev/null 2>&1; then
        run_all_pin_root_decoy || { : >"$logdir/$i.nolaunch"; exit 2; }
    fi
    # The isolation dir is the run root, with the command guard and worktree change
    # detection as in tests/run-all.sh (a base launcher without them gets the decoy only).
    if declare -F test_run_root_ensure >/dev/null 2>&1 && declare -F run_all_pin_command_guard >/dev/null 2>&1; then
        export TEST_RUN_ROOT="$iso"
        test_run_root_ensure || { : >"$logdir/$i.nolaunch"; exit 2; }
        run_all_pin_command_guard || { : >"$logdir/$i.nolaunch"; exit 2; }
    fi
    if declare -F run_all_pin_worktree_change_detect >/dev/null 2>&1; then
        run_all_pin_worktree_change_detect "$logdir/$i.worktree-change" || { : >"$logdir/$i.nolaunch"; exit 2; }
    fi
    run_all_exec "$wt/$rel" "$logdir/$i.out" "$logdir/$i.err" "$logdir/$i.res"
    rc=$?
    [ "$rc" = 78 ] && [ "${RUN_ALL_EXEC_LAUNCHED:-1}" = 0 ] && : >"$logdir/$i.unsupported"
    # The launcher could not set the test up (its own rc 2): the test never ran, so no verdict.
    [ "$rc" = 2 ] && [ "${RUN_ALL_EXEC_LAUNCHED:-1}" = 0 ] && : >"$logdir/$i.nolaunch"
    if [ -n "${RUN_ALL_EXEC_STATE:-}" ]; then
        printf '%s\n' "$RUN_ALL_EXEC_STATE" >"$logdir/$i.state"
        [ "$RUN_ALL_EXEC_STATE" = TIMEOUT ] && : >"$logdir/$i.timedout"
        [ "$RUN_ALL_EXEC_STATE" = UNRUNNABLE ] \
            && printf '%s\n' "${RUN_ALL_EXEC_MISSING:-unknown}" >"$logdir/$i.unrunnable"
    fi
    # A base test with a decoy, guard or worktree change hit is not a valid green, as in tests/run-all.sh.
    report=""
    if declare -F run_all_hit_report >/dev/null 2>&1; then report=run_all_hit_report
    elif declare -F run_all_root_decoy_report >/dev/null 2>&1; then report=run_all_root_decoy_report
    fi
    if [ -n "$report" ]; then
        "$report" 2>>"$logdir/$i.err" || { : >"$logdir/$i.decoyhit"; [ "$rc" = 0 ] && rc=1; }
    fi
    # A hit the launcher already claimed for this test consumed its record, so the report above cannot see it.
    if [ "${RUN_ALL_EXEC_HITS:-0}" -gt 0 ] 2>/dev/null; then
        : >"$logdir/$i.decoyhit"
        [ "$rc" = 0 ] && rc=1
    fi
    exit "$rc"
)</dev/null >/dev/null 2>&1 &
cpid=$!
(
    sleep "$((timeout + 10))"
    : >"$logdir/$i.timedout"
    rtb_exec_kill_group "$cpid" TERM
    sleep 2
    rtb_exec_kill_group "$cpid" KILL
) </dev/null >/dev/null 2>&1 &
wpid=$!
set +m

wait "$cpid" 2>/dev/null
rc=$?
rtb_exec_kill_group "$wpid" TERM
wait "$wpid" 2>/dev/null || true
rm -rf "$iso" 2>/dev/null || true
printf '%s\n' "$rc" >"$logdir/$i.rc"
[ -e "$logdir/$i.nolaunch" ] && exit 2
exit "$rc"
