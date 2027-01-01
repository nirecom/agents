#!/usr/bin/env bash
[ "${TEST_FIXTURE_GROUP:-}" = "feature-3228-cron-jobs-schedule" ] || { echo "run through the feature-3228-cron-jobs-schedule entry" >&2; exit 1; }
# #3228 p3-11: a relative CRON_JOBS_NODE is refused before the existence check with "CRON_JOBS_NODE '<v>' is not an
# absolute path." plus a way out; the old job, the scheduler and the marker are left untouched.

body_relative_node_is_refused() {
  local v
  # A relative path that does lead to a runnable node from the caller's cwd is refused all the same.
  D="$(branch node-relative)"
  node_wrapper "$D/rel/node"
  ( cd "$D" || exit 97; CRON_JOBS_NODE="rel/node" try_reg crontab "$D" )
  refused "an existing relative path" crontab "$D" "$?" "CRON_JOBS_NODE 'rel/node' is not an absolute path\\."
  ck "an existing relative path: the way out is given, and no other reason" "1 0" "$(has "$D/reg.err" '[Uu]nset') $(has "$D/reg.err" 'does not (exist|run)')"

  # A bare command name is relative too: the same message, not a PATH lookup.
  for v in node ./no-such/node; do
    D="$(branch "node-relative-${v//[^a-z]/_}")"
    CRON_JOBS_NODE="$v" try_reg systemd "$D"
    refused "CRON_JOBS_NODE=$v" systemd "$D" "$?" "CRON_JOBS_NODE '$v' is not an absolute path\\."
  done

  D="$(branch node-absolute)"
  reg_own crontab "$D"; ck "an absolute CRON_JOBS_NODE registers" "0 crontab:cron-jobs=loaded@3:00" "$? $(timers_on crontab "$D")"
}
