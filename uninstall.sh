#!/bin/bash
# uninstall.sh - Takes the cron jobs timers off this PC, then lists what else install.sh left and how to remove it (#3383)
# Usage: ./uninstall.sh [--wait-seconds <n>]   (how long to wait for a registration in progress; default 120)
# Exit: 0 no timer is left / 1 one is left, cannot tell, or may come back / 2 wrong arguments, nothing changed.
# Needs neither node nor git, and pushes nothing. To set the timers up again, run install.sh. Windows: uninstall.ps1.

set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SCHEDULE="$ROOT_DIR/install/linux/cron-jobs-schedule.sh"
CRON_JOBS_DIR="${HOME:?HOME is not set}/.agents/cron-jobs"
LOCK_FILE="$CRON_JOBS_DIR/change.lock"
WAIT_SECONDS=120

usage() {
    echo "uninstall: $1. Nothing was changed." >&2
    echo "Usage: $0 [--wait-seconds <n>]" >&2
    exit 2
}

while [[ $# -gt 0 ]]; do
    case "$1" in
        --wait-seconds)
            if [[ ! "${2:-}" =~ ^[0-9]{1,6}$ ]]; then usage "--wait-seconds needs a number of seconds"; fi
            WAIT_SECONDS=$((10#$2))
            shift 2
            ;;
        *) usage "unknown argument '$1'" ;;
    esac
done

case "$(uname -s)" in
    MINGW*|MSYS*|CYGWIN*) echo "Windows shell environment detected. Use uninstall.ps1 instead." >&2; exit 1 ;;
esac

# json_text <file> <key> — the first string value of <key>; empty when there is none.
json_text() {
    local text pattern="\"$2\":\"([^\"]*)\""
    text="$(tr -d ' \t\r\n' <"$1" 2>/dev/null)" || return 0
    if [[ "$text" =~ $pattern ]]; then printf '%s' "${BASH_REMATCH[1]}"; fi
}

# read_lock — LOCK_PID and LOCK_TOKEN, both empty when the record cannot be read; 1 when there is no lock.
read_lock() {
    local text pattern='"pid":([0-9]+)'
    LOCK_PID="" LOCK_TOKEN=""
    [[ -e "$LOCK_FILE" ]] || return 1
    text="$(tr -d ' \t\r\n' <"$LOCK_FILE" 2>/dev/null)" || return 0
    if [[ "$text" =~ $pattern ]]; then LOCK_PID="${BASH_REMATCH[1]}"; fi
    pattern='"token":"([^"]+)"'
    if [[ -n "$LOCK_PID" && "$text" =~ $pattern ]]; then LOCK_TOKEN="${BASH_REMATCH[1]}"; else LOCK_PID=""; fi
}

# wait_for_owner — 0 once the first owner seen is done. A later owner has seen the mark, so it registers nothing.
wait_for_owner() {
    local owner="" told=false deadline=$((SECONDS + WAIT_SECONDS))
    while read_lock; do
        if [[ -z "$owner" ]]; then owner="$LOCK_TOKEN"; fi
        if [[ -n "$owner" && "$LOCK_TOKEN" != "$owner" ]]; then return 0; fi
        if [[ -n "$LOCK_PID" ]] && ! kill -0 "$LOCK_PID" 2>/dev/null; then return 0; fi
        if [[ "$SECONDS" -ge "$deadline" ]]; then return 1; fi
        if [[ "$told" == false ]]; then
            echo "Waiting for a timer registration in progress (up to $WAIT_SECONDS seconds)..."
            told=true
        fi
        sleep 0.5
    done
}

# how_to_remove <scheduler:name>
how_to_remove() {
    local name="${1#*:}"
    case "$1" in
        launchd:*) echo "  - $1 : launchctl bootout gui/$UID/agents.$name ; rm -f ~/Library/LaunchAgents/agents.$name.plist" ;;
        systemd:*) echo "  - $1 : systemctl --user disable --now $name.timer ; rm -f ~/.config/systemd/user/$name.timer ~/.config/systemd/user/$name.service ; systemctl --user daemon-reload" ;;
        crontab:*) echo "  - $1 : crontab -e , and delete each line that ends with '# agents:$name'" ;;
    esac
}

