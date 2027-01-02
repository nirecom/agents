#!/usr/bin/env bash
[ "${TEST_FIXTURE_GROUP:-}" = "feature-3228-cron-jobs-schedule" ] || { echo "run through the feature-3228-cron-jobs-schedule entry" >&2; exit 1; }
# The install marker (#3228 D4) belongs to the CLI since #3383: register neither writes it nor depends on being able
# to, and release clears it without node.

body_install_marker_is_not_the_scripts() {
  local k
  for k in $KINDS; do
    D="$(branch "marker-$k")"
    reg_own "$k" "$D"; ck "$k: register exits 0" "0" "$?"
    ck "$k: register writes no marker" "$GONE_MARKERS" "$(markers_of "$D")"
  done
  D="$(branch marker-unwritable)"
  rmdir "$D/state"
  : >"$D/state"
  reg_own crontab "$D"; ck "a state dir that cannot hold a marker does not fail register" "0 crontab:cron-jobs=loaded@3:00" "$? $(timers_on crontab "$D")"
  D="$(branch marker-release)"
  reg_own crontab "$D"; ck "fixture: register exits 0" "0" "$?"
  seed_markers "$D"
  CRON_JOBS_NODE="$ROOT/no-such-node" SCHED_NO_NODE=1 on crontab "$D" release; ck "release with no node that runs exits 0" "0" "$?"
  ck "release removes the timer and every marker" " $GONE_MARKERS" "$(timers_on crontab "$D") $(markers_of "$D")"
}
