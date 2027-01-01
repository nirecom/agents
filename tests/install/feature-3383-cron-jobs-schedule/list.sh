#!/usr/bin/env bash
[ "${TEST_FIXTURE_GROUP:-}" = "feature-3383-cron-jobs-schedule" ] || { echo "run through the feature-3383-cron-jobs-schedule entry" >&2; exit 1; }
# `list`: what the OS holds now, for every old and new name, in every state.

body_list_empty_host() {
  D="$(branch list-empty-mac)"
  ck "empty Darwin host: nothing listed" "" "$(timers "$D" Darwin)"
  ck "empty Darwin host: systemctl is never called" "0" "$(has "$D/log" '^systemctl')"
  D="$(branch list-empty-linux)"
  seed_markers "$D"
  ck "markers without a timer: nothing listed" "" "$(timers "$D" Linux)"
  ck "empty Linux host: launchctl is never called" "0" "$(has "$D/log" '^launchctl')"
  no_unexpected "empty Linux host" "$D"
}

body_list_launchd_states() {
  D="$(branch list-launchd)"
  seed_launchd "$D" cron-jobs.a "3:00;15:00" loaded enabled
  seed_launchd "$D" cron-jobs.b "4:00" loaded disabled
  seed_launchd "$D" nightly-jobs "3:00" plist disabled
  seed_launchd "$D" audit-test-debt "3:00" plist
  local want="launchd:audit-test-debt=file-only@3:00 launchd:cron-jobs.a=loaded@3:00;15:00 launchd:cron-jobs.b=disabled@4:00 launchd:nightly-jobs=disabled@3:00"
  ck "launchd: loaded / marked and loaded / marked plist / plist only" "$want" "$(timers "$D" Darwin)"
  ck "launchd: the command is the loaded one" "/xnode/node /xroot/bin/cron-jobs run --timer cron-jobs.a --bash /bin/bash" "$(command_of "$D" launchd:cron-jobs.a)"
  ck "launchd: the older true/false form reads the same" "$want" "$(FAKE_DISABLED_WORD=true timers "$D" Darwin)"
  no_unexpected "launchd list" "$D"

  D="$(branch list-launchd-word)"
  seed_ld_word "$D" cron-jobs.a disabled
  ck "launchd: a disabled mark with no plist and no job is not a timer" "" "$(timers "$D" Darwin)"
}

body_list_launchd_unknown_definition() {
  D="$(branch list-launchd-noplist)"
  seed_launchd "$D" cron-jobs.a "3:00" loaded-no-plist
  ck "launchd: loaded without its plist: state only" "launchd:cron-jobs.a=loaded@?" "$(timers "$D" Darwin)"
  ck "launchd: loaded without its plist: command unknown" "?" "$(command_of "$D" launchd:cron-jobs.a)"

  D="$(branch list-launchd-garbled)"
  seed_launchd "$D" cron-jobs.a "3:00" loaded
  ck "launchd: an unreadable print form: state only" "launchd:cron-jobs.a=loaded@?" "$(FAKE_PRINT=garbled timers "$D" Darwin)"

  D="$(branch list-launchd-rewritten)"
  seed_launchd "$D" cron-jobs.a "3:00;15:00" loaded
  sed -i.bak 's/<integer>15</<integer>9</' "$D/home/Library/LaunchAgents/agents.cron-jobs.a.plist"
  rm -f "$D/home/Library/LaunchAgents/agents.cron-jobs.a.plist.bak"
  ck "launchd: the times are the running ones, not the rewritten plist's" "launchd:cron-jobs.a=loaded@3:00;15:00" "$(timers "$D" Darwin)"
}

body_list_launchd_cannot_tell() {
  D="$(branch list-launchd-denied)"
  seed_launchd "$D" cron-jobs.a "3:00" loaded
  ck "launchd: print-disabled unreadable: exit 3" "rc=3" "$(FAKE_PRINT_DISABLED=fail timers "$D" Darwin)"
}

body_list_systemd_states() {
  D="$(branch list-systemd)"
  seed_systemd "$D" cron-jobs "3:00;15:00" loaded
  seed_systemd "$D" nightly-jobs "3:00" disabled
  seed_systemd "$D" audit-test-debt "3:00" file
  ck "systemd: loaded / disabled / file not loaded" "systemd:audit-test-debt=file-only@3:00 systemd:cron-jobs=loaded@3:00;15:00 systemd:nightly-jobs=disabled@3:00" "$(timers "$D" Linux)"
  ck "systemd: the command comes from the service" "/xnode/node /xroot/bin/cron-jobs run --timer cron-jobs --bash /bin/bash" "$(command_of "$D" systemd:cron-jobs)"
  no_unexpected "systemd list" "$D"

  D="$(branch list-systemd-2)"
  seed_systemd "$D" cron-jobs "3:00" active-no-file
  seed_systemd "$D" nightly-jobs "3:00" inactive
  seed_systemd "$D" audit-test-debt "3:00" masked
  ck "systemd: active without a file / stopped / masked" "systemd:audit-test-debt=disabled systemd:cron-jobs=loaded systemd:nightly-jobs=disabled" "$(timers "$D" Linux | sed 's/@[^ ]*//g')"
}

body_list_systemd_unreachable() {
  D="$(branch list-systemd-down)"
  seed_systemd "$D" cron-jobs "3:00;15:00" loaded
  ck "systemd: no user bus: the unit file alone" "systemd:cron-jobs=file-only@3:00;15:00" "$(FAKE_SYSTEMD=1 timers "$D" Linux)"
  D="$(branch list-systemd-down-empty)"
  ck "systemd: no user bus and no unit file: nothing" "" "$(FAKE_SYSTEMD=1 timers "$D" Linux)"
}

body_list_crontab_states() {
  D="$(branch list-cron)"
  seed_other_cron "$D"
  seed_cron "$D" cron-jobs "3:00"
  seed_cron "$D" cron-jobs "15:00" "#"
  seed_cron "$D" nightly-jobs "3:00" "# "
  seed_cron "$D" audit-test-debt "3:00"
  local got
  got="$(FAKE_SYSTEMD=1 timers "$D" Linux)"
  ck "crontab: one live line is loaded, all commented is disabled" "crontab:audit-test-debt=loaded crontab:cron-jobs=loaded crontab:nightly-jobs=disabled" "$(sed 's/@[^ ]*//g' <<<"$got")"
  ck "crontab: the times are the live lines' only" "1" "$(grep -cE 'crontab:cron-jobs=loaded@3:00( |$)' <<<"$got")"
  ck "crontab: the command runs this timer's job" "1" "$(holds "$(command_of "$D" crontab:cron-jobs)" "/xroot/bin/cron-jobs" " run --timer cron-jobs --bash ")"

  D="$(branch list-cron-mac)"
  seed_cron "$D" nightly-jobs "3:00"
  ck "crontab: listed on Darwin too" "crontab:nightly-jobs=loaded@3:00" "$(timers "$D" Darwin)"
}

body_list_crontab_cannot_read() {
  D="$(branch list-cron-denied)"
  seed_cron "$D" cron-jobs "3:00"
  ck "crontab: unreadable (not just absent): exit 3" "rc=3" "$(FAKE_SYSTEMD=1 FAKE_CRON_READ=fail timers "$D" Linux)"
}
