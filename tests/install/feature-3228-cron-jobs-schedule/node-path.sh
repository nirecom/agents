#!/usr/bin/env bash
[ "${TEST_FIXTURE_GROUP:-}" = "feature-3228-cron-jobs-schedule" ] || { echo "run through the feature-3228-cron-jobs-schedule entry" >&2; exit 1; }
# #3228 reopen D2: the PATH every scheduler bakes starts with the directory of the resolved node (CRON_JOBS_NODE here)
# and still carries the registering PATH after it.

body_baked_path_leads_with_the_node_dir() {
  local k p
  for k in $KINDS; do
    D="$(branch "node-path-$k")"
    reg_own "$k" "$D"; ck "$k: register exits 0" "0" "$?"
    p="$(baked_path "$k" "$D")"
    ck "$k: the job carries a PATH" "yes" "$([ -n "$p" ] && echo yes || echo no)"
    ck "$k: its first entry is dirname of the resolved node" "1" "$(same "${p%%:*}" "$(dirname "$NODE_REAL")")"
    ck "$k: the registering PATH follows (the fakes' dir is in it)" "1" "$(path_has_under "${p#*:}" "$STUB")"
  done
}
