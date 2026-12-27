#!/usr/bin/env bash
# precheck-companions.sh — companion pre-check for clarify-intent CI-2b: runs precheck-companions/worker.sh
# and always ends it. Args: see worker.sh; `--print-limits` prints the two limits instead.
# stdout: RUN_ID=<id>, STATUS=<complete|partial|skipped|failed>, then the rows worker.sh describes.
# exit: 0 candidates; 1 none, or not a GitHub repository (STATUS=skipped); 2 usage / unresolved control dir;
#   3 partial, the rows are valid (there may be none); 4 failed, no candidate rows.
# At OUTER_STOP_SEC the registered processes are stopped; OUTER_TIMEOUT_SEC is the backstop for a stop
# that did not work (why in this order: companion-stop.sh). Both end as `NOTICE outer-kill`, exit 4.
set -uo pipefail

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
LIB="$SCRIPT_CHECKOUT_ROOT/bin/github-issues/lib"
# shellcheck source=../../../bin/lib/timed-exec.sh
. "$SCRIPT_CHECKOUT_ROOT/bin/lib/timed-exec.sh"

OUTER_STOP_SEC=80
OUTER_TIMEOUT_SEC=86
[[ ! "${COMPANION_OUTER_STOP_SEC:-}" =~ ^[1-9][0-9]*$ ]] || OUTER_STOP_SEC="$COMPANION_OUTER_STOP_SEC"
[[ ! "${COMPANION_OUTER_TIMEOUT_SEC:-}" =~ ^[1-9][0-9]*$ ]] || OUTER_TIMEOUT_SEC="$COMPANION_OUTER_TIMEOUT_SEC"

if [[ "${1:-}" == --print-limits ]]; then
    printf 'OUTER_STOP_SEC=%s\nOUTER_TIMEOUT_SEC=%s\n' "$OUTER_STOP_SEC" "$OUTER_TIMEOUT_SEC"
    exit 0
fi

RUN_ID="$(date +%Y%m%dT%H%M%S)-$$-$RANDOM"

# finish_failed <exit code> [more lines]
finish_failed() {
    printf 'RUN_ID=%s\nSTATUS=failed\n%s' "$RUN_ID" "${2:-}"
    exit "$1"
}

if ! command -v timeout >/dev/null 2>&1 && ! command -v perl >/dev/null 2>&1; then
    echo "[companion] neither timeout nor perl found: the pre-check could not be stopped, so it is not started" >&2
    finish_failed 4
fi

if ! TMPD="$(mktemp -d "${TMPDIR:-/tmp}/precheck-companions.XXXXXX")" || ! mkdir "$TMPD/pids"; then
    echo "[companion] no temporary directory" >&2
    finish_failed 4
fi
export COMPANION_PID_DIR="$TMPD/pids"
unset COMPANION_NAME_PREFIX

# On Windows a file of a process that has just ended can stay locked for a moment.
cleanup() {
    local _
    for _ in 1 2 3 4 5; do
        rm -rf "$TMPD" 2>/dev/null && return
        sleep 0.2
    done
}
trap cleanup EXIT

# stdin: a line when the worker ended. No line in time, or a supervisor that is gone: stop everything.
outer_timer() {
    if ! read -r -t "$OUTER_STOP_SEC" _; then
        : > "$TMPD/fired"
        bash "$LIB/companion-stop.sh"
        : > "$TMPD/fired.done"
    fi
}

RC=0
exec 9> >(outer_timer >/dev/null 2>&1)
timed_exec --fired-file "$TMPD/expired" "$OUTER_TIMEOUT_SEC" bash "$LIB/companion-launch.sh" worker \
    bash "$SCRIPT_DIR/precheck-companions/worker.sh" --run-id "$RUN_ID" "$@" > "$TMPD/out" 9>&- || RC=$?
# The timer may have ended already.
trap '' PIPE
{ printf 'done\n' >&9; } 2>/dev/null
trap - PIPE
exec 9>&-
for ((i = 0; i < 60; i++)); do
    [[ -e "$TMPD/fired" && ! -e "$TMPD/fired.done" ]] || break
    sleep 0.1
done
bash "$LIB/companion-stop.sh" || echo "[companion] a process of the pre-check could not be stopped" >&2

if [[ -e "$TMPD/fired" || -e "$TMPD/expired" ]]; then
    echo "[companion] REASON=outer-kill limit=${OUTER_STOP_SEC}s" >&2
    finish_failed 4 $'NOTICE\touter-kill\n'
fi
if [[ ! -s "$TMPD/out" ]]; then
    [[ "$RC" -eq 2 ]] || { echo "[companion] the worker ended with $RC and no result" >&2; RC=4; }
    finish_failed "$RC"
fi
cat "$TMPD/out"
exit "$RC"
