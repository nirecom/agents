#!/usr/bin/env bash
[ "${TEST_FIXTURE_GROUP:-}" = "feature-3228-cron-jobs-schedule" ] || { echo "run through the feature-3228-cron-jobs-schedule entry" >&2; exit 1; }
# #3228 reopen D2: node is resolved before any scheduler is touched. When it cannot be, register exits 1 naming
# CRON_JOBS_NODE, the old job is left alone and nothing is written.

body_unresolvable_node_touches_no_scheduler() {
  local k exit1="$ROOT/exit1-node/node" m1="$ROOT/fnm_multishells/789_0" m2="$ROOT/fnm_multishells/321_0"
  for k in $KINDS; do
    D="$(branch "node-bad-$k")"
    CRON_JOBS_NODE="$ROOT/no-such-node" try_reg "$k" "$D"
    refused "$k: a CRON_JOBS_NODE that is not there" "$k" "$D" "$?" 'CRON_JOBS_NODE'
  done
  # A file that exists but fails when it is run.
  mkdir -p "${exit1%/*}"
  printf '#!/bin/sh\nexit 1\n' >"$exit1"
  chmod +x "$exit1"
  D="$(branch node-exit1)"
  CRON_JOBS_NODE="$exit1" try_reg crontab "$D"
  refused "a node that exits 1" crontab "$D" "$?" 'CRON_JOBS_NODE'

  node_wrapper "$m1/node"
  D="$(branch node-fnm-missing)"
  ( unset CRON_JOBS_NODE; export FNM_DIR="$ROOT/no-fnm-dir" FNM_MULTISHELL_PATH="$m1"; SCHED_PATH_HEAD="$m1" try_reg crontab "$D" )
  refused "fnm: a multishell node with FNM_DIR missing" crontab "$D" "$?" 'CRON_JOBS_NODE'
  node_wrapper "$m2/node"
  mkdir -p "$ROOT/fnm-no-alias/aliases"
  D="$(branch node-fnm-no-alias)"
  ( unset CRON_JOBS_NODE; export FNM_DIR="$ROOT/fnm-no-alias" FNM_MULTISHELL_PATH="$m2"; SCHED_PATH_HEAD="$m2" try_reg crontab "$D" )
  refused "fnm: FNM_DIR without a default-alias node" crontab "$D" "$?" 'CRON_JOBS_NODE'
}
