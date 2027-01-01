#!/usr/bin/env bash
[ "${TEST_FIXTURE_GROUP:-}" = "feature-3383-cron-jobs-schedule" ] || { echo "run through the feature-3383-cron-jobs-schedule entry" >&2; exit 1; }
# `release`: removes every timer whatever its state, judged by what is left. Every call here has a node that fails.

rel() { local d="$1" un="$2"; shift 2; SCHED_NO_NODE=1 sched "$d" "$un" release "$@"; }
leftovers() { tr -d '\r' <"$1/out" | sed -n 's/^LEFTOVER=//p' | LC_ALL=C sort | tr '\n' ' ' | sed 's/ $//'; }
# all_gone <label> <uname> — exit 0, nothing listed, markers gone, node never called; and once more.
all_gone() {
  ck "$1: nothing is left" " [$GONE_MARKERS]" "$(timers "$D" "$2") [$(markers_of "$D")]"
  ck "$1: no node needed" "no" "$(exists "$D/node-used")"
  no_unexpected "$1" "$D"
  rel "$D" "$2"
  ck "$1: the second time also succeeds" "0" "$?"
}

body_release_launchd_every_state() {
  D="$(branch rel-launchd)"
  seed_launchd "$D" cron-jobs.a "3:00;15:00" loaded
  seed_launchd "$D" cron-jobs.b "4:00" loaded disabled
  seed_launchd "$D" nightly-jobs "3:00" plist disabled
  seed_launchd "$D" audit-test-debt "3:00" plist
  seed_cron "$D" nightly-jobs "3:00"
  seed_markers "$D"
  rel "$D" Darwin
  ck "launchd: every state goes: exit 0" "0" "$?"
  ck "launchd: no plist left" "0" "$(count "$D/home/Library/LaunchAgents" 'agents.*')"
  ck "launchd: the plist goes before the job is stopped" "def=0" "$(at_stop "$D" cron-jobs.a | sed 's/.* //')"
  all_gone launchd Darwin
}

body_release_launchd_loaded_without_plist() {
  D="$(branch rel-noplist)"
  seed_launchd "$D" cron-jobs.a "3:00" loaded-no-plist
  rel "$D" Darwin
  ck "launchd: a job whose plist is gone is unloaded too" "0 " "$? $(timers "$D" Darwin)"
  D="$(branch rel-bootout)"
  seed_launchd "$D" cron-jobs.a "3:00" loaded
  FAKE_BOOTOUT=unsupported rel "$D" Darwin
  ck "launchd: without bootout, remove does it" "0  1" "$? $(timers "$D" Darwin) $(has "$D/log" '^launchctl remove agents\.cron-jobs\.a$')"
}

body_release_systemd_every_state() {
  D="$(branch rel-systemd)"
  seed_systemd "$D" cron-jobs "3:00;15:00" loaded
  seed_systemd "$D" nightly-jobs "3:00" disabled
  seed_systemd "$D" audit-test-debt "3:00" file
  seed_other_cron "$D"; seed_cron "$D" nightly-jobs "3:00"
  : >"$D/sd/active/cron-jobs.service"
  seed_markers "$D"
  rel "$D" Linux
  ck "systemd: every state goes, crontab line included: exit 0" "0" "$?"
  ck "systemd: no unit file and no link left" "0" "$(find "$D/home/.config/systemd/user" -type f | wc -l | tr -d ' ')"
  ck "systemd: the running service is not stopped" "yes 0" "$(exists "$D/sd/active/cron-jobs.service") $(has "$D/events" '^stop .*\.service')"
  ck "systemd: the user's own crontab lines stay" "1 1" "$(others_kept "$D")"
  all_gone systemd Linux
}
body_release_systemd_odd_states() {
  D="$(branch rel-systemd-2)"
  seed_systemd "$D" cron-jobs "3:00" active-no-file
  seed_systemd "$D" nightly-jobs "3:00" inactive
  seed_systemd "$D" audit-test-debt "3:00" masked
  rel "$D" Linux
  ck "systemd: active without a file / stopped / masked all go" "0 " "$? $(timers "$D" Linux)"

  D="$(branch rel-systemd-down)"
  seed_systemd "$D" cron-jobs "3:00" loaded
  FAKE_SYSTEMD=1 rel "$D" Linux
  ck "systemd: no user bus: the unit files go, exit 0" "0 0" "$? $(count "$D/home/.config/systemd/user" 'cron-jobs.*')"
}

body_release_crontab() {
  D="$(branch rel-cron)"
  seed_other_cron "$D"
  seed_cron "$D" cron-jobs "3:00"; seed_cron "$D" cron-jobs "15:00" "#"
  seed_cron "$D" nightly-jobs "3:00" "# "; seed_cron "$D" audit-test-debt "3:00"
  seed_markers "$D"
  export FAKE_SYSTEMD=1
  rel "$D" Linux
  ck "crontab: live and commented lines go: exit 0" "0 0" "$? $(lines_with '# agents:' "$D/crontab")"
  ck "crontab: the user's own lines stay" "1 1" "$(others_kept "$D")"
  ck "crontab: written in one go" "1" "$(lines_with 'write crontab' "$D/events")"
  all_gone crontab Linux
  unset FAKE_SYSTEMD
}

