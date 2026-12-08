# Sourced by tests/install/feature-3228-nightly-jobs-schedule.sh (#3228 reopen D2/D4): helpers for the node-resolution
# and install-marker cases. Uses the dispatcher's ROOT, NEW, ck, same, holds, branch.

# baked_path <scheduler> <branch-dir> — the PATH value the registered job carries (cron PATH='...', systemd
# Environment="PATH=...", launchd EnvironmentVariables PATH string); empty when none.
baked_path() {
  local s="$1" d="$2"
  case "$s" in
    cron) grep "# agents:$NEW" "$d/crontab" 2>/dev/null | sed -n "s/^.* PATH='\([^']*\)'.*\$/\1/p" ;;
    systemd) grep -h '^Environment="PATH=' "$d/home/.config/systemd/user/$NEW.service" 2>/dev/null | sed -n 's/^Environment="PATH=\(.*\)"$/\1/p' ;;
    launchd) tr -d '\r\n' <"$d/home/Library/LaunchAgents/agents.$NEW.plist" 2>/dev/null | sed -n 's|.*<key>PATH</key>[[:space:]]*<string>\([^<]*\)</string>.*|\1|p' ;;
  esac
}

# path_has_under <path-value> <dir> — 1 when some entry of <path-value> is <dir> or under it (any path form), else 0.
path_has_under() {
  local e
  while IFS= read -r e; do
    [ -n "$e" ] || continue
    [ "$(same "$e" "$2")" = 1 ] && { echo 1; return; }
    [ "$(holds "$e" "$2/")" = 1 ] && { echo 1; return; }
  done < <(printf '%s\n' "$1" | tr ':' '\n')
  echo 0
}

# node_wrapper <file> — a `node` that execs the real node, so check (d) `node -e "process.exit(0)"` passes.
node_wrapper() { mkdir -p "$(dirname "$1")"; printf '#!/bin/sh\nexec "%s" "$@"\n' "$NODE_REAL" >"$1"; chmod +x "$1"; }

# no_writes <branch-dir> — 1 when the stub log shows no scheduler write (crontab write/remove, launchctl, systemctl
# enable/disable/daemon-reload), else 0.
no_writes() {
  if grep -qE '^(crontab (-|-r|[^-].*)$|launchctl |systemctl --user (enable|disable|daemon-reload))' "$1/log" 2>/dev/null; then echo 0; else echo 1; fi
}

# marker_file <branch-dir> — the install marker the branch's sched run writes.
marker_file() { printf '%s' "$1/state/logs/nightly-install.json"; }

# marker_field <branch-dir> <key> — a top-level string field of the marker, empty when absent.
marker_field() { node -e 'try{const m=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));process.stdout.write(String(m[process.argv[2]]??""))}catch{}' "$(pmform "$(marker_file "$1")")" "$2"; }
