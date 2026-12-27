#!/usr/bin/env bash
# bin/github-issues/lib/companion-stop.sh [--name <name>] — ends what companion-launch.sh registered in
# COMPANION_PID_DIR, and keeps more from starting. No name = everything; --name wip = wip and wip.*.
# Exit: 0 = nothing registered is left, 1 = something is left after 5 s, 2 = usage or no directory.
# Order: mark, list, stop. Run it before a watchdog's TERM: on Windows a signal can remove the Git Bash
# PID and leave the native process it became, and then nothing leads to that process any more.
# On Windows the tree is frozen (SIGSTOP) before taskkill: a child whose parent ends in the middle of fork()
# stays, and nothing leads to it. A stop takes effect after the fork, when the child can be seen.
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
TREE=()
FROZEN=()
ending() { [[ -n "$TASKKILL_PID" ]] && alive "$TASKKILL_PID"; }

# freeze_tree — TREE[pid]=winpid: PIDS and all Git Bash processes under them, standing still. One listing at
# least; no new one after 3 s, which leaves taskkill the rest of the limit.
freeze_tree() {
    local line pid grew i
    local row='^. *([0-9]+) +([0-9]+) +[0-9]+ +([0-9]+) +[^/<]*(.*)$'
    local -a parent=() win=() native=() self=() busy=()
    TREE=()
    while :; do
        parent=() win=() native=() self=()
        while IFS= read -r -t 2 line; do
            [[ "$line" =~ $row && "${BASH_REMATCH[4]}" != '<defunct>'* ]] || continue
            pid="${BASH_REMATCH[1]}"
            parent[pid]="${BASH_REMATCH[2]}" win[pid]="${BASH_REMATCH[3]}"
            # A native program (by its path) never stops, and writes to its stderr when told to.
            case "${BASH_REMATCH[4]}" in /[a-zA-Z]/*|/mingw*|//*) native[pid]=1 ;; esac
        done < <(ps -e 2>/dev/null)
        # A listing without this script is no listing.
        [[ -n "${win[$$]:-}" ]] || break
        pid=$$
        while [[ -n "${parent[pid]:-}" && -z "${self[pid]:-}" ]]; do self[pid]=1 pid="${parent[pid]}"; done
        TREE=()
        for pid in "${PIDS[@]}"; do
            [[ -z "${win[pid]:-}" || -n "${self[pid]:-}" ]] || TREE[pid]="${win[pid]}"
        done
        grew=1
        while [[ -n "$grew" ]]; do
            grew=""
            for pid in "${!win[@]}"; do
                [[ -z "${TREE[pid]:-}" && -z "${self[pid]:-}" && -n "${TREE[${parent[pid]}]:-}" ]] || continue
                TREE[pid]="${win[pid]}" grew=1
            done
        done
        busy=()
        for pid in "${!TREE[@]}"; do
            [[ -z "${native[pid]:-}" && "${FROZEN[pid]:-}" != still ]] || continue
            busy[pid]=1
            [[ -n "${FROZEN[pid]:-}" ]] || { kill -STOP "$pid" 2>/dev/null; FROZEN[pid]=told; }
        done
        [[ ${#busy[@]} -gt 0 && $SECONDS -lt 3 ]] || break
        # Only a listing begun after all stood still shows every child; ps is slow, so ask /proc before it.
        for ((i = 0; i < 20 && ${#busy[@]} > 0; i++)); do
            for pid in "${!busy[@]}"; do
                line=""
                { IFS= read -r line < "/proc/$pid/stat"; } 2>/dev/null
                [[ "${line##*) }" != T* ]] || { FROZEN[pid]=still; unset "busy[pid]"; }
            done
        done
    done
    for pid in "${PIDS[@]}"; do
        [[ -z "${TREE[pid]:-}" && -z "${self[pid]:-}" ]] || continue
        { IFS= read -r line < "/proc/$pid/winpid"; } 2>/dev/null && TREE[pid]="$line"
    done
}

# Whatever is still there must be able to act on the caller's own kill.
thaw() {
    local pid
    for pid in "${!FROZEN[@]}"; do kill -CONT "$pid" 2>/dev/null; done
}

# end_windows — the whole native tree of every PID, in one taskkill. In the background, as one that does not
# answer must not hold the limit; one at a time, as each takes seconds and several slow each other down.
end_windows() {
    local winpid
    local -a targets=()
    if [[ -n "$TASKKILL_PID" ]]; then
        # PIDS may be older than its end: list again before starting another.
        ending || TASKKILL_PID=""
        return 0
    fi
    trap thaw EXIT
    freeze_tree
    for winpid in "${TREE[@]}"; do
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
