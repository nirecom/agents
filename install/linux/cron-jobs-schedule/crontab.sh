# shellcheck shell=bash
# crontab.sh - Sourced by cron-jobs-schedule.sh: the user crontab lines that end with `# agents:<timer name>`.
# loaded = at least one live line / disabled = every line is commented out. Every other line belongs to the user.
# shellcheck disable=SC2154,SC2153,SC2016  # globals come from cron-jobs-schedule.sh and common.sh; awk in quotes

CRON_TEXT="" CRON_WHY=""

# awk: owner(line) — the known timer name the line ends with, else "". -v names="|a|b|"
OWNER_AWK='
function owner(s) {
  sub(/[ \t\r]+$/, "", s)
  if (!match(s, /(^|[ \t])# agents:[^ \t]+$/)) return ""
  s = substr(s, RSTART); sub(/^[ \t]*# agents:/, "", s)
  return index(names, "|" s "|") ? s : ""
}
'
# Out: <name> TAB <state> TAB <times> TAB <command>. A commented line counts for the times only when no line is live.
CRON_AWK='
{ who = owner($0); if (who == "") next
  live = ($0 !~ /^[ \t]*#/)
  if (!(who in state)) { order[++n] = who; state[who] = "disabled" }
  if (live && state[who] == "disabled") { state[who] = "loaded"; count[who] = 0 }
  if (live || state[who] == "disabled") lines[who, ++count[who]] = $0 }
END { for (i = 1; i <= n; i++) { who = order[i]; reset_times()
  for (j = 1; j <= count[who]; j++) { s = lines[who, j]; sub(/^[ \t]*#*[ \t]*/, "", s); split(s, f, /[ \t]+/)
    add(f[2], f[1])
    if (f[3] != "*" || f[4] != "*" || f[5] != "*") bad = 1 }
  sub(/[ \t]*# agents:[^ \t]+[ \t\r]*$/, "", s)
  sub(/^([^ \t]+[ \t]+)([^ \t]+[ \t]+)([^ \t]+[ \t]+)([^ \t]+[ \t]+)([^ \t]+[ \t]+)/, "", s)
  gsub(/\047\\\047\047/, "\001", s)
  sub(/^.*PATH=\047[^\047]*\047 /, "", s); sub(/ >>.*$/, "", s)
  gsub(/\047/, "", s); gsub(/\001/, "\047", s)
  print who "\t" state[who] "\t" times() "\t" or_unknown(s) } }
'

cron_names() { local IFS='|'; printf '|%s|' "$*"; }

# read_crontab — CRON_TEXT; 1 with CRON_WHY when it cannot be read. "no crontab" is an empty one, not a failure.
read_crontab() {
    CRON_TEXT="" CRON_WHY=""
    if CRON_TEXT="$(crontab -l 2>/dev/null)"; then return 0; fi
    CRON_WHY="$(LC_ALL=C crontab -l 2>&1 >/dev/null)" || true
    CRON_TEXT=""
    if [[ "$CRON_WHY" == *"no crontab"* ]]; then CRON_WHY=""; return 0; fi
    CRON_WHY="crontab -l failed: ${CRON_WHY:-no message}"
    return 1
}

# crontab_without <name...> — CRON_TEXT less those timers' lines, commented ones too.
crontab_without() {
    if [[ -z "$CRON_TEXT" ]]; then return 0; fi
    printf '%s\n' "$CRON_TEXT" | awk -v names="$(cron_names "$@")" "$OWNER_AWK"'owner($0) == "" { print }'
}

# write_crontab <text> — an empty <text> removes the crontab.
write_crontab() { if [[ -n "$1" ]]; then printf '%s\n' "$1" | crontab - >&2; else crontab -r >&2; fi; }

list_crontab() {
    local rows name state at cmd
    command -v crontab >/dev/null 2>&1 || return 0
    if ! read_crontab; then PROBE_WHY+=("$CRON_WHY"); return 0; fi
    if [[ "$CRON_TEXT" != *"# agents:"* ]]; then return 0; fi
    rows="$(printf '%s\n' "$CRON_TEXT" | awk -v names="$(cron_names "${TIMER_NAMES[@]}")" "$TIMES_AWK$OWNER_AWK$CRON_AWK")"
    if [[ -z "$rows" ]]; then return 0; fi
    while IFS=$'\t' read -r name state at cmd; do add_record "crontab:$name" "$state" "$at" "$cmd"; done <<<"$rows"
}

drop_crontab() {
    local rest
    read_crontab || { note "$CRON_WHY; the crontab was left as it is"; return 1; }
    rest="$(crontab_without "$@")" || return 1
    write_crontab "$rest"
}

# sq_escape <text> — <text> made safe inside a single-quoted shell word (' becomes '\'').
sq_escape() { printf '%s' "${1//\'/\'\\\'\'}"; }

register_crontab() {
    local text job at log_dir="$HOME_DIR/.cache"
    command -v crontab >/dev/null 2>&1 || { note "there is no systemd user session and no crontab command."; return 1; }
    read_crontab || { note "$CRON_WHY; the crontab was left as it is"; return 1; }
    mkdir -p "$log_dir" || return 1
    text="$(crontab_without "$NAME")" || return 1
    job="cd '$(sq_escape "$SCRIPT_ROOT")' && PATH='$(sq_escape "$BAKED_PATH")' '$(sq_escape "$JOB_NODE")' '$(sq_escape "$SCRIPT_ROOT/bin/cron-jobs")' run --timer $NAME --bash '$(sq_escape "$JOB_BASH")' >>'$(sq_escape "$log_dir/cron-jobs.log")' 2>&1 # agents:$NAME"
    for at in ${TIMES//;/ }; do
        if [[ -n "$text" ]]; then text+=$'\n'; fi
        text+="$((10#${at##*:})) $((10#${at%%:*})) * * * $job"
    done
    write_crontab "$text"
}
