# shellcheck shell=bash
# systemd.sh - Sourced by cron-jobs-schedule.sh: the Linux user units <timer name>.timer and .service.
# loaded = enabled and active, or active with its file gone / disabled = known to systemd but not that /
# file-only = a unit file systemd has not loaded, or no user bus to ask.
# shellcheck disable=SC2154,SC2153,SC2016  # globals come from cron-jobs-schedule.sh and common.sh; awk in quotes

UNIT_DIR="$HOME_DIR/.config/systemd/user"
SYSTEMD_UP=false

CALENDAR_AWK='
function calendar(s,  hm) {
  sub(/[ \r]+$/, "", s)
  if (s !~ /^\*-\*-\* [0-9]+:[0-9]+(:0+)?$/) { bad = 1; return }
  split(substr(s, 7), hm, ":"); add(hm[1], hm[2])
}
'
# `systemctl show` prints one paragraph per unit. Out: <name> TAB <state> TAB <times> TAB <command>.
SHOW_AWK='
BEGIN { RS = ""; FS = "\n" }
{ id = load = act = file = cmd = ""; reset_times()
  for (i = 1; i <= NF; i++) {
    p = index($i, "="); k = substr($i, 1, p - 1); v = substr($i, p + 1)
    if (k == "Id") id = v; else if (k == "LoadState") load = v
    else if (k == "ActiveState") act = v; else if (k == "UnitFileState") file = v
    else if (k == "TimersCalendar" && match(v, /OnCalendar=[^;]*/)) calendar(substr(v, RSTART + 11, RLENGTH - 11))
    else if (k == "ExecStart") { cmd = v; sub(/^.*argv\[\]=/, "", cmd); sub(/ ; ignore_errors=.*$/, "", cmd) }
  }
  if (id ~ /\.service$/) { sub(/\.service$/, "", id); if (cmd != "") cmds[id] = cmd; next }
  if (load == "not-found" && act != "active") next
  sub(/\.timer$/, "", id); names[++n] = id; found_times[id] = times()
  states[id] = (act == "active" && (file == "" || file ~ /^enabled/)) ? "loaded" : "disabled" }
END { for (i = 1; i <= n; i++) { id = names[i]; print id "\t" states[id] "\t" found_times[id] "\t" or_unknown(cmds[id]) } }
'
UNIT_FILE_AWK='
/^OnCalendar=/ { calendar(substr($0, 12)) }
/^ExecStart=/ { cmd = substr($0, 11); gsub(/["\r]/, "", cmd) }
END { print times(); print or_unknown(cmd) }
'

list_systemd() {
    local units=() files shown rows="" name state at cmd ext seen=" "
    for name in "${TIMER_NAMES[@]}"; do units+=("$name.timer" "$name.service"); done
    shown="$(systemctl --user show --no-pager -p Id,LoadState,ActiveState,UnitFileState,TimersCalendar,ExecStart "${units[@]}" 2>/dev/null)" || true
    if [[ "$shown" == *Id=* ]]; then
        SYSTEMD_UP=true
        rows="$(printf '%s\n' "$shown" | awk "$TIMES_AWK$CALENDAR_AWK$SHOW_AWK")"
    else
        SYSTEMD_UP=false
    fi
    if [[ -n "$rows" ]]; then
        while IFS=$'\t' read -r name state at cmd; do
            add_record "systemd:$name" "$state" "$at" "$cmd"
            seen="$seen$name "
        done <<<"$rows"
    fi
    for name in "${TIMER_NAMES[@]}"; do
        if [[ "$seen" == *" $name "* ]]; then continue; fi
        files=() at="" cmd=""
        for ext in timer service; do
            if [[ -e "$UNIT_DIR/$name.$ext" || -L "$UNIT_DIR/$name.$ext" ]]; then files+=("$UNIT_DIR/$name.$ext"); fi
        done
        if [[ ${#files[@]} -eq 0 ]]; then continue; fi
        { IFS= read -r at; IFS= read -r cmd; } <<<"$(awk "$TIMES_AWK$CALENDAR_AWK$UNIT_FILE_AWK" "${files[@]}" 2>/dev/null)" || true
        add_record "systemd:$name" file-only "$at" "$cmd"
    done
}

# Only the timers are stopped: a job that is running now finishes.
drop_systemd() {
    local name out rc=0
    for name in "$@"; do
        if [[ "$SYSTEMD_UP" == true ]]; then
            out="$(systemctl --user stop "$name.timer" 2>&1)" || note "systemctl --user stop $name.timer: $out"
            out="$(systemctl --user disable "$name.timer" 2>&1)" || note "systemctl --user disable $name.timer: $out"
        fi
        rm -f "$UNIT_DIR/$name.timer" "$UNIT_DIR/$name.service" "$UNIT_DIR/timers.target.wants/$name.timer" || rc=1
    done
    if [[ "$SYSTEMD_UP" == true ]]; then systemctl --user daemon-reload || rc=1; fi
    return "$rc"
}

# put_unit <file name> — stdin becomes the unit file in one step, replacing a mask as well.
put_unit() {
    local tmp="$UNIT_DIR/.$1.$$"
    if cat >"$tmp" && mv -f "$tmp" "$UNIT_DIR/$1"; then return 0; fi
    rm -f "$tmp"
    return 1
}

register_systemd() {
    local at
    mkdir -p "$UNIT_DIR" || return 1
    put_unit "$NAME.service" <<EOF || return 1
[Unit]
Description=Cron jobs (agents)

[Service]
Type=oneshot
WorkingDirectory=$SCRIPT_ROOT
Environment="PATH=$BAKED_PATH"
ExecStart="$JOB_NODE" "$SCRIPT_ROOT/bin/cron-jobs" run --timer $NAME --bash "$JOB_BASH"
EOF
    put_unit "$NAME.timer" <<EOF || return 1
[Unit]
Description=Cron jobs (agents)

[Timer]
$(for at in ${TIMES//;/ }; do printf 'OnCalendar=*-*-* %02d:%02d:00\n' "$((10#${at%%:*}))" "$((10#${at##*:}))"; done)
Persistent=true

[Install]
WantedBy=timers.target
EOF
    systemctl --user daemon-reload >&2 || return 1
    systemctl --user enable "$NAME.timer" >&2 || return 1
    systemctl --user restart "$NAME.timer" >&2
}
