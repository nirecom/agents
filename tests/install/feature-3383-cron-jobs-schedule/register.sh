#!/usr/bin/env bash
[ "${TEST_FIXTURE_GROUP:-}" = "feature-3383-cron-jobs-schedule" ] || { echo "run through the feature-3383-cron-jobs-schedule entry" >&2; exit 1; }
# `register`: one timer, checked against what the OS then holds; every other name and the markers stay.

body_register_launchd() {
  local p
  D="$(branch reg-launchd)"
  reg "$D" Darwin cron-jobs.a "3:00;15:00"
  ck "launchd: exit 0" "0" "$?"
  ck "launchd: two times, loaded" "launchd:cron-jobs.a=loaded@3:00;15:00" "$(timers "$D" Darwin)"
  ck "launchd: runs node, the CLI, its own name and bash" "1" "$(job_ok "$(command_of "$D" launchd:cron-jobs.a)" cron-jobs.a)"
  p="$D/home/Library/LaunchAgents/agents.cron-jobs.a.plist"
  ck "launchd: the times are an array" "1" "$(tr -d ' \t\r\n' <"$p" 2>/dev/null | grep -c '<key>StartCalendarInterval</key><array>')"
  ck "launchd: load without -w" "1 0" "$(has "$D/log" '^launchctl load ') $(has "$D/log" '^launchctl load .*-w')"
  ck "launchd: no marker written" "$GONE_MARKERS" "$(markers_of "$D")"
  ck "launchd: crontab not written" "0" "$(has "$D/events" 'crontab')"
  no_unexpected "launchd register" "$D"

  reg "$D" Darwin cron-jobs.a "3:00;15:00"
  ck "launchd: registering again: exit 0" "0" "$?"
  ck "launchd: registering again changes nothing" "launchd:cron-jobs.a=loaded@3:00;15:00" "$(timers "$D" Darwin)"

  D="$(branch reg-launchd-one)"
  reg "$D" Darwin cron-jobs.b "4:30"
  ck "launchd: one time" "0 launchd:cron-jobs.b=loaded@4:30" "$? $(timers "$D" Darwin)"
}

body_register_launchd_swaps_sides() {
  D="$(branch reg-swap)"
  seed_launchd "$D" cron-jobs.a "3:00" loaded
  reg "$D" Darwin cron-jobs.b "4:00"
  ck "launchd: the other side: exit 0" "0" "$?"
  ck "launchd: both sides run, .a untouched" "launchd:cron-jobs.a=loaded@3:00 launchd:cron-jobs.b=loaded@4:00" "$(timers "$D" Darwin)"
  ck "launchd: nothing was stopped" "" "$(stops "$D")"
  reg "$D" Darwin cron-jobs.a "5:00;17:00"
  ck "launchd: a loaded side takes new times" "0 launchd:cron-jobs.a=loaded@5:00;17:00 launchd:cron-jobs.b=loaded@4:00" "$? $(timers "$D" Darwin)"
  ck "launchd: only the named side was stopped" "cron-jobs.a" "$(stops "$D")"
}

body_register_launchd_lifts_the_disabled_mark() {
  D="$(branch reg-marked)"
  seed_launchd "$D" cron-jobs.a "3:00" loaded disabled
  reg "$D" Darwin cron-jobs.a "3:00"
  ck "launchd: a disabled job is loaded again" "0 launchd:cron-jobs.a=loaded@3:00" "$? $(timers "$D" Darwin)"
  D="$(branch reg-word)"
  seed_ld_word "$D" cron-jobs.a disabled
  reg "$D" Darwin cron-jobs.a "3:00"
  ck "launchd: a leftover disabled mark does not block it" "0 launchd:cron-jobs.a=loaded@3:00" "$? $(timers "$D" Darwin)"
}