# 1. The mark: from here on no registration of this PC stays, whichever process makes it.
if ! mkdir -p "$CRON_JOBS_DIR" || ! printf '{"v":1,"at":"%s"}\n' "$(date -u +%Y-%m-%dT%H:%M:%S.000Z)" >"$CRON_JOBS_DIR/uninstalled.json.tmp" \
    || ! mv -f "$CRON_JOBS_DIR/uninstalled.json.tmp" "$CRON_JOBS_DIR/uninstalled.json"; then
    echo "uninstall: could not write $CRON_JOBS_DIR/uninstalled.json; nothing was removed. Fix the cause and run uninstall.sh again." >&2
    exit 1
fi

failed=false
# 2. The registrations still waiting for a later run.
if ! rm -f "$CRON_JOBS_DIR/requests"/*; then
    echo "uninstall: could not empty $CRON_JOBS_DIR/requests" >&2
    failed=true
fi

# 3. The registration in progress, if any.
owner_done=true
wait_for_owner || owner_done=false

# 4. The timers, judged by what the OS holds afterwards.
release_rc=0
release_out="$(bash "$SCHEDULE" release 2>&1)" || release_rc=$?
list_rc=0
list_out="$(bash "$SCHEDULE" list 2>&1)" || list_rc=$?
if [[ "$list_rc" -eq 0 ]]; then
    left="$(printf '%s\n' "$list_out" | sed -n 's/^TIMER=//p')"
else
    left="$(printf '%s\n' "$release_out" | sed -n 's/^LEFTOVER=//p')"
fi

if [[ "$release_rc" -eq 0 && "$list_rc" -eq 0 && -z "$left" ]]; then
    echo "The cron jobs timers are removed from this PC."
else
    failed=true
    echo "uninstall: the cron jobs timers are not all removed." >&2
    printf '%s\n' "$release_out" | sed -n -e '/^LEFTOVER=/d' -e '/./p' >&2
    if [[ "$list_rc" -ne 0 ]]; then
        printf '%s\n' "$list_out" >&2
        echo "What is left could not be read. Fix the cause above and run uninstall.sh again." >&2
    fi
    if [[ -n "$left" ]]; then
        echo "Still registered, and how to remove each one by hand:" >&2
        while IFS= read -r key; do how_to_remove "$key" >&2; done <<<"$left"
    fi
fi
if [[ "$owner_done" == false ]]; then
    failed=true
    echo "uninstall: another process still holds $LOCK_FILE, so a timer may be registered again. Wait for it to end, then run uninstall.sh again." >&2
    echo "If no such process is running, delete that file first." >&2
fi

# 5. What only another PC, or the user, can undo.
if [[ "$(json_text "$CRON_JOBS_DIR/last-read.json" state)" == record ]]; then
    this_pc="$(json_text "$CRON_JOBS_DIR/pc-identifier.json" id)"
    if [[ -n "$this_pc" && "$(json_text "$CRON_JOBS_DIR/last-read.json" pc)" == "$this_pc" ]]; then
        echo ""
        echo "The shared record still names this PC as the one that runs the cron jobs. Run /pm-promote on another PC to take them over."
    fi
fi

echo ""
echo "Not removed by this script (what stays -> how to remove it):"
while IFS='|' read -r step stays how || [[ -n "$step" ]]; do
    if [[ -z "$step" || "$step" == '#'* ]]; then continue; fi
    printf '  - %s->%s\n' "${stays# }" "${how%$'\r'}"
done <"$ROOT_DIR/install/uninstall-leftovers.txt"

if [[ "$failed" == true ]]; then exit 1; fi
