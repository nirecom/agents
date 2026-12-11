# Sourced by tests/install/feature-3228-nightly-jobs-schedule.sh: the bodies of the <agents-dir> argument cases
# (PML2 / #3245), the quoted-path cron case, bad arguments and the unusable-systemd old-units case. Uses ./lib.sh.

body_agents_dir_names_the_given_checkout() {
  D="$(branch agents-dir-systemd)"
  U="$D/home/.config/systemd/user"
  sched "$D" Linux 0 "$AD"; ck "systemd: register with <agents-dir> exits 0" "0" "$?"
  EXEC="$(grep -h '^ExecStart=' "$U"/*$NEW*.service 2>/dev/null)"
  ck "systemd: ExecStart names <agents-dir>/bin/nightly-jobs" "1" "$(holds "$EXEC" "$AD/bin/nightly-jobs")"
  ck "systemd: ExecStart does not name this checkout" "0" "$(names_cli "$EXEC")"
  WD="$(grep -h '^WorkingDirectory=' "$U"/*$NEW*.service 2>/dev/null)"
  ck "systemd: WorkingDirectory is <agents-dir>" "1" "$(same "${WD#WorkingDirectory=}" "$AD")"
  D="$(branch agents-dir-cron)"
  printf '0 1 * * * /usr/bin/keep-me\n' >"$D/crontab"
  sched "$D" Linux 1 "$AD"; ck "cron: register with <agents-dir> exits 0" "0" "$?"
  LINE="$(grep "$NEW" "$D/crontab" 2>/dev/null)"
  ck "cron: the line names <agents-dir>/bin/nightly-jobs" "1" "$(holds "$LINE" "$AD/bin/nightly-jobs")"
  ck "cron: the line does not name this checkout" "0" "$(names_cli "$LINE")"
  CD_TO="$(printf '%s' "$LINE" | sed -n "s/^.* cd '\([^']*\)'.*\$/\1/p")"
  ck "cron: the line runs in <agents-dir>" "1" "$(same "$CD_TO" "$AD")"
  sched "$D" Linux 1 --uninstall "$AD"; ck "cron: --uninstall <agents-dir> exits 0" "0" "$?"
  ck "cron: --uninstall <agents-dir> removes the line" "0" "$(lines_with "$NEW" "$D/crontab")"
  ck "cron: --uninstall <agents-dir> keeps the unrelated line" "1" "$(lines_with 'keep-me' "$D/crontab")"
}

body_agents_dir_relative_is_made_absolute() {
  mkdir -p "$ROOT/rel-agents/bin"
  D="$(branch agents-dir-relative)"
  ( cd "$ROOT" || exit 97; sched "$D" Linux 1 rel-agents ); ck "register with a relative <agents-dir> exits 0" "0" "$?"
  LINE="$(grep "$NEW" "$D/crontab" 2>/dev/null)"
  ck "the line names the absolute <agents-dir>/bin/nightly-jobs" "1" "$(holds "$LINE" "$ROOT/rel-agents/bin/nightly-jobs")"
}

body_cron_command_survives_a_quote() {
  QD="$ROOT/it's checkout"
  mkdir -p "$QD/bin" "$QD/install/linux"
  # A bash/JS polyglot: cron runs it as bash (writes the mark, exits before line 3); the installer's node calls
  # (`--mark-installed`, #3228 reopen D4; `--resolve-bash`, #2488) read `true //...` as an expression plus a
  # comment, and line 3 answers --resolve-bash with the pinned NIGHTLY_JOBS_BASH.
  printf '#!/usr/bin/env bash\ntrue //; pwd >"$CRON_RUN_MARK"; exit 0\nif (process.argv.includes("--resolve-bash")) console.log(process.env.NIGHTLY_JOBS_BASH);\n' >"$QD/bin/nightly-jobs"
  chmod +x "$QD/bin/nightly-jobs"
  D="$(branch cron-quote-arg)"
  sched "$D" Linux 1 "$QD"; ck "register with a quoted <agents-dir> exits 0" "0" "$?"
  cron_ran "$D" "$QD" "<agents-dir> argument"
  # The same quoting through the default checkout (no argument): a copy of the script inside the quoted dir.
  cp "$SCHED" "$QD/$SCHED_REL"
  D="$(branch cron-quote-own)"
  SCHED_RUN="$QD/$SCHED_REL" sched "$D" Linux 1; ck "register from a quoted checkout exits 0" "0" "$?"
  cron_ran "$D" "$QD" "own checkout"
}

body_bad_arguments_exit_2() {
  D="$(branch bad-flag)"
  sched "$D" Linux 1 -x; ck "an unknown -x exits 2" "2" "$?"
  ck "an unknown -x writes no crontab" "no" "$([ -f "$D/crontab" ] && echo yes || echo no)"
  ck "an unknown -x prints the usage" "1" "$(has "$D/out" 'Usage')"
  D="$(branch bad-two-dirs)"
  sched "$D" Linux 1 "$AD" "$AD"; ck "two positional arguments exit 2" "2" "$?"
  ck "two positional arguments write no crontab" "no" "$([ -f "$D/crontab" ] && echo yes || echo no)"
  D="$(branch bad-flag-systemd)"
  sched "$D" Linux 0 -x "$AD"; ck "an unknown -x with <agents-dir> exits 2" "2" "$?"
  ck "an unknown -x writes no systemd unit" "0" "$(count "$D/home/.config/systemd/user" "*$NEW*")"
}

# Old systemd units on disk but every `systemctl --user` call fails (disable included) while crontab works:
# the units cannot be disabled, so that is an old-removal failure.
body_systemd_unusable_old_units() {
  D="$(branch systemd-unusable-old)"
  U="$D/home/.config/systemd/user"
  seed_old_systemd "$D"
  SU="$ROOT/stub-systemd-unusable"
  mkdir -p "$SU"
  cp "$STUB"/* "$SU/"
  printf '#!/usr/bin/env bash\necho "systemctl $*" >>"$STUB_LOG"\necho "Failed to connect to bus" >&2\nexit 1\n' >"$SU/systemctl"
  chmod +x "$SU/systemctl"
  STUB="$SU" sched "$D" Linux 1; nz "old units with an unusable systemctl --user exit non-zero" "$?"
  ck "no nightly-jobs cron line is written" "0" "$(lines_with "$NEW" "$D/crontab")"
  ck "no nightly-jobs unit is written" "0" "$(count "$U" "*$NEW*")"
  ck "the old unit files are left as they were" "2" "$(count "$U" "$OLD.*")"
  ck "the output names the old job" "1" "$(has "$D/out" "$OLD")"
}