body_release_judged_by_what_is_left() {
  local marks
  D="$(branch rel-stopfail-mac)"
  seed_launchd "$D" cron-jobs.a "3:00" loaded
  FAKE_STOP=fail-done rel "$D" Darwin
  ck "launchd: the stop command fails, nothing is left: exit 0" "0 " "$? $(timers "$D" Darwin)"
  D="$(branch rel-stopfail-linux)"
  seed_systemd "$D" cron-jobs "3:00" loaded
  FAKE_STOP=fail-done rel "$D" Linux
  ck "systemd: the stop command fails, nothing is left: exit 0" "0 " "$? $(timers "$D" Linux)"

  D="$(branch rel-lie-mac)"
  seed_launchd "$D" cron-jobs.a "3:00" loaded; seed_launchd "$D" audit-test-debt "3:00" plist
  seed_markers "$D"; marks="$(markers_of "$D")"
  FAKE_STOP=lie rel "$D" Darwin
  ck "launchd: the stop command succeeds, the job stays: exit 1" "1 launchd:cron-jobs.a" "$? $(leftovers "$D")"
  ck "launchd: something is left: the markers come back as they were" "$marks" "$(markers_of "$D")"
  D="$(branch rel-lie-linux)"
  seed_systemd "$D" cron-jobs "3:00" loaded
  FAKE_STOP=lie rel "$D" Linux
  ck "systemd: the stop command succeeds, the timer stays: exit 1" "1 systemd:cron-jobs" "$? $(leftovers "$D")"
  D="$(branch rel-lie-cron)"
  seed_cron "$D" cron-jobs "3:00"
  FAKE_SYSTEMD=1 FAKE_CRON_WRITE=lie rel "$D" Linux
  ck "crontab: the write claims success, the line stays: exit 1" "1 crontab:cron-jobs" "$? $(leftovers "$D")"
}

body_release_cannot_tell() {
  D="$(branch rel-denied-mac)"
  seed_launchd "$D" cron-jobs.a "3:00" loaded
  FAKE_PRINT_DISABLED=fail rel "$D" Darwin
  ck "launchd: what is left cannot be read: exit 1" "1" "$?"
  ck "launchd: the job was still taken down" "" "$(timers "$D" Darwin)"
  D="$(branch rel-denied-cron)"
  seed_other_cron "$D"; seed_cron "$D" cron-jobs "3:00"
  cp "$D/crontab" "$D/before"
  FAKE_SYSTEMD=1 FAKE_CRON_READ=fail rel "$D" Linux
  ck "crontab: unreadable: exit 1, nothing written" "1 same" "$? $(cmp -s "$D/before" "$D/crontab" && echo same || echo changed)"
}

body_release_keep() {
  local marks
  D="$(branch rel-keep)"
  seed_launchd "$D" cron-jobs.a "3:00" loaded; seed_launchd "$D" cron-jobs.b "4:00" loaded
  seed_launchd "$D" nightly-jobs "3:00" loaded enabled; seed_launchd "$D" audit-test-debt "3:00" plist disabled
  seed_markers "$D"; marks="$(markers_of "$D")"
  rel "$D" Darwin --keep launchd:cron-jobs.b --timer cron-jobs.a
  ck "keep on launchd: only the kept one is left" "0 launchd:cron-jobs.b=loaded@4:00" "$? $(timers "$D" Darwin)"
  ck "keep on launchd: the caller's own timer goes last" "cron-jobs.a" "$(stops "$D" | awk '{print $NF}')"
  ck "keep on launchd: the markers stay" "$marks" "$(markers_of "$D")"
  D="$(branch rel-keep-systemd)"
  seed_systemd "$D" cron-jobs "3:00" loaded; seed_systemd "$D" nightly-jobs "3:00" loaded; seed_systemd "$D" audit-test-debt "3:00" loaded
  rel "$D" Linux --keep systemd:cron-jobs --timer nightly-jobs
  ck "keep on systemd: only the kept one is left" "0 systemd:cron-jobs=loaded@3:00" "$? $(timers "$D" Linux)"
  ck "keep on systemd: the caller's own timer goes last" "nightly-jobs" "$(stops "$D" | awk '{print $NF}')"
  D="$(branch rel-keep-cron)"
  seed_other_cron "$D"; seed_cron "$D" cron-jobs "3:00;15:00"; seed_cron "$D" nightly-jobs "3:00"; seed_cron "$D" audit-test-debt "3:00"
  export FAKE_SYSTEMD=1
  rel "$D" Linux --keep crontab:cron-jobs --timer audit-test-debt
  ck "keep on crontab: only the kept one is left" "0 crontab:cron-jobs=loaded@3:00;15:00 1 1" "$? $(timers "$D" Linux) $(others_kept "$D")"
  unset FAKE_SYSTEMD
}

