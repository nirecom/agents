# Sourced by tests/install/feature-3228-nightly-jobs-schedule.sh: the bodies of the three plain register / uninstall
# cases (launchd on Darwin, systemd --user on Linux, the crontab fallback). Uses ./lib.sh's helpers.

body_launchd_on_darwin() {
  D="$(branch launchd)"
  LA="$D/home/Library/LaunchAgents"
  sched "$D" Darwin 1; ck "first register exits 0" "0" "$?"
  sched "$D" Darwin 1; ck "second register exits 0" "0" "$?"
  ck "exactly one nightly-jobs plist" "1" "$(count "$LA" "*$NEW*.plist")"
  ck "launchctl was asked to load the job" "1" "$(has "$D/log" '^launchctl (load|bootstrap)')"
  PA="$(sed -n '/<key>ProgramArguments<\/key>/,/<\/array>/p' "$LA"/*$NEW*.plist 2>/dev/null)"
  ck "ProgramArguments names this checkout's absolute bin/nightly-jobs" "1" "$(names_cli "$PA")"
  SCI="$(sed -n '/<key>StartCalendarInterval<\/key>/,/<\/dict>/p' "$LA"/*$NEW*.plist 2>/dev/null | tr -d ' \t\r\n')"
  ck "StartCalendarInterval is Hour 3, Minute 0" "1 1" "$(has_text "$SCI" '<key>Hour</key><integer>3</integer>') $(has_text "$SCI" '<key>Minute</key><integer>0</integer>')"
  ck "no cron entry on Darwin" "no" "$([ -f "$D/crontab" ] && echo yes || echo no)"
  ck "no systemd unit on Darwin" "0" "$(count "$D/home/.config/systemd/user" "*$NEW*")"
  sched "$D" Darwin 1 --uninstall; ck "uninstall exits 0" "0" "$?"
  ck "uninstall removes the plist" "0" "$(count "$LA" "*$NEW*.plist")"
  ck "launchctl was asked to unload the job" "1" "$(has "$D/log" '^launchctl (unload|bootout)')"
  sched "$D" Darwin 1 --uninstall; ck "uninstall when absent exits 0" "0" "$?"
}

body_systemd_user_timer_on_linux() {
  D="$(branch systemd)"
  U="$D/home/.config/systemd/user"
  sched "$D" Linux 0; ck "first register exits 0" "0" "$?"
  sched "$D" Linux 0; ck "second register exits 0" "0" "$?"
  ck "exactly one nightly-jobs timer" "1" "$(count "$U" "*$NEW*.timer")"
  ck "exactly one nightly-jobs service" "1" "$(count "$U" "*$NEW*.service")"
  ck "the timer has an OnCalendar schedule at 03:00" "1" "$(cat "$U"/*$NEW*.timer 2>/dev/null | grep -c '^OnCalendar=.*03:00' | awk '{print ($1 > 0)}')"
  ck "systemctl --user enabled the timer" "1" "$(has "$D/log" '^systemctl --user .*enable')"
  ck "ExecStart names this checkout's absolute bin/nightly-jobs" "1" "$(names_cli "$(grep -h '^ExecStart=' "$U"/*$NEW*.service 2>/dev/null)")"
  ck "no cron entry when systemd is usable" "no" "$([ -f "$D/crontab" ] && echo yes || echo no)"
  ck "no LaunchAgent on Linux" "0" "$(count "$D/home/Library/LaunchAgents" "*$NEW*")"
  sched "$D" Linux 0 --uninstall; ck "uninstall exits 0" "0" "$?"
  ck "uninstall removes the timer and the service" "0" "$(count "$U" "*$NEW*")"
  ck "systemctl --user disabled the timer" "1" "$(has "$D/log" '^systemctl --user .*disable')"
  sched "$D" Linux 0 --uninstall; ck "uninstall when absent exits 0" "0" "$?"
}

body_crontab_fallback() {
  D="$(branch cron)"
  printf '0 1 * * * /usr/bin/keep-me\n' >"$D/crontab"
  sched "$D" Linux 1; ck "first register exits 0" "0" "$?"
  sched "$D" Linux 1; ck "second register exits 0" "0" "$?"
  ck "exactly one nightly-jobs line" "1" "$(lines_with "$NEW" "$D/crontab")"
  ck "the unrelated line is kept" "1" "$(lines_with 'keep-me' "$D/crontab")"
  ck "the cron line names this checkout's absolute bin/nightly-jobs" "1" "$(names_cli "$(grep "$NEW" "$D/crontab" 2>/dev/null)")"
  ck "the cron line fires at 03:00 daily (0 3 * * *)" "1" "$(grep "$NEW" "$D/crontab" 2>/dev/null | grep -c '^0 3 \* \* \* ')"
  ck "no systemd unit without a usable systemd" "0" "$(count "$D/home/.config/systemd/user" "*$NEW*")"
  sched "$D" Linux 1 --uninstall; ck "uninstall exits 0" "0" "$?"
  ck "uninstall removes the nightly-jobs line" "0" "$(lines_with "$NEW" "$D/crontab")"
  ck "uninstall keeps the unrelated line" "1" "$(lines_with 'keep-me' "$D/crontab")"
  sched "$D" Linux 1 --uninstall; ck "uninstall when absent exits 0" "0" "$?"
  E="$(branch cron-empty)"
  sched "$E" Linux 1 --uninstall; ck "uninstall with no crontab at all exits 0" "0" "$?"
}
