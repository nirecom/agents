#!/bin/bash
# nightly-jobs-schedule.sh - Register (or with --uninstall remove) the daily nightly runner job (#3228)
# Usage: ./nightly-jobs-schedule.sh [--uninstall] [<agents-dir>]   (a bad argument exits 2, touching nothing)
# Called by the installer step install/linux/audit-test-debt.sh. Scheduler by host: Darwin -> launchd;
# Linux with a usable `systemctl --user` -> systemd user timer; otherwise -> one user crontab line.
# The job runs <agents-dir>/bin/nightly-jobs (default: this script's checkout) by absolute path with the
# registering shell's PATH, so moving the checkout or the node install requires running this script again.
# Both modes first remove this job and the #2488 job `audit-test-debt` from every available scheduler, so a
# scheduler switch leaves no second copy; if removing the old job fails nothing is registered (exit 1).
# Windows counterpart: install/win/nightly-jobs-schedule.ps1.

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
    REPO_ROOT="$(cd "$REPO_ROOT" && pwd)" || { echo "nightly-jobs-schedule: cannot enter <agents-dir> '$REPO_ROOT'" >&2; exit 2; }
fi
CLI_PATH="$REPO_ROOT/bin/nightly-jobs"
JOB_NAME="nightly-jobs"
OLD_JOB_NAME="audit-test-debt"
HOME_DIR="${HOME:?HOME is not set}"

die() { echo "nightly-jobs-schedule: $*" >&2; exit 1; }

old_removal_failed() {
    die "could not remove the old $OLD_JOB_NAME job ($1); nothing was registered. Fix the cause and run this script again."
}

REMOVED=false

systemd_usable() { [[ "$(uname -s)" == "Linux" ]] && systemctl --user show-environment >/dev/null 2>&1; }

detect_scheduler() {
    if [[ "$(uname -s)" == "Darwin" ]]; then
        echo launchd
    elif systemd_usable; then
        echo systemd
    else
        echo cron
    fi
}

# A unit file left on Linux keeps systemd a removal target even while systemctl is down, so cron gets no second copy.
systemd_units_left() {
    local dir name ext
    [[ "$(uname -s)" == "Linux" ]] || return 1
    dir="$(unit_dir)"
    for name in "$OLD_JOB_NAME" "$JOB_NAME"; do
        for ext in timer service; do
            if [[ -f "$dir/$name.$ext" ]]; then return 0; fi
        done
    done
    return 1
}

# Every scheduler this host can run, the registering one included.
available_schedulers() {
    if [[ "$(uname -s)" == "Darwin" ]] && command -v launchctl >/dev/null 2>&1; then echo launchd; fi
    if systemd_usable || systemd_units_left; then echo systemd; fi
    if command -v crontab >/dev/null 2>&1; then echo cron; fi
}

# --- launchd ---
plist_path() { printf '%s' "$HOME_DIR/Library/LaunchAgents/agents.${1:?job name}.plist"; }

remove_launchd() {
    local name="${1:?job name}" plist
    plist="$(plist_path "$name")"
    if [[ ! -f "$plist" ]]; then return 0; fi
    if [[ "$name" == "$OLD_JOB_NAME" ]]; then
        launchctl unload -w "$plist" || old_removal_failed "launchctl unload $plist"
    else
        launchctl unload -w "$plist" >/dev/null 2>&1 || true
    fi
    rm -f "$plist"
    REMOVED=true
    echo "Removed LaunchAgent: $plist"
}

