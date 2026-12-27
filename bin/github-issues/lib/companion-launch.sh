#!/usr/bin/env bash
# bin/github-issues/lib/companion-launch.sh <name> <cmd> [args...] — registers its PID, then becomes <cmd>.
# <name>: dot-separated words of [A-Za-z0-9_-]. COMPANION_PID_DIR unset or empty: runs <cmd> as is.
# Exit: 125 = refused, <cmd> not started (stopped, or cannot register); 2 = usage; else <cmd>'s own.
# The one that starts it removes <name>.pid afterwards. Counterpart: companion-stop.sh.
set -uo pipefail

name="${1:-}"
if [[ ! "$name" =~ ^[A-Za-z0-9_-]+(\.[A-Za-z0-9_-]+)*$ ]] || [[ $# -lt 2 ]]; then
    echo "Usage: companion-launch.sh <name> <cmd> [args...]" >&2
    exit 2
fi
shift

dir="${COMPANION_PID_DIR:-}"
[[ -n "$dir" ]] || exec "$@"

pid_file="$dir/$name.pid"

refuse() {
    rm -f "$pid_file" 2>/dev/null
    exit 125
}

# Register first, look for the marks second: the stop marks first and lists second, so one of the two
# always sees the other. The directory comes last, as its removal follows a finished stop.
{ printf '%s\n' "$$" > "$pid_file"; } 2>/dev/null || exit 125
[[ ! -e "$dir/STOP" ]] || refuse
prefix=""
IFS=. read -r -a parts <<<"$name"
for part in "${parts[@]}"; do
    prefix="${prefix:+$prefix.}$part"
    [[ ! -e "$dir/STOP.$prefix" ]] || refuse
done
[[ -d "$dir" ]] || exit 125

exec "$@"
