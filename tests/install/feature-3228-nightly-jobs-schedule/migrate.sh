# Sourced by tests/install/feature-3228-nightly-jobs-schedule.sh: the bodies of the #2488 old-job migration cases
# (each scheduler moves the old job; a failed old removal registers nothing) and the scheduler switch. Uses ./lib.sh.

body_launchd_migrates_old_job() {
  D="$(branch launchd-migrate)"
  LA="$D/home/Library/LaunchAgents"
  seed_old_launchd "$D"
  ck "fixture: the old plist is present" "1" "$(count "$LA" "*$OLD*.plist")"
  sched "$D" Darwin 1; ck "register over an old job exits 0" "0" "$?"
  ck "the old audit-test-debt plist is removed" "0" "$(count "$LA" "*$OLD*.plist")"
  ck "launchctl was asked to unload the old job" "1" "$(has "$D/log" "^launchctl (unload|bootout).*agents\.$OLD")"
  ck "exactly one nightly-jobs plist" "1" "$(count "$LA" "*$NEW*.plist")"
  sched "$D" Darwin 1; ck "re-run exits 0" "0" "$?"
  ck "re-run leaves one plist in all (no duplicate, no old)" "1" "$(count "$LA" '*.plist')"
  seed_old_launchd "$D"
  sched "$D" Darwin 1 --uninstall; ck "uninstall with the new and the old job exits 0" "0" "$?"
  ck "uninstall removes the new and the old plist" "0" "$(count "$LA" '*.plist')"
  F="$(branch launchd-only-old)"
  seed_old_launchd "$F"
  sched "$F" Darwin 1 --uninstall; ck "uninstall with only the old job exits 0" "0" "$?"
  ck "uninstall removes the old plist alone" "0" "$(count "$F/home/Library/LaunchAgents" '*.plist')"
}

body_launchd_old_removal_failure() {
  D="$(branch launchd-fail)"
  LA="$D/home/Library/LaunchAgents"
  seed_old_launchd "$D"
  STUB_FAIL_OLD=1 sched "$D" Darwin 1; nz "failed old removal exits non-zero" "$?"
  ck "no nightly-jobs plist is written" "0" "$(count "$LA" "*$NEW*.plist")"
  ck "launchctl never loaded a nightly-jobs job" "0" "$(has "$D/log" "^launchctl (load|bootstrap).*$NEW")"
  ck "the old plist is left as it was" "1" "$(count "$LA" "*$OLD*.plist")"
  ck "the output names the old job" "1" "$(has "$D/out" "$OLD")"
  sched "$D" Darwin 1; ck "re-run after the fault exits 0 and finishes the move" "0" "$?"
  ck "after the re-run: new plist only" "1 0" "$(count "$LA" "*$NEW*.plist") $(count "$LA" "*$OLD*.plist")"
}

body_systemd_migrates_old_job() {
  D="$(branch systemd-migrate)"
  U="$D/home/.config/systemd/user"
  seed_old_systemd "$D"
  sched "$D" Linux 0; ck "register over an old job exits 0" "0" "$?"
  ck "the old audit-test-debt unit files are removed" "0" "$(count "$U" "$OLD.*")"
  ck "systemctl --user disabled the old timer" "1" "$(has "$D/log" "^systemctl --user .*disable.*$OLD\.(timer|service)")"
  ck "exactly one nightly-jobs timer and service" "1 1" "$(count "$U" "*$NEW*.timer") $(count "$U" "*$NEW*.service")"
  sched "$D" Linux 0; ck "re-run exits 0" "0" "$?"
  ck "re-run leaves one timer and one service in all" "1 1" "$(count "$U" '*.timer') $(count "$U" '*.service')"
  seed_old_systemd "$D"
  sched "$D" Linux 0 --uninstall; ck "uninstall with the new and the old job exits 0" "0" "$?"
  ck "uninstall removes the new and the old units" "0 0" "$(count "$U" '*.timer') $(count "$U" '*.service')"
  F="$(branch systemd-only-old)"
  seed_old_systemd "$F"
  sched "$F" Linux 0 --uninstall; ck "uninstall with only the old job exits 0" "0" "$?"
  ck "uninstall removes the old units alone" "0" "$(count "$F/home/.config/systemd/user" "$OLD.*")"
}

body_systemd_old_removal_failure() {
  D="$(branch systemd-fail)"
  U="$D/home/.config/systemd/user"
  seed_old_systemd "$D"
  STUB_FAIL_OLD=1 sched "$D" Linux 0; nz "failed old removal exits non-zero" "$?"
  ck "no nightly-jobs unit is written" "0" "$(count "$U" "*$NEW*")"
  ck "systemctl never enabled a nightly-jobs timer" "0" "$(has "$D/log" "^systemctl --user .*enable.*$NEW")"
  ck "the old unit files are left as they were" "2" "$(count "$U" "$OLD.*")"
  ck "the output names the old job" "1" "$(has "$D/out" "$OLD")"
}

