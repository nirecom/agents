#!/usr/bin/env bash
[ "${TEST_FIXTURE_GROUP:-}" = "feature-3383-uninstall" ] || { echo "run through the feature-3383-uninstall entry" >&2; exit 1; }
# The guidance for timers that uninstall.sh could not remove (#3383). Uses cases.sh.
# The leftovers list is printed on every run and may name the same timers and commands, so its lines never count.

RM_LAUNCHD='launchctl (bootout|remove|unload)'
RM_SYSTEMD='systemctl --user (disable|stop)'
RM_CRONTAB='crontab -(e|l)'
# The timer's name, not the directory ~/.agents/cron-jobs/ nor bin/cron-jobs.
N_NEW='(^|[^/.a-z-])(agents[.:])?cron-jobs(\.timer)?([^/.a-z-]|\.?$|\. )'

# beyond_list <branch-dir> — both streams without the lines that show a row of the leftovers list.
beyond_list() {
  awk -F'|' 'function trim(s) { gsub(/^[ \t]+|[ \t]+$/, "", s); return s }
    { sub(/\r$/, "") }
    FILENAME == ARGV[1] { if ($0 !~ /^#/ && NF >= 3) { n++; left[n] = trim($2); how[n] = trim($3) } next }
    { for (i = 1; i <= n; i++) if (index($0, left[i]) && index($0, how[i])) next; print }' "$LIST" "$1/out" "$1/err"
}
# guided <branch-dir> <name ERE> <command ERE> — 1 when the output beyond the list has both the name and the command.
guided() {
  local t
  t="$(beyond_list "$1")"
  if grep -qE -- "$2" <<<"$t" && grep -qE -- "$3" <<<"$t"; then echo 1; else echo 0; fi
}

body_something_is_left() {
  D="$(branch un-left-mac)"
  seed_launchd "$D" cron-jobs.a "3:00" loaded; seed_launchd "$D" nightly-jobs "3:00" loaded
  FAKE_STOP=lie un "$D" Darwin
  ck "launchd: jobs that stay: exit 1" "1" "$?"
  ck "launchd: each one is named with how to remove it" "1 1" "$(guided "$D" 'cron-jobs\.a' "$RM_LAUNCHD") $(guided "$D" 'nightly-jobs' "$RM_LAUNCHD")"
  ck "launchd: the mark is there all the same" "yes" "$(mark_ok "$D")"
  D="$(branch un-left-linux)"
  seed_systemd "$D" cron-jobs "3:00" loaded; seed_systemd "$D" nightly-jobs "3:00" loaded
  FAKE_STOP=lie un "$D" Linux
  ck "systemd: timers that stay: exit 1, each named with how to remove it" "1 1 1" "$? $(guided "$D" "$N_NEW" "$RM_SYSTEMD") $(guided "$D" 'nightly-jobs' "$RM_SYSTEMD")"
  D="$(branch un-left-cron)"
  seed_cron "$D" cron-jobs "3:00"; seed_cron "$D" nightly-jobs "3:00"
  FAKE_SYSTEMD=1 FAKE_CRON_WRITE=fail un "$D" Linux
  ck "crontab: lines that stay: exit 1, each named with how to remove it" "1 1 1" "$? $(guided "$D" "$N_NEW" "$RM_CRONTAB") $(guided "$D" 'nightly-jobs' "$RM_CRONTAB")"
}

# The same timers, all removed: the check above must not match then.
body_nothing_is_left() {
  local any='cron-jobs|nightly-jobs'
  D="$(branch un-gone-mac)"
  seed_launchd "$D" cron-jobs.a "3:00" loaded; seed_launchd "$D" nightly-jobs "3:00" loaded
  un "$D" Darwin
  ck "launchd: nothing stays: exit 0, no guidance" "0 0" "$? $(guided "$D" "$any" "$RM_LAUNCHD")"
  D="$(branch un-gone-linux)"
  seed_systemd "$D" cron-jobs "3:00" loaded; seed_systemd "$D" nightly-jobs "3:00" loaded
  un "$D" Linux
  ck "systemd: nothing stays: exit 0, no guidance" "0 0" "$? $(guided "$D" "$any" "$RM_SYSTEMD")"
  D="$(branch un-gone-cron)"
  seed_cron "$D" cron-jobs "3:00"; seed_cron "$D" nightly-jobs "3:00"
  FAKE_SYSTEMD=1 un "$D" Linux
  ck "crontab: nothing stays: exit 0, no guidance" "0 0" "$? $(guided "$D" "$any" "$RM_CRONTAB")"
}
