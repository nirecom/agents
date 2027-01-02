#!/usr/bin/env bash
[ "${TEST_FIXTURE_GROUP:-}" = "feature-3228-cron-jobs-schedule" ] || { echo "run through the feature-3228-cron-jobs-schedule entry" >&2; exit 1; }
# Which agents dir the job runs in: the checkout the script itself sits in, whatever the cwd. The <agents-dir>
# argument of #3245 is gone with #3383 (the CLI picks the main checkout and calls that checkout's own script).

body_agents_dir_is_the_scripts_own_checkout() {
  local other="$ROOT/other-agents" k n text
  copy_checkout "$other"
  for k in $KINDS; do
    n="$(name_on "$k")"
    D="$(branch "own-$k")"
    ( cd "$ROOT" || exit 97; SCHED_RUN="$other/$SCHED_REL" reg_own "$k" "$D" ); ck "$k: register from another checkout exits 0" "0" "$?"
    ck "$k: it is the only timer" "$k:$n=loaded@3:00" "$(SCHED_RUN="$other/$SCHED_REL" timers_on "$k" "$D")"
    text="$(command_of "$D" "$k:$n")"
    ck "$k: it runs that checkout's bin/cron-jobs, not this one's" "1 0" "$(job_ok "$text" "$n" "$other") $(holds "$text" "$SCRIPT_CHECKOUT_ROOT/bin/cron-jobs")"
  done
  D="$ROOT/own-systemd"
  ck "systemd: WorkingDirectory is that checkout" "1" "$(same "$(sed -n 's/^WorkingDirectory=//p' "$(service_of "$D")" 2>/dev/null)" "$other")"
}

body_cron_command_survives_a_quote() {
  local q="$ROOT/it's checkout" rc
  copy_checkout "$q"
  D="$(branch cron-quote)"
  # Git Bash hands a native node.exe an argument holding a quote unconverted (/tmp/...), so this node converts it.
  mkdir -p "$D/node-bin"
  printf '#!/usr/bin/env bash\nif command -v cygpath >/dev/null 2>&1; then case "${1:-}" in /*) s="$(cygpath -m "$1")"; shift; set -- "$s" "$@" ;; esac; fi\nexec "%s" "$@"\n' "$NODE_REAL" >"$D/node-bin/node"
  chmod +x "$D/node-bin/node"
  CRON_JOBS_NODE="$D/node-bin/node" SCHED_RUN="$q/$SCHED_REL" reg_own crontab "$D"; ck "register from a quoted checkout exits 0" "0" "$?"
  cron_run "$D"; rc=$?
  ck "the cron command finishes (rc 0)" "0" "$rc"
  ck "it runs in the checkout holding the quote" "1" "$(same "$(head -1 "$D/ran" 2>/dev/null)" "$q")"
  ck "it passes run and its own timer name" "run --timer cron-jobs --bash" "$(sed -n '2,5p' "$D/ran" 2>/dev/null | tr '\n' ' ' | sed 's/ $//')"
}

# The retired positional <agents-dir>, and a flag nobody knows: refused, nothing registered.
body_bad_arguments() {
  local a
  D="$(branch bad-args)"
  for a in -x "$ROOT"; do
    on crontab "$D" "$a"; nz "crontab: '${a##*/}' alone is refused" "$?"
    on crontab "$D" register --name cron-jobs --times "3:00" "$a"; nz "crontab: '${a##*/}' after register is refused" "$?"
  done
  ck "crontab: nothing was written" "no 1" "$(exists "$D/crontab") $(no_writes "$D")"
  D="$(branch bad-args-systemd)"
  on systemd "$D" register --name cron-jobs --times "3:00" -x; nz "systemd: an unknown flag is refused" "$?"
  ck "systemd: no unit file was written" "0 1" "$(count "$D/home/.config/systemd/user" 'cron-jobs*') $(no_writes "$D")"
}
