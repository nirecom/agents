#!/bin/bash
# audit-test-debt-schedule.sh - Register (or with --uninstall remove) the daily test debt audit job (#2488)
# Usage: ./audit-test-debt-schedule.sh [--uninstall] [<agents-dir>]
# Called by the installer step install/linux/audit-test-debt.sh (AUDIT_TEST_DEBT_SCHEDULE). Scheduler by
# host: Darwin -> launchd LaunchAgent; Linux with a usable `systemctl --user` -> systemd user timer;
# otherwise -> one user crontab line. The job runs <agents-dir>/bin/audit-test-debt (default: this
# script's checkout) by absolute path with the PATH of the registering shell, so moving the checkout or
# changing the node install requires running this script again.
# Windows counterpart: install/win/audit-test-debt-schedule.ps1.

set -euo pipefail

usage() { echo "Usage: $0 [--uninstall] [<agents-dir>]" >&2; exit 2; }

UNINSTALL=false
REPO_ROOT=""
for arg in "$@"; do
    case "$arg" in
        --uninstall) UNINSTALL=true ;;
        -*) usage ;;
        *) [[ -z "$REPO_ROOT" ]] || usage; REPO_ROOT="$arg" ;;
    esac
done
if [[ -z "$REPO_ROOT" ]]; then
    REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
else
    REPO_ROOT="$(cd "$REPO_ROOT" && pwd)"
fi
CLI_PATH="$REPO_ROOT/bin/audit-test-debt"
JOB_NAME="audit-test-debt"
CRON_MARKER="# agents:$JOB_NAME"
HOME_DIR="${HOME:?HOME is not set}"

detect_scheduler() {
    if [[ "$(uname -s)" == "Darwin" ]]; then
        echo launchd
    elif [[ "$(uname -s)" == "Linux" ]] && systemctl --user show-environment >/dev/null 2>&1; then
        echo systemd
    else
        echo cron
    fi
}

# --- launchd ---
plist_path() { printf '%s' "$HOME_DIR/Library/LaunchAgents/agents.$JOB_NAME.plist"; }

install_launchd() {
    local plist log_dir
    plist="$(plist_path)"
    log_dir="$HOME_DIR/Library/Logs"
    mkdir -p "$(dirname "$plist")" "$log_dir"
    if [[ -f "$plist" ]]; then launchctl unload "$plist" >/dev/null 2>&1 || true; fi
    cat >"$plist" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>agents.$JOB_NAME</string>
  <key>ProgramArguments</key>
  <array>
    <string>$CLI_PATH</string>
  </array>
  <key>WorkingDirectory</key>
  <string>$REPO_ROOT</string>
  <key>EnvironmentVariables</key>
  <dict>
    <key>PATH</key>
    <string>$PATH</string>
  </dict>
  <key>StartCalendarInterval</key>
  <dict>
    <key>Hour</key>
    <integer>3</integer>
    <key>Minute</key>
    <integer>0</integer>
  </dict>
  <key>StandardOutPath</key>
  <string>$log_dir/$JOB_NAME.log</string>
  <key>StandardErrorPath</key>
  <string>$log_dir/$JOB_NAME.log</string>
</dict>
</plist>
EOF
    launchctl load -w "$plist"
    echo "Registered LaunchAgent: $plist -> $CLI_PATH"
}

uninstall_launchd() {
    local plist
    plist="$(plist_path)"
    if [[ ! -f "$plist" ]]; then echo "No LaunchAgent to remove: $plist"; return 0; fi
    launchctl unload -w "$plist" >/dev/null 2>&1 || true
    rm -f "$plist"
    echo "Removed LaunchAgent: $plist"
}

# --- systemd --user ---
unit_dir() { printf '%s' "$HOME_DIR/.config/systemd/user"; }

install_systemd() {
    local dir
    dir="$(unit_dir)"
    mkdir -p "$dir"
    cat >"$dir/$JOB_NAME.service" <<EOF
[Unit]
Description=Daily test debt audit (agents)

[Service]
Type=oneshot
WorkingDirectory=$REPO_ROOT
Environment="PATH=$PATH"
ExecStart="$CLI_PATH"
EOF
    cat >"$dir/$JOB_NAME.timer" <<EOF
[Unit]
Description=Daily test debt audit (agents)

[Timer]
OnCalendar=*-*-* 03:00:00
Persistent=true

[Install]
WantedBy=timers.target
EOF
    systemctl --user daemon-reload
    systemctl --user enable --now "$JOB_NAME.timer"
    echo "Registered systemd user timer: $dir/$JOB_NAME.timer -> $CLI_PATH"
}

uninstall_systemd() {
    local dir
    dir="$(unit_dir)"
    if [[ ! -f "$dir/$JOB_NAME.timer" && ! -f "$dir/$JOB_NAME.service" ]]; then
        echo "No systemd user timer to remove: $JOB_NAME.timer"
        return 0
    fi
    systemctl --user disable --now "$JOB_NAME.timer" >/dev/null 2>&1 || true
    rm -f "$dir/$JOB_NAME.timer" "$dir/$JOB_NAME.service"
    systemctl --user daemon-reload || true
    echo "Removed systemd user timer: $JOB_NAME.timer"
}

# --- cron ---
# crontab lines other than ours; an absent crontab reads as empty.
cron_other_lines() {
    local current
    current="$(crontab -l 2>/dev/null || true)"
    if [[ -n "$current" ]]; then printf '%s\n' "$current" | grep -vF -- "$CRON_MARKER" || true; fi
}

install_cron() {
    local others log_dir line
    others="$(cron_other_lines)"
    log_dir="$HOME_DIR/.cache"
    mkdir -p "$log_dir"
    line="0 3 * * * cd '$REPO_ROOT' && PATH='$PATH' '$CLI_PATH' >>'$log_dir/$JOB_NAME.log' 2>&1 $CRON_MARKER"
    if [[ -n "$others" ]]; then
        printf '%s\n%s\n' "$others" "$line" | crontab -
    else
        printf '%s\n' "$line" | crontab -
    fi
    echo "Registered crontab entry -> $CLI_PATH"
}

uninstall_cron() {
    local current others
    current="$(crontab -l 2>/dev/null || true)"
    if [[ "$current" != *"$CRON_MARKER"* ]]; then echo "No crontab entry to remove"; return 0; fi
    others="$(cron_other_lines)"
    if [[ -n "$others" ]]; then printf '%s\n' "$others" | crontab -; else crontab -r; fi
    echo "Removed crontab entry"
}

SCHEDULER="$(detect_scheduler)"
if [[ "$UNINSTALL" == true ]]; then
    "uninstall_$SCHEDULER"
else
    "install_$SCHEDULER"
fi