install_launchd() {
    local plist log_dir
    plist="$(plist_path "$JOB_NAME")"
    log_dir="$HOME_DIR/Library/Logs"
    mkdir -p "$(dirname "$plist")" "$log_dir"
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

# --- systemd --user ---
unit_dir() { printf '%s' "$HOME_DIR/.config/systemd/user"; }

remove_systemd() {
    local name="${1:?job name}" dir
    dir="$(unit_dir)"
    if [[ ! -f "$dir/$name.timer" && ! -f "$dir/$name.service" ]]; then return 0; fi
    if [[ "$name" == "$OLD_JOB_NAME" ]]; then
        systemctl --user disable --now "$name.timer" || old_removal_failed "systemctl --user disable $name.timer"
    else
        systemctl --user disable --now "$name.timer" >/dev/null 2>&1 || true
    fi
    rm -f "$dir/$name.timer" "$dir/$name.service"
    systemctl --user daemon-reload || true
    REMOVED=true
    echo "Removed systemd user timer: $name.timer"
}

install_systemd() {
    local dir
    dir="$(unit_dir)"
    mkdir -p "$dir"
    cat >"$dir/$JOB_NAME.service" <<EOF
[Unit]
Description=Nightly jobs (agents)

[Service]
Type=oneshot
WorkingDirectory=$REPO_ROOT
Environment="PATH=$PATH"
ExecStart="$CLI_PATH"
EOF
    cat >"$dir/$JOB_NAME.timer" <<EOF
[Unit]
Description=Nightly jobs (agents)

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

# --- cron ---
cron_marker() { printf '# agents:%s' "${1:?job name}"; }

# The crontab with every line carrying one of the given markers dropped; an absent crontab reads as empty.
cron_without() {
    local current marker
    current="$(crontab -l 2>/dev/null || true)"
    for marker in "$@"; do
        if [[ -n "$current" ]]; then current="$(printf '%s\n' "$current" | grep -vF -- "$marker" || true)"; fi
    done
    if [[ -n "$current" ]]; then printf '%s\n' "$current"; fi
}

# sq_escape <text> — <text> made safe inside a single-quoted shell word (' becomes '\'').
sq_escape() { printf '%s' "${1//\'/\'\\\'\'}"; }

cron_has() { [[ "$(crontab -l 2>/dev/null || true)" == *"$1"* ]]; }

# cron_write <text> — replaces the crontab with <text>; an empty <text> removes the crontab.
cron_write() {
    if [[ -n "$1" ]]; then printf '%s\n' "$1" | crontab -; else crontab -r; fi
}

# remove_cron <name> — drops the crontab line of <name>; a failed write of the old job's removal is fatal.
remove_cron() {
    local name="${1:?job name}" marker
    marker="$(cron_marker "$name")"
    if ! cron_has "$marker"; then return 0; fi
    if [[ "$name" == "$OLD_JOB_NAME" ]]; then
        cron_write "$(cron_without "$marker")" || old_removal_failed "crontab write"
    else
        cron_write "$(cron_without "$marker")" || die "could not remove the $name crontab entry (crontab write)"
    fi
    REMOVED=true
    echo "Removed crontab entry: $name"
}

install_cron() {
    local others log_dir line marker
    marker="$(cron_marker "$JOB_NAME")"
    others="$(cron_without "$marker")"
    log_dir="$HOME_DIR/.cache"
    mkdir -p "$log_dir"
    line="0 3 * * * cd '$(sq_escape "$REPO_ROOT")' && PATH='$(sq_escape "$PATH")' '$(sq_escape "$CLI_PATH")' >>'$(sq_escape "$log_dir/$JOB_NAME.log")' 2>&1 $marker"
    if [[ -n "$others" ]]; then
        printf '%s\n%s\n' "$others" "$line" | crontab -
    else
        printf '%s\n' "$line" | crontab -
    fi
    echo "Registered crontab entry -> $CLI_PATH"
}

SCHEDULER="$(detect_scheduler)"
# A read loop, not mapfile: macOS /bin/bash is 3.2. The ${a[@]+...} form keeps an empty list safe under set -u there.
AVAILABLE=()
while IFS= read -r sched; do AVAILABLE+=("$sched"); done < <(available_schedulers)
# The old job goes first everywhere, so a failure there aborts before any new-job entry is touched.
for name in "$OLD_JOB_NAME" "$JOB_NAME"; do
    for sched in ${AVAILABLE[@]+"${AVAILABLE[@]}"}; do "remove_$sched" "$name"; done
done
if [[ "$UNINSTALL" == true ]]; then
    if [[ "$REMOVED" == false ]]; then echo "No $JOB_NAME job to remove"; fi
else
    "install_$SCHEDULER"
fi
