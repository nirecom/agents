# shellcheck shell=bash
# common.sh - Sourced by cron-jobs-schedule.sh: the records of a probe, register and release, and what the job needs.
# A scheduler part gives list_<scheduler>, register_<scheduler> and drop_<scheduler> <name...>.
# shellcheck disable=SC2154,SC2034  # HOME_DIR, OS_NAME, NAME, TIMES ... come from cron-jobs-schedule.sh

say() { printf '%s\n' "$*" 2>/dev/null || true; }
note() { printf 'cron-jobs-schedule: %s\n' "$*" >&2 || true; }

# awk: add(h, m) collects a time; times() gives them as "H:MM;H:MM" in order, "?" when one was unreadable or none came.
TIMES_AWK='
function add(h, m) {
  if (h !~ /^[0-9]+$/ || m !~ /^[0-9]+$/ || h+0 > 23 || m+0 > 59) { bad = 1; return }
  at[h * 60 + m] = 1; found = 1
}
function times(  q, s) {
  if (bad || !found) return "?"
  for (q = 0; q < 1440; q++) if (q in at) s = s (s == "" ? "" : ";") int(q / 60) ":" sprintf("%02d", q % 60)
  return s
}
function reset_times() { split("", at); bad = 0; found = 0 }
function or_unknown(s) { gsub(/\t/, " ", s); return s == "" ? "?" : s }
'

# normal_times <text> — the times sorted, without repeats; 1 when <text> holds anything else.
normal_times() {
    local out
    out="$(printf '%s\n' "$1" | awk "$TIMES_AWK"'
        { gsub(/[ \t]/, ""); n = split($0, part, ";")
          for (i = 1; i <= n; i++) if (split(part[i], hm, ":") == 2 && length(hm[1]) <= 2 && length(hm[2]) == 2) add(hm[1], hm[2]); else bad = 1 }
        END { print times() }')"
    [[ "$out" != "?" ]] || return 1
    printf '%s' "$out"
}

# --- What the OS holds: one record per registration, and why a scheduler could not be read. ---
R_KEY=() R_STATE=() R_TIMES=() R_CMD=() PROBE_WHY=()
reset_records() { R_KEY=(); R_STATE=(); R_TIMES=(); R_CMD=(); PROBE_WHY=(); }
add_record() { R_KEY+=("$1"); R_STATE+=("$2"); R_TIMES+=("${3:-?}"); R_CMD+=("${4:-?}"); }

list_all() {
    reset_records
    case "$OS_NAME" in
        Darwin) list_launchd ;;
        Linux) list_systemd ;;
    esac
    list_crontab
}