body_register_systemd() {
  local u
  D="$(branch reg-systemd)"
  reg "$D" Linux cron-jobs "3:00;15:00"
  ck "systemd: exit 0" "0" "$?"
  ck "systemd: two times, loaded" "systemd:cron-jobs=loaded@3:00;15:00" "$(timers "$D" Linux)"
  ck "systemd: runs node, the CLI, its own name and bash" "1" "$(job_ok "$(command_of "$D" systemd:cron-jobs)" cron-jobs)"
  u="$D/home/.config/systemd/user"
  ck "systemd: one OnCalendar per time" "2" "$(lines_with OnCalendar= "$u/cron-jobs.timer")"
  ck "systemd: a missed time is caught up" "1" "$(has "$u/cron-jobs.timer" '^Persistent=true')"
  ck "systemd: only the two unit files, no temporary left" "2" "$(find "$u" -maxdepth 1 -type f | wc -l | tr -d ' ')"
  ck "systemd: no marker written, crontab not written" "$GONE_MARKERS 0" "$(markers_of "$D") $(has "$D/events" 'crontab')"
  no_unexpected "systemd register" "$D"

  : >"$D/sd/active/cron-jobs.service"
  : >"$D/events"
  reg "$D" Linux cron-jobs "4:30"
  ck "systemd: new, single time" "0 systemd:cron-jobs=loaded@4:30" "$? $(timers "$D" Linux)"
  ck "systemd: the running service is not stopped" "0 yes" "$(has "$D/events" '^stop .*\.service') $(exists "$D/sd/active/cron-jobs.service")"
}

body_register_systemd_over_every_state() {
  local how
  for how in inactive disabled masked file; do
    D="$(branch "reg-systemd-$how")"
    seed_systemd "$D" cron-jobs "3:00" "$how"
    reg "$D" Linux cron-jobs "3:00"
    ck "systemd: over a $how timer" "0 systemd:cron-jobs=loaded@3:00" "$? $(timers "$D" Linux)"
  done
}

body_register_crontab() {
  D="$(branch reg-cron)"
  seed_other_cron "$D"
  seed_cron "$D" cron-jobs "9:00"
  seed_cron "$D" cron-jobs "21:00" "#"
  export FAKE_SYSTEMD=1
  reg "$D" Linux cron-jobs "3:00;15:00"
  ck "crontab: exit 0" "0" "$?"
  ck "crontab: two times, loaded" "crontab:cron-jobs=loaded@3:00;15:00" "$(timers "$D" Linux)"
  ck "crontab: runs node, the CLI, its own name and bash" "1" "$(job_ok "$(command_of "$D" crontab:cron-jobs)" cron-jobs)"
  ck "crontab: its old lines, commented ones too, are replaced" "2" "$(lines_with '# agents:cron-jobs' "$D/crontab")"
  ck "crontab: the user's own lines stay" "1 1" "$(others_kept "$D")"
  ck "crontab: written in one go" "1" "$(lines_with 'write crontab' "$D/events")"
  ck "crontab: no marker written" "$GONE_MARKERS" "$(markers_of "$D")"
  no_unexpected "crontab register" "$D"
  reg "$D" Linux cron-jobs "3:00;15:00"
  ck "crontab: registering again adds no line" "0 2" "$? $(lines_with '# agents:cron-jobs' "$D/crontab")"

  D="$(branch reg-cron-first)"
  reg "$D" Linux cron-jobs "0:05"
  ck "crontab: no crontab yet, one time just after midnight" "0 crontab:cron-jobs=loaded@0:05 1" "$? $(timers "$D" Linux) $(has "$D/crontab" '^0?5 0?0 \* \* \* ')"
  unset FAKE_SYSTEMD
}

