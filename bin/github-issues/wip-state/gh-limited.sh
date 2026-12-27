#!/bin/bash
# bin/github-issues/wip-state/gh-limited.sh — a `gh` function that counts and limits every gh call.
# Sourced by cmd-check-many.sh only; the other verbs keep the plain gh.
# Counts go through files, because most calls run inside $(...).
# Env: COMPANION_PID_DIR (one of its own when absent), COMPANION_NAME_PREFIX (registered name prefix).

_GHL_LIB="$(cd "$(dirname "${BASH_SOURCE[0]}")/../lib" && pwd)"
# shellcheck source=../../lib/timed-exec.sh
. "$_GHL_LIB/../../lib/timed-exec.sh"

# gh_limited_init <max calls, 0 = no limit> <seconds per call>
gh_limited_init() {
    _GHL_MAX="$1"
    _GHL_SEC="$2"
    if [ -n "${COMPANION_PID_DIR:-}" ]; then
        # The owner of the directory removes it, also when this process is killed.
        _GHL_DIR="$(mktemp -d "$COMPANION_PID_DIR/gh-limited.XXXXXX")" || return 1
    else
        _GHL_DIR="$(mktemp -d "${TMPDIR:-/tmp}/gh-limited.XXXXXX")" || return 1
        mkdir "$_GHL_DIR/pids" || return 1
        export COMPANION_PID_DIR="$_GHL_DIR/pids"
    fi
    trap 'rm -rf "$_GHL_DIR" 2>/dev/null' EXIT
    printf '0\n' > "$_GHL_DIR/count"
}

# gh_limited_calls — GHL_CALLS: the number of gh calls started so far.
gh_limited_calls() { GHL_CALLS=0; IFS= read -r GHL_CALLS < "$_GHL_DIR/count" || true; }

# gh_limited_reason — GHL_REASON: why the last failed call failed (gh-call-timeout|gh-failed|call-cap).
gh_limited_reason() { GHL_REASON=""; { IFS= read -r GHL_REASON < "$_GHL_DIR/reason"; } 2>/dev/null || true; }

# _ghl_timer <name> <fired file> — stdin: a line when the call ended. No line in time, or a caller that
# is gone: stop the call.
_ghl_timer() {
    if ! read -r -t "$_GHL_SEC" _; then
        : > "$2"
        bash "$_GHL_LIB/companion-stop.sh" --name "$1"
        : > "$2.done"
    fi
}

gh() {
    local seq name fired rc=0 i=0
    gh_limited_calls
    if [ "$_GHL_MAX" -gt 0 ] && [ "$GHL_CALLS" -ge "$_GHL_MAX" ]; then
        printf 'call-cap\n' > "$_GHL_DIR/reason"
        return 1
    fi
    seq=$((GHL_CALLS + 1))
    printf '%s\n' "$seq" > "$_GHL_DIR/count"
    name="${COMPANION_NAME_PREFIX:+$COMPANION_NAME_PREFIX.}gh-$seq"
    fired="$_GHL_DIR/fired-$seq"

    exec 9> >(_ghl_timer "$name" "$fired" >/dev/null 2>&1)
    timed_exec $((_GHL_SEC + 6)) bash "$_GHL_LIB/companion-launch.sh" "$name" gh "$@" </dev/null 9>&- || rc=$?
    # The timer may have ended already.
    trap '' PIPE
    { printf 'done\n' >&9; } 2>/dev/null
    trap - PIPE
    exec 9>&-
    # A stop under way still needs the PID directory.
    while [ -e "$fired" ] && [ ! -e "$fired.done" ] && [ "$i" -lt 60 ]; do
        i=$((i + 1))
        sleep 0.1
    done
    rm -f "$COMPANION_PID_DIR/$name.pid"

    [ "$rc" -eq 0 ] && return 0
    if [ -e "$fired" ]; then printf 'gh-call-timeout\n'; else printf 'gh-failed\n'; fi > "$_GHL_DIR/reason"
    return "$rc"
}