print_records() {
    local i
    for ((i = 0; i < ${#R_KEY[@]}; i++)); do
        printf 'TIMER=%s\nSTATE=%s\nTIMES=%s\nCOMMAND=%s\n' "${R_KEY[i]}" "${R_STATE[i]}" "${R_TIMES[i]}" "${R_CMD[i]}"
    done
}

# --- release ---
MARKER_PATHS=() MARKER_BYTES=()

# take_markers — remembers and deletes the install markers; the trailing x keeps the final newlines.
take_markers() {
    local dir file path rc=0
    for dir in "${AGENTS_STATE_DIR:-$HOME_DIR/.agents}/logs" "$HOME_DIR/.agents/logs"; do
        for file in "${MARKER_FILES[@]}"; do
            path="$dir/$file"
            if [[ ! -f "$path" ]]; then continue; fi
            MARKER_PATHS+=("$path")
            MARKER_BYTES+=("$(cat "$path"; printf x)")
            rm -f "$path" || { note "could not remove the install marker $path"; rc=1; }
        done
    done
    return "$rc"
}

put_markers_back() {
    local i
    for ((i = 0; i < ${#MARKER_PATHS[@]}; i++)); do
        printf '%s' "${MARKER_BYTES[i]%x}" >"${MARKER_PATHS[i]}" || note "could not write the install marker ${MARKER_PATHS[i]} back"
    done
}

# drop_keys <scheduler:name...> — crontab first: stopping the launchd job this run belongs to ends this run.
drop_keys() {
    local sched key names
    for sched in crontab systemd launchd; do
        names=()
        for key in "$@"; do if [[ "${key%%:*}" == "$sched" ]]; then names+=("${key#*:}"); fi; done
        if [[ ${#names[@]} -gt 0 ]]; then "drop_$sched" "${names[@]}" || note "a removal from $sched failed; checking what is left"; fi
    done
}

# do_release <own timer> <kept key> — an empty <kept key> keeps nothing and takes the install markers too.
do_release() {
    local own="$1" keep="$2" key why rc=0 others=() mine=()
    list_all
    for key in ${R_KEY[@]+"${R_KEY[@]}"}; do
        if [[ "$key" == "$keep" ]]; then continue; fi
        if [[ "${key#*:}" == "$own" ]]; then mine+=("$key"); else others+=("$key"); fi
    done
    if [[ ${#others[@]} -gt 0 ]]; then drop_keys "${others[@]}"; fi
    if [[ -z "$keep" ]]; then take_markers || rc=1; fi
    if [[ ${#mine[@]} -gt 0 ]]; then drop_keys "${mine[@]}"; fi

    list_all
    for key in ${R_KEY[@]+"${R_KEY[@]}"}; do
        if [[ "$key" != "$keep" ]]; then say "LEFTOVER=$key"; rc=1; fi
    done
    for why in ${PROBE_WHY[@]+"${PROBE_WHY[@]}"}; do note "$why"; rc=1; done
    if [[ "$rc" -ne 0 && -z "$keep" ]]; then put_markers_back; fi
    return "$rc"
}

# --- register ---
uninstalled() { [[ -e "$HOME_DIR/.agents/cron-jobs/uninstalled.json" ]]; }

register_scheduler() {
    if [[ "$OS_NAME" == Darwin ]]; then
        echo launchd
    elif [[ "$OS_NAME" == Linux ]] && systemctl --user show-environment >/dev/null 2>&1; then
        echo systemd
    else
        echo crontab
    fi
}

# resolve_job — sets JOB_NODE, JOB_BASH and BAKED_PATH, or says why it cannot.
resolve_job() {
    local given="${CRON_JOBS_NODE:-}" out
    local way_out="Set CRON_JOBS_NODE to the absolute path of node. Unset CRON_JOBS_NODE to use node on PATH."
    if [[ -n "$JOB_NODE" ]]; then
        if [[ ! -f "$JOB_NODE" ]]; then note "--node '$JOB_NODE' does not exist."; return 1; fi
    elif [[ -n "$given" && "$given" != /* ]]; then
        note "CRON_JOBS_NODE '$given' is not an absolute path. $way_out"
        return 1
    elif out="$(stable_node "$given" 2>&1)"; then
        JOB_NODE="$out"
    else
        note "$out $way_out"
        return 1
    fi
    if [[ -n "$JOB_BASH" ]]; then
        if [[ ! -f "$JOB_BASH" ]]; then note "--bash '$JOB_BASH' does not exist."; return 1; fi
    else
        # A relative path: no shell path conversion touches it.
        JOB_BASH="$(cd "$SCRIPT_ROOT" && "$JOB_NODE" bin/cron-jobs resolve-bash)" || { note "no bash for the cron jobs."; return 1; }
        if [[ -z "$JOB_BASH" ]]; then note "no bash for the cron jobs."; return 1; fi
    fi
    BAKED_PATH="$(baked_path "$JOB_NODE")"
}

# baked_path <node> — <node>'s dir, then this shell's PATH without the entries under FNM_MULTISHELL_PATH.
baked_path() {
    local out entry entries
    out="$(dirname "$1")"
    IFS=: read -r -a entries <<<"$PATH"
    for entry in ${entries[@]+"${entries[@]}"}; do
        if [[ -n "${FNM_MULTISHELL_PATH:-}" ]] && under_dir "$entry" "$FNM_MULTISHELL_PATH"; then continue; fi
        out="$out:$entry"
    done
    printf '%s' "$out"
}

# is_registered <scheduler> — the OS holds NAME at TIMES; unreadable times pass, since the state is what decides.
is_registered() {
    local i why
    reset_records
    "list_$1"
    for why in ${PROBE_WHY[@]+"${PROBE_WHY[@]}"}; do note "$why"; done
    if [[ ${#PROBE_WHY[@]} -gt 0 ]]; then return 1; fi
    for ((i = 0; i < ${#R_KEY[@]}; i++)); do
        if [[ "${R_KEY[i]}" != "$1:$NAME" ]]; then continue; fi
        if [[ "${R_STATE[i]}" == loaded && ( "${R_TIMES[i]}" == "$TIMES" || "${R_TIMES[i]}" == "?" ) ]]; then return 0; fi
        note "$1:$NAME is ${R_STATE[i]} at ${R_TIMES[i]}, not loaded at $TIMES."
        return 1
    done
    note "$1 does not hold $NAME after the registration."
    return 1
}

do_register() {
    local sched rc=0
    resolve_job || { note "$NAME was not registered; nothing was changed."; return 1; }
    sched="$(register_scheduler)"
    if uninstalled; then
        note "the cron jobs were uninstalled on this PC; $NAME was not registered. Run the installer to set them up again."
        return 1
    fi
    "register_$sched" && is_registered "$sched" || rc=1
    # An uninstall that ran meanwhile did not see this timer, so this run takes everything down in its place.
    if uninstalled; then
        note "the cron jobs were uninstalled during the registration; removing every timer."
        do_release "$OWN" "" || note "some timers are left; run uninstall.sh again."
        return 1
    fi
    if [[ "$rc" -eq 0 ]]; then say "Registered $sched:$NAME at $TIMES"; else note "$NAME could not be registered in $sched."; fi
    return "$rc"
}
