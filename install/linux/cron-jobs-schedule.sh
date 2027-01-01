#!/bin/bash
# cron-jobs-schedule.sh - The cron jobs' OS timer: what the OS holds, one registration, removal (#3383)
# Usage: cron-jobs-schedule.sh list
#        cron-jobs-schedule.sh register --name <timer> --times "H:MM;H:MM" [--node <path>] [--bash <path>] [--timer <own>]
#        cron-jobs-schedule.sh release [--keep <scheduler>:<timer>] [--timer <own>]
# Exit: 0 done / 1 failed, or something is left / 2 wrong arguments, nothing changed / 3 list: cannot tell.
# <own> is the timer this run was started by; it is removed last. bin/cron-jobs reconcile decides what to call.
# The timer runs this checkout's bin/cron-jobs. Windows: install/win/cron-jobs-schedule.ps1.

set -euo pipefail

SCRIPT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
HOME_DIR="${HOME:?HOME is not set}"
OS_NAME="$(uname -s)"
NEW_TIMER_NAMES=(cron-jobs cron-jobs.a cron-jobs.b)
TIMER_NAMES=("${NEW_TIMER_NAMES[@]}")
MARKER_FILES=(cron-jobs-install.json)
# --- BEGIN temporary: nightly-jobs → cron-jobs migration added 2026-12-31 ---
# deletion-condition: every PC is confirmed to run only the cron-jobs timers after #3383 merges; removed in a separate issue
TIMER_NAMES+=(nightly-jobs audit-test-debt)
MARKER_FILES+=(nightly-install.json)
# --- END temporary: nightly-jobs → cron-jobs migration ---

# The caller may be killed while a removal is half done: keep going without its pipe or terminal.
trap '' PIPE HUP

PARTS="$SCRIPT_ROOT/install/linux/cron-jobs-schedule"
# shellcheck source=install/linux/lib/stable-node.sh
. "$SCRIPT_ROOT/install/linux/lib/stable-node.sh"
# shellcheck source=install/linux/cron-jobs-schedule/common.sh
. "$PARTS/common.sh"
# shellcheck source=install/linux/cron-jobs-schedule/launchd.sh
. "$PARTS/launchd.sh"
# shellcheck source=install/linux/cron-jobs-schedule/systemd.sh
. "$PARTS/systemd.sh"
# shellcheck source=install/linux/cron-jobs-schedule/crontab.sh
. "$PARTS/crontab.sh"

usage() {
    note "$1. Nothing was changed."
    note "Usage: $0 list | register --name <timer> --times \"H:MM;H:MM\" [--node <path>] [--bash <path>] [--timer <own>] | release [--keep <scheduler>:<timer>] [--timer <own>]"
    exit 2
}

one_of() {
    local want="$1" item
    shift
    for item in "$@"; do if [[ "$item" == "$want" ]]; then return 0; fi; done
    return 1
}

COMMAND="${1:-}"
case "$COMMAND" in
    list|register|release) shift ;;
    "") usage "no command" ;;
    *) usage "unknown command '$COMMAND'" ;;
esac

NAME="" WANT_TIMES="" JOB_NODE="" JOB_BASH="" OWN="" KEEP="" KEEP_GIVEN=false
while [[ $# -gt 0 ]]; do
    case "$COMMAND $1" in
        "register --name"|"register --times"|"register --node"|"register --bash"|"register --timer"|"release --keep"|"release --timer") ;;
        *) usage "unexpected argument '$1' for $COMMAND" ;;
    esac
    if [[ $# -lt 2 || -z "$2" ]]; then usage "$1 needs a value"; fi
    case "$1" in
        --name) NAME="$2" ;;
        --times) WANT_TIMES="$2" ;;
        --node) JOB_NODE="$2" ;;
        --bash) JOB_BASH="$2" ;;
        --timer) OWN="$2" ;;
        --keep) KEEP="$2" KEEP_GIVEN=true ;;
    esac
    shift 2
done

if [[ -n "$OWN" ]] && ! one_of "$OWN" "${TIMER_NAMES[@]}"; then usage "unknown timer '$OWN'"; fi
if [[ "$KEEP_GIVEN" == true ]]; then
    case "$OS_NAME ${KEEP%%:*}" in
        "Darwin launchd"|*" crontab") ;;
        "Darwin systemd") usage "--keep '$KEEP' names a scheduler this OS does not have" ;;
        *" systemd") ;;
        *) usage "--keep '$KEEP' is not <scheduler>:<timer> for this OS" ;;
    esac
    if [[ "$KEEP" != *:* ]] || ! one_of "${KEEP#*:}" "${TIMER_NAMES[@]}"; then usage "--keep '$KEEP' names no known timer"; fi
fi

case "$COMMAND" in
    list)
        list_all
        if [[ ${#PROBE_WHY[@]} -gt 0 ]]; then
            for why in "${PROBE_WHY[@]}"; do note "$why"; done
            exit 3
        fi
        print_records
        ;;
    register)
        if [[ -z "$NAME" ]]; then usage "register needs --name"; fi
        if [[ -z "$WANT_TIMES" ]]; then usage "register needs --times"; fi
        if ! one_of "$NAME" "${NEW_TIMER_NAMES[@]}"; then usage "unknown timer '$NAME'"; fi
        TIMES="$(normal_times "$WANT_TIMES")" || usage "--times '$WANT_TIMES' is not a list of H:MM separated by ';'"
        do_register || exit 1
        ;;
    release)
        do_release "$OWN" "$KEEP" || exit 1
        ;;
esac