# seed_both <dir-name> — cron-jobs registered in systemd (3:00) and in the crontab (4:00), as a change of scheduler
# leaves it, beside the user's own lines and the markers.
seed_both() {
  D="$(branch "$1")"
  seed_systemd "$D" cron-jobs "3:00" loaded
  seed_other_cron "$D"; seed_cron "$D" cron-jobs "4:00"
  seed_markers "$D"
}
# The same name in two schedulers: only the one --keep names stays, also when that name is the caller's own timer.
# keep_one <systemd|crontab> <time of the kept one> [own timer]
keep_one() {
  local k="$1" at="$2" own="${3:-}" l marks
  l="keep $k${own:+, started by $own}"
  seed_both "rel-both-$k${own:+-own}"; marks="$(markers_of "$D")"
  # shellcheck disable=SC2086  # an empty <own> passes no argument
  rel "$D" Linux --keep "$k:cron-jobs" ${own:+--timer $own}
  ck "$l: only the other scheduler's goes, the user's lines stay" "0 $k:cron-jobs=loaded@$at 1 1" "$? $(timers "$D" Linux) $(others_kept "$D")"
  ck "$l: the markers stay" "$marks" "$(markers_of "$D")"
  if [ "$k" = systemd ]; then ck "$l: the kept timer was never stopped" "0" "$(has "$D/events" '^stop systemd cron-jobs\.timer')"
  else ck "$l: no unit file left" "0" "$(count "$D/home/.config/systemd/user" 'cron-jobs.*')"; fi
}
body_release_keep_systemd() { keep_one systemd "3:00"; }
body_release_keep_crontab() { keep_one crontab "4:00"; }
body_release_keep_systemd_own() { keep_one systemd "3:00" cron-jobs; }
body_release_keep_crontab_own() { keep_one crontab "4:00" cron-jobs; }
# bad_keeps <uname> <timers before> <value...> — in the seeded $D, each value fails and changes nothing.
bad_keeps() {
  local un="$1" before="$2" v marks
  shift 2
  marks="$(markers_of "$D")"
  cp "$D/crontab" "$D/before"
  for v in "$@"; do
    rel "$D" "$un" --keep "$v"
    nz "$un: --keep [$v]: fails" "$?"
    ck "$un: --keep [$v]: changes nothing" "0 same" "$(grep -c . "$D/events") $(cmp -s "$D/before" "$D/crontab" && echo same || echo changed)"
  done
  ck "$un: after every bad --keep: both timers and the markers are as before" "$before $marks" "$(timers "$D" "$un") $(markers_of "$D")"
}
# No scheduler, an unknown one, one this OS does not handle, no name, an unknown name.
body_release_keep_bad_values() {
  seed_both rel-keep-bad
  bad_keeps Linux "crontab:cron-jobs=loaded@4:00 systemd:cron-jobs=loaded@3:00" \
    cron-jobs "" :cron-jobs cron:cron-jobs no-such:cron-jobs task-scheduler:cron-jobs launchd:cron-jobs systemd: systemd:foo
  D="$(branch rel-keep-bad-mac)"
  seed_launchd "$D" cron-jobs.a "3:00" loaded
  seed_other_cron "$D"; seed_cron "$D" cron-jobs "4:00"
  seed_markers "$D"
  bad_keeps Darwin "crontab:cron-jobs=loaded@4:00 launchd:cron-jobs.a=loaded@3:00" systemd:cron-jobs task-scheduler:cron-jobs
}

body_release_own_timer_last() {
  local own
  for own in cron-jobs.a audit-test-debt; do
    D="$(branch "rel-own-$own")"
    seed_launchd "$D" cron-jobs.a "3:00" loaded; seed_launchd "$D" cron-jobs.b "3:00" loaded
    seed_launchd "$D" nightly-jobs "3:00" loaded; seed_launchd "$D" audit-test-debt "3:00" loaded
    seed_markers "$D"
    rel "$D" Darwin --timer "$own"
    ck "launchd: started by $own: all gone" "0 " "$? $(timers "$D" Darwin)"
    ck "launchd: started by $own: it is stopped last" "$own" "$(stops "$D" | awk '{print $NF}')"
    ck "launchd: started by $own: the markers are gone by then" "markers=0" "$(at_stop "$D" "$own" | sed 's/ .*//')"
    ck "launchd: started by $own: they were there for the others" "markers=4" "$(at_stop "$D" cron-jobs.b | sed 's/ .*//')"
  done
  D="$(branch rel-own-systemd)"
  seed_systemd "$D" cron-jobs "3:00" loaded; seed_systemd "$D" nightly-jobs "3:00" loaded; seed_systemd "$D" audit-test-debt "3:00" loaded
  seed_markers "$D"
  rel "$D" Linux --timer cron-jobs
  ck "systemd: own timer last, markers gone by then" "0 cron-jobs markers=0" "$? $(stops "$D" | awk '{print $NF}') $(at_stop "$D" cron-jobs | sed 's/ .*//')"
}
