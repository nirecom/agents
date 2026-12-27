#!/usr/bin/env bash
# bin/github-issues/lib/companion-stop.sh [--name <name>] — ends what companion-launch.sh registered in
# COMPANION_PID_DIR, and keeps more from starting. No name = everything; --name wip = wip and wip.*.
# Exit: 0 = nothing registered is left, 1 = something is left after 5 s, 2 = usage or no directory.
# Order: mark, list, stop. Run it before a watchdog's TERM: on Windows a signal can remove the Git Bash
# PID and leave the native process it became, and then nothing leads to that process any more.
set -uo pipefail

name=""
if [[ $# -gt 0 ]]; then
    if [[ $# -ne 2 || "$1" != --name || ! "$2" =~ ^[A-Za-z0-9_-]+(\.[A-Za-z0-9_-]+)*$ ]]; then
        echo "Usage: companion-stop.sh [--name <name>]" >&2
        exit 2
    fi
    name="$2"
fi
dir="${COMPANION_PID_DIR:-}"
if [[ -z "$dir" || ! -d "$dir" ]]; then
    echo "companion-stop.sh: COMPANION_PID_DIR is not a directory" >&2
    exit 2
fi

{ : > "$dir/STOP${name:+.$name}"; } 2>/dev/null || { echo "companion-stop.sh: cannot write the stop mark" >&2; exit 2; }

# alive <pid> — a zombie, which only waits for its parent, counts as gone.
alive() {
    local stat=""
    kill -0 "$1" 2>/dev/null || return 1
    if { IFS= read -r stat < "/proc/$1/stat"; } 2>/dev/null; then
        [[ "${stat##*) }" != Z* ]] || return 1
    fi
    return 0
}

# list_alive — PIDS: the registered processes that still run. Drops the files of those that ended, so
# that a later stop cannot hit a reused PID.
list_alive() {
    local file pid
    local -a files=("$dir"/*.pid)
    [[ -z "$name" ]] || files=("$dir/$name.pid" "$dir/$name".*.pid)
    PIDS=()
    for file in "${files[@]}"; do
        pid=""
        { IFS= read -r pid < "$file"; } 2>/dev/null
        # An empty file is a registration under way: it sees the mark and starts nothing.
        [[ "$pid" =~ ^[1-9][0-9]*$ ]] || continue
        if alive "$pid"; then PIDS+=("$pid"); else rm -f "$file"; fi
    done
}

TASKKILL_PID=""
ending() { [[ -n "$TASKKILL_PID" ]] && alive "$TASKKILL_PID"; }

# end_windows — the whole native tree of every PID, in one taskkill. In the background, as one that does not
# answer must not hold the limit; one at a time, as each takes seconds and several slow each other down.
end_windows() {
    local pid winpid
    local -a targets=()
    if [[ -n "$TASKKILL_PID" ]]; then
        # PIDS may be older than its end: list again before starting another.
        ending || TASKKILL_PID=""
        return 0
    fi
    for pid in "${PIDS[@]}"; do
        winpid=""
        { IFS= read -r winpid < "/proc/$pid/winpid"; } 2>/dev/null
        [[ "$winpid" =~ ^[1-9][0-9]*$ ]] && targets+=(/PID "$winpid")
    done
    [[ ${#targets[@]} -gt 0 ]] || return 0
    MSYS2_ARG_CONV_EXCL='*' taskkill /T /F "${targets[@]}" </dev/null >/dev/null 2>&1 &
    TASKKILL_PID=$!
    disown "$TASKKILL_PID" 2>/dev/null
}

end_posix() {
    local pid
    for pid in "${PIDS[@]}"; do
        kill "-$1" -- "-$pid" 2>/dev/null || kill "-$1" "$pid" 2>/dev/null
    done
}

# A taskkill under way may still have the children of an ended process to end.
# 6, because SECONDS can tick right after the start: this leaves at least the full 5 s.
while list_alive; [[ $SECONDS -lt 6 ]] && { [[ ${#PIDS[@]} -gt 0 ]] || ending; }; do
    if [[ ${#PIDS[@]} -eq 0 ]]; then
        :
    elif [[ -r "/proc/$$/winpid" ]]; then
        end_windows
    elif [[ $SECONDS -lt 3 ]]; then
        end_posix TERM
    else
        end_posix KILL
    fi
    sleep 0.1
done
! ending || kill -KILL "$TASKKILL_PID" 2>/dev/null
[[ ${#PIDS[@]} -eq 0 ]]
