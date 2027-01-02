#!/usr/bin/env bash
[ "${TEST_FIXTURE_GROUP:-}" = "feature-3228-cron-jobs-schedule" ] || { echo "run through the feature-3228-cron-jobs-schedule entry" >&2; exit 1; }
# The plain round trip on each scheduler, with node and bash resolved by the script itself (no --node, no --bash):
# register twice, one timer at 03:00, release, release again.

round_trip() {
  local k="$1" n
  n="$(name_on "$k")"
  D="$(branch "trip-$k")"
  seed_other_cron "$D"
  reg_own "$k" "$D"; ck "$k: first register exits 0" "0" "$?"
  reg_own "$k" "$D"; ck "$k: second register exits 0" "0" "$?"
  ck "$k: exactly one timer in all, at 3:00" "$k:$n=loaded@3:00" "$(timers_on "$k" "$D")"
  ck "$k: it runs this checkout's bin/cron-jobs with CRON_JOBS_NODE and CRON_JOBS_BASH" "1" "$(job_ok "$(command_of "$D" "$k:$n")" "$n")"
  on "$k" "$D" release; ck "$k: release exits 0" "0" "$?"
  ck "$k: release removes it" "" "$(timers_on "$k" "$D")"
  ck "$k: the user's own crontab lines stay" "1 1" "$(others_kept "$D")"
  on "$k" "$D" release; ck "$k: release with nothing registered exits 0" "0" "$?"
}
body_launchd_on_darwin() { round_trip launchd; }
body_systemd_user_timer_on_linux() { round_trip systemd; }
body_crontab_fallback() {
  round_trip crontab
  D="$(branch cron-empty)"
  on crontab "$D" release; ck "crontab: release with no crontab at all exits 0" "0" "$?"
}
