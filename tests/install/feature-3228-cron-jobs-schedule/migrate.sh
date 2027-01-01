#!/usr/bin/env bash
[ "${TEST_FIXTURE_GROUP:-}" = "feature-3228-cron-jobs-schedule" ] || { echo "run through the feature-3228-cron-jobs-schedule entry" >&2; exit 1; }
# The move from the #2488 and #3228 jobs, in the new order (#3383): the new timer first, the old ones only after it is
# there. At no point is the host without a timer.

migrates() {
  local k="$1" n
  n="$(name_on "$k")"
  D="$(branch "move-$k")"
  seed_other_cron "$D"; seed_old "$k" "$D" "$OLD"; seed_old "$k" "$D" "$PREV"
  reg_own "$k" "$D"; ck "$k: register beside the old jobs exits 0" "0" "$?"
  ck "$k: register removes neither old job" "$k:$OLD=loaded@3:00 $k:$n=loaded@3:00 $k:$PREV=loaded@3:00" "$(timers_on "$k" "$D")"
  on "$k" "$D" release --keep "$k:$n"; ck "$k: release --keep exits 0" "0" "$?"
  ck "$k: only the new timer is left" "$k:$n=loaded@3:00" "$(timers_on "$k" "$D")"
  on "$k" "$D" release --keep "$k:$n"; ck "$k: releasing again exits 0 and changes nothing" "0 $k:$n=loaded@3:00" "$? $(timers_on "$k" "$D")"
  ck "$k: the user's own crontab lines stay" "1 1" "$(others_kept "$D")"
  D="$(branch "only-old-$k")"
  seed_old "$k" "$D" "$OLD"
  on "$k" "$D" release; ck "$k: release with only the #2488 job removes it" "0 " "$? $(timers_on "$k" "$D")"
}
body_launchd_migrates_old_job() { migrates launchd; }
body_systemd_migrates_old_job() { migrates systemd; }
body_cron_migrates_old_line() { migrates crontab; }

# old_stays <kind> — the old job cannot be removed: release says so and names it, the new timer keeps running, and the
# next release, with the fault gone, finishes the move.
old_stays() {
  local k="$1" n
  n="$(name_on "$k")"
  D="$(branch "stuck-$k")"
  seed_old "$k" "$D" "$OLD"
  reg_own "$k" "$D"; ck "$k: fixture: the new timer is registered" "0" "$?"
  FAKE_STOP=lie FAKE_CRON_WRITE=lie on "$k" "$D" release --keep "$k:$n"; ck "$k: an old job that stays makes release exit 1" "1" "$?"
  ck "$k: the output names only the old job" "LEFTOVER=$k:$OLD" "$(tr -d '\r' <"$D/out" | grep '^LEFTOVER=')"
  ck "$k: the new timer still runs" "1" "$(timers_on "$k" "$D" | tr ' ' '\n' | grep -cx "$k:$n=loaded@3:00")"
  on "$k" "$D" release --keep "$k:$n"; ck "$k: releasing after the fault finishes the move" "0 $k:$n=loaded@3:00" "$? $(timers_on "$k" "$D")"
}
body_launchd_old_removal_failure() { old_stays launchd; }
body_systemd_old_removal_failure() { old_stays systemd; }
body_cron_old_removal_failure() { old_stays crontab; }

# An old job left on another scheduler than the one now in use goes too.
body_scheduler_switch_leaves_one_job() {
  D="$(branch switch-cron-to-systemd)"
  seed_other_cron "$D"; seed_cron "$D" "$PREV" "3:00"; seed_cron "$D" "$OLD" "3:00"
  reg_own systemd "$D"; ck "systemd is usable now: register exits 0" "0" "$?"
  on systemd "$D" release --keep systemd:cron-jobs; ck "systemd: release --keep exits 0" "0" "$?"
  ck "systemd: the old crontab lines are gone, one timer is left" "systemd:cron-jobs=loaded@3:00 1 1" "$(timers_on systemd "$D") $(others_kept "$D")"
  D="$(branch switch-cron-to-launchd)"
  seed_other_cron "$D"; seed_cron "$D" "$PREV" "3:00"
  reg_own launchd "$D"; on launchd "$D" release --keep launchd:cron-jobs.a; ck "launchd: release --keep exits 0" "0" "$?"
  ck "launchd: the old crontab line is gone, one timer is left" "launchd:cron-jobs.a=loaded@3:00 1 1" "$(timers_on launchd "$D") $(others_kept "$D")"
}

# Old unit files on disk while no `systemctl --user` call works: the crontab takes over and the files go.
body_systemd_unusable_old_units() {
  D="$(branch systemd-unusable-old)"
  seed_systemd "$D" "$OLD" "3:00" file
  reg_own crontab "$D"; ck "no user bus: register falls back to the crontab" "0" "$?"
  ck "no user bus: the old unit files are still there" "2" "$(count "$D/home/.config/systemd/user" "$OLD.*")"
  on crontab "$D" release --keep crontab:cron-jobs; ck "no user bus: release --keep exits 0" "0" "$?"
  ck "no user bus: only the crontab line is left" "crontab:cron-jobs=loaded@3:00 0" "$(timers_on crontab "$D") $(count "$D/home/.config/systemd/user" "$OLD.*")"
}