# keeps_old <label> <uname> <new name> — register succeeds beside both old timers and the markers.
keeps_old() {
  local before
  before="$(timers "$D" "$2")"
  seed_markers "$D"
  local marks
  marks="$(markers_of "$D")"
  reg "$D" "$2" "$3" "3:00" --timer nightly-jobs
  ck "$1: exit 0 beside the old timers" "0" "$?"
  ck "$1: both old timers are still there" "2" "$(timers "$D" "$2" | tr ' ' '\n' | grep -cxF -- "$(tr ' ' '\n' <<<"$before")")"
  ck "$1: no other timer was stopped, no marker touched" " $marks" "$(stops "$D") $(markers_of "$D")"
}
body_register_leaves_the_others() {
  D="$(branch keep-launchd)"
  seed_launchd "$D" nightly-jobs "3:00" loaded enabled; seed_launchd "$D" audit-test-debt "3:00" loaded enabled
  keeps_old launchd Darwin cron-jobs.a
  D="$(branch keep-systemd)"
  seed_systemd "$D" nightly-jobs "3:00" loaded; seed_systemd "$D" audit-test-debt "3:00" loaded
  keeps_old systemd Linux cron-jobs
  D="$(branch keep-cron)"
  seed_cron "$D" nightly-jobs "3:00"; seed_cron "$D" audit-test-debt "3:00"
  export FAKE_SYSTEMD=1
  keeps_old crontab Linux cron-jobs
  unset FAKE_SYSTEMD
}

# A failed start and a start that only claims to work are the same to the caller: not registered.
body_register_failure() {
  local how
  for how in fail lie; do
    D="$(branch "fail-launchd-$how")"
    seed_launchd "$D" nightly-jobs "3:00" loaded
    FAKE_START=$how reg "$D" Darwin cron-jobs.a "3:00"
    ck "launchd: load $how: exit 1" "1" "$?"
    ck "launchd: load $how: the old timer still runs" "1" "$(timers "$D" Darwin | grep -c 'launchd:nightly-jobs=loaded@3:00')"
    D="$(branch "fail-systemd-$how")"
    seed_systemd "$D" nightly-jobs "3:00" loaded
    FAKE_START=$how reg "$D" Linux cron-jobs "3:00"
    ck "systemd: start $how: exit 1" "1" "$?"
    ck "systemd: start $how: the old timer still runs" "1" "$(timers "$D" Linux | grep -c 'systemd:nightly-jobs=loaded@3:00')"
    D="$(branch "fail-cron-$how")"
    seed_other_cron "$D"; seed_cron "$D" nightly-jobs "3:00"
    cp "$D/crontab" "$D/before"
    FAKE_SYSTEMD=1 FAKE_CRON_WRITE=$how reg "$D" Linux cron-jobs "3:00"
    ck "crontab: write $how: exit 1" "1" "$?"
    ck "crontab: write $how: the crontab is as before" "same" "$(cmp -s "$D/before" "$D/crontab" && echo same || echo changed)"
  done
}

body_register_unreadable_crontab() {
  D="$(branch reg-cron-denied)"
  seed_other_cron "$D"
  cp "$D/crontab" "$D/before"
  FAKE_SYSTEMD=1 FAKE_CRON_READ=fail reg "$D" Linux cron-jobs "3:00"
  nz "crontab: unreadable: register fails" "$?"
  ck "crontab: unreadable: nothing is written" "0 same" "$(has "$D/events" 'write crontab') $(cmp -s "$D/before" "$D/crontab" && echo same || echo changed)"
}

# bad_args <label> <args...> — a wrong call fails and changes nothing.
bad_args() {
  local l="$1"
  shift
  sched "$D" Darwin "$@"
  nz "$l: fails" "$?"
  ck "$l: changes nothing" "launchd:cron-jobs.a=loaded@3:00 0" "$(timers "$D" Darwin) $(grep -c . "$D/events")"
}
body_bad_arguments() {
  D="$(branch bad-args)"
  seed_launchd "$D" cron-jobs.a "3:00" loaded
  bad_args "no command"
  bad_args "an unknown command" enable
  bad_args "the retired --uninstall" --uninstall
  bad_args "register without --name" register --times "3:00" --node "$NODE_REAL" --bash "$BASH_PIN"
  bad_args "register without --times" register --name cron-jobs.b --node "$NODE_REAL" --bash "$BASH_PIN"
  bad_args "register with an unknown name" register --name other-job --times "3:00" --node "$NODE_REAL" --bash "$BASH_PIN"
}
