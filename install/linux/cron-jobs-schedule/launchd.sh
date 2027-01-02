# shellcheck shell=bash
# launchd.sh - Sourced by cron-jobs-schedule.sh: the macOS LaunchAgents agents.<timer name>.
# loaded = running now with no disabled mark / disabled = marked, and loaded or with a plist / file-only = plist alone.
# shellcheck disable=SC2154,SC2153,SC2016  # globals come from cron-jobs-schedule.sh and common.sh; awk in quotes

plist_path() { printf '%s' "$HOME_DIR/Library/LaunchAgents/agents.${1:?timer name}.plist"; }
launchd_loaded() { launchctl list "agents.${1:?timer name}" >/dev/null 2>&1; }
xml_escape() { printf '%s' "$1" | sed -e 's/&/\&amp;/g' -e 's/</\&lt;/g' -e 's/>/\&gt;/g'; }

# Both parsers print the times, then the command.
PRINT_AWK='
/^\targuments = [{]/ { args = 1; next }
args && /^\t[}]/ { args = 0; next }
args { sub(/^[ \t]+/, ""); cmd = cmd (cmd == "" ? "" : " ") $0; next }
/^[ \t]*descriptor = [{]/ { desc = 1; h = m = ""; next }
desc && $1 == "\"Hour\"" { h = $3 }
desc && $1 == "\"Minute\"" { m = $3 }
desc && /[}]/ { if (h != "" || m != "") add(h, m); desc = 0 }
END { print times(); print or_unknown(cmd) }
'
PLIST_AWK='
function plain(s) { gsub(/&lt;/, "<", s); gsub(/&gt;/, ">", s); gsub(/&quot;/, "\"", s); gsub(/&apos;/, "\047", s); gsub(/&amp;/, "\\&", s); return s }
BEGIN { RS = "<" }
{ i = index($0, ">"); if (!i) next
  tag = substr($0, 1, i - 1); txt = substr($0, i + 1); sub(/[ \t\r\n]+$/, "", txt)
  if (tag == "key") { key = txt; if (key == "StartCalendarInterval") cal = 1; else if (key != "Hour" && key != "Minute") cal = 0 }
  else if (tag == "integer" && cal && key == "Hour") h = txt
  else if (tag == "integer" && cal && key == "Minute") m = txt
  else if (tag == "/dict" && cal && (h != "" || m != "")) { add(h, m); h = m = "" }
  else if (tag == "string" && key == "ProgramArguments") cmd = cmd (cmd == "" ? "" : " ") plain(txt) }
END { print times(); print or_unknown(cmd) }
'

list_launchd() {
    local marks loaded name label plist state def at cmd marked
    marks="$(launchctl print-disabled "gui/$UID" 2>&1)" || { PROBE_WHY+=("launchctl print-disabled gui/$UID failed: $marks"); marks=""; }
    loaded="$(launchctl list 2>&1)" || { PROBE_WHY+=("launchctl list failed: $loaded"); loaded=""; }
    for name in "${TIMER_NAMES[@]}"; do
        label="agents.$name" plist="$(plist_path "$name")" marked=false state="" def="" at="" cmd=""
        if [[ "$marks" == *"\"$label\" => disabled"* || "$marks" == *"\"$label\" => true"* ]]; then marked=true; fi
        if [[ "$loaded"$'\n' == *$'\t'"$label"$'\n'* ]]; then
            state=loaded
            # The plist may have changed since it was loaded: only `print` tells what runs.
            if [[ -f "$plist" ]]; then def="$(launchctl print "gui/$UID/$label" 2>/dev/null | awk "$TIMES_AWK$PRINT_AWK")" || def=""; fi
        elif [[ -f "$plist" ]]; then
            state=file-only
            def="$(awk "$TIMES_AWK$PLIST_AWK" "$plist")" || def=""
        else
            continue
        fi
        if [[ "$marked" == true ]]; then state=disabled; fi
        { IFS= read -r at; IFS= read -r cmd; } <<<"$def" || true
        add_record "launchd:$name" "$state" "$at" "$cmd"
    done
}

# unload_launchd <name> — 0 once launchd no longer holds it; bootout returns before the job is gone.
unload_launchd() {
    local name="$1" i out
    out="$(launchctl bootout "gui/$UID/agents.$name" 2>&1)" || {
        if launchd_loaded "$name"; then
            note "launchctl bootout agents.$name: $out"
            launchctl remove "agents.$name" >/dev/null 2>&1 || true
        fi
    }
    for ((i = 0; i < 6; i++)); do
        launchd_loaded "$name" || return 0
        sleep 0.5
    done
    return 1
}

# The plist goes first: when this run belongs to the job, unloading it ends this run.
drop_launchd() {
    local name rc=0
    for name in "$@"; do
        rm -f "$(plist_path "$name")" || rc=1
        if launchd_loaded "$name"; then unload_launchd "$name" || rc=1; fi
    done
    return "$rc"
}

calendar_dicts() {
    local at
    for at in ${TIMES//;/ }; do
        printf '    <dict>\n      <key>Hour</key>\n      <integer>%d</integer>\n      <key>Minute</key>\n      <integer>%d</integer>\n    </dict>\n' "$((10#${at%%:*}))" "$((10#${at##*:}))"
    done
}

write_plist() {
    local log_file
    log_file="$(xml_escape "$HOME_DIR/Library/Logs/cron-jobs.log")"
    cat >"$1" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>agents.$NAME</string>
  <key>ProgramArguments</key>
  <array>
    <string>$(xml_escape "$JOB_NODE")</string>
    <string>$(xml_escape "$SCRIPT_ROOT/bin/cron-jobs")</string>
    <string>run</string>
    <string>--timer</string>
    <string>$NAME</string>
    <string>--bash</string>
    <string>$(xml_escape "$JOB_BASH")</string>
  </array>
  <key>WorkingDirectory</key>
  <string>$(xml_escape "$SCRIPT_ROOT")</string>
  <key>EnvironmentVariables</key>
  <dict>
    <key>PATH</key>
    <string>$(xml_escape "$BAKED_PATH")</string>
  </dict>
  <key>StartCalendarInterval</key>
  <array>
$(calendar_dicts)
  </array>
  <key>StandardOutPath</key>
  <string>$log_file</string>
  <key>StandardErrorPath</key>
  <string>$log_file</string>
</dict>
</plist>
EOF
}

register_launchd() {
    local plist
    plist="$(plist_path "$NAME")"
    mkdir -p "$(dirname "$plist")" "$HOME_DIR/Library/Logs" || return 1
    if launchd_loaded "$NAME" && ! unload_launchd "$NAME"; then note "could not unload agents.$NAME."; return 1; fi
    write_plist "$plist" || return 1
    # `load` skips a label with a leftover disabled mark, and still exits 0.
    launchctl enable "gui/$UID/agents.$NAME" >&2 || return 1
    launchctl load "$plist" >&2
}