body_cron_migrates_old_line() {
  D="$(branch cron-migrate)"
  printf '0 1 * * * /usr/bin/keep-me\n' >"$D/crontab"
  seed_old_cron "$D"
  sched "$D" Linux 1; ck "register over an old line exits 0" "0" "$?"
  ck "the old audit-test-debt line is removed" "0" "$(old_cron_lines "$D/crontab")"
  ck "exactly one nightly-jobs line" "1" "$(lines_with "$NEW" "$D/crontab")"
  ck "the unrelated line is kept" "1" "$(lines_with 'keep-me' "$D/crontab")"
  sched "$D" Linux 1; ck "re-run exits 0" "0" "$?"
  ck "re-run leaves one nightly-jobs line and no old line" "1 0" "$(lines_with "$NEW" "$D/crontab") $(old_cron_lines "$D/crontab")"
  seed_old_cron "$D"
  sched "$D" Linux 1 --uninstall; ck "uninstall with the new and the old line exits 0" "0" "$?"
  ck "uninstall removes the new and the old line" "0 0" "$(lines_with "$NEW" "$D/crontab") $(old_cron_lines "$D/crontab")"
  ck "uninstall keeps the unrelated line" "1" "$(lines_with 'keep-me' "$D/crontab")"
  F="$(branch cron-only-old)"
  seed_old_cron "$F"
  sched "$F" Linux 1 --uninstall; ck "uninstall with only the old line exits 0" "0" "$?"
  ck "uninstall removes the old line alone" "0" "$(old_cron_lines "$F/crontab")"
}

body_cron_old_removal_failure() {
  D="$(branch cron-fail)"
  seed_old_cron "$D"
  STUB_FAIL_OLD=1 sched "$D" Linux 1; nz "failed old removal exits non-zero" "$?"
  ck "no nightly-jobs line is written" "0" "$(lines_with "$NEW" "$D/crontab")"
  ck "the old line is left as it was" "1" "$(old_cron_lines "$D/crontab")"
  ck "the output names the old job" "1" "$(has "$D/out" "$OLD")"
}

body_scheduler_switch_leaves_one_job() {
  D="$(branch switch-cron-to-systemd)"
  U="$D/home/.config/systemd/user"
  printf '0 1 * * * /usr/bin/keep-me\n' >"$D/crontab"
  sched "$D" Linux 1; ck "fixture: a cron registration exits 0" "0" "$?"
  ck "fixture: one nightly-jobs cron line" "1" "$(lines_with "$NEW" "$D/crontab")"
  sched "$D" Linux 0; ck "register after systemd became usable exits 0" "0" "$?"
  ck "the stale nightly-jobs cron line is removed" "0" "$(lines_with "$NEW" "$D/crontab")"
  ck "the unrelated cron line is kept" "1" "$(lines_with 'keep-me' "$D/crontab")"
  ck "exactly one nightly-jobs timer" "1" "$(count "$U" "*$NEW*.timer")"
  seed_old_cron "$D"
  sched "$D" Linux 1; ck "register after falling back to cron exits 0" "0" "$?"
  ck "one nightly-jobs cron line and no old line" "1 0" "$(lines_with "$NEW" "$D/crontab") $(old_cron_lines "$D/crontab")"
  printf '0 3 * * * /xroot/bin/nightly-jobs # agents:nightly-jobs\n' >>"$D/crontab"
  sched "$D" Linux 0 --uninstall; ck "uninstall from the systemd side exits 0" "0" "$?"
  ck "uninstall removes the systemd units" "0" "$(count "$U" "*$NEW*")"
  ck "uninstall also removes every nightly-jobs cron line" "0" "$(lines_with "$NEW" "$D/crontab")"
  ck "uninstall keeps the unrelated cron line" "1" "$(lines_with 'keep-me' "$D/crontab")"
  M="$(branch switch-cron-to-launchd)"
  printf '0 3 * * * /xroot/bin/nightly-jobs # agents:nightly-jobs\n' >"$M/crontab"
  sched "$M" Darwin 1; ck "launchd register over a cron line exits 0" "0" "$?"
  ck "the cron line is removed on Darwin" "0" "$(lines_with "$NEW" "$M/crontab")"
  ck "exactly one nightly-jobs plist" "1" "$(count "$M/home/Library/LaunchAgents" "*$NEW*.plist")"
}
