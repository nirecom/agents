#!/usr/bin/env bash
[ "${TEST_FIXTURE_GROUP:-}" = "feature-3228-cron-jobs-schedule" ] || { echo "run through the feature-3228-cron-jobs-schedule entry" >&2; exit 1; }
# #3228 reopen D2: with no CRON_JOBS_NODE and `node` found under FNM_MULTISHELL_PATH (a per-shell dir gone after
# reboot), the job bakes $FNM_DIR/aliases/default/bin first and drops every PATH entry under FNM_MULTISHELL_PATH.

body_fnm_multishell_node_becomes_the_default_alias() {
  local multi="$ROOT/fnm_multishells/123_456" seg="$ROOT/fnm_multishells/555_1" home="$ROOT/fnm-home" k p
  node_wrapper "$multi/node"
  node_wrapper "$seg/node"
  node_wrapper "$home/aliases/default/bin/node"
  for k in $KINDS; do
    D="$(branch "node-fnm-$k")"
    ( unset CRON_JOBS_NODE; export FNM_DIR="$home" FNM_MULTISHELL_PATH="$multi"; SCHED_PATH_HEAD="$multi" reg_own "$k" "$D" )
    ck "$k: register with an fnm multishell node exits 0" "0" "$?"
    p="$(baked_path "$k" "$D")"
    ck "$k: the PATH's first entry is FNM_DIR/aliases/default/bin" "1" "$(same "${p%%:*}" "$home/aliases/default/bin")"
    ck "$k: no PATH entry under FNM_MULTISHELL_PATH" "0" "$(path_has_under "$p" "$multi")"
    timers_on "$k" "$D" >/dev/null
    ck "$k: the job is started by the default alias's node" "1 0" "$(holds "$(command_of "$D" "$k:$(name_on "$k")")" "$home/aliases/default/bin/node") $(holds "$(command_of "$D" "$k:$(name_on "$k")")" "$multi/node")"
  done
  # FNM_MULTISHELL_PATH unset: a `fnm_multishells` segment in the node's path alone marks it as the fnm exception.
  D="$(branch node-fnm-segment-only)"
  ( unset CRON_JOBS_NODE; export FNM_DIR="$home"; SCHED_PATH_HEAD="$seg" reg_own crontab "$D" )
  ck "segment-only: register exits 0" "0" "$?"
  p="$(baked_path crontab "$D")"
  ck "segment-only: the PATH's first entry is FNM_DIR/aliases/default/bin" "1" "$(same "${p%%:*}" "$home/aliases/default/bin")"
}
