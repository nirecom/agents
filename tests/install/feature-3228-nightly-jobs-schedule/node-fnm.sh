# Sourced inside case "fnm-multishell-node-baked-as-the-default-alias" (#3228 reopen D2): with no NIGHTLY_JOBS_NODE
# and `node` found under FNM_MULTISHELL_PATH (a per-shell dir gone after reboot), the job bakes
# $FNM_DIR/aliases/default/bin first and drops every PATH entry under FNM_MULTISHELL_PATH.
MULTI="$ROOT/fnm_multishells/123_456"
FNMD="$ROOT/fnm-home"
node_wrapper "$MULTI/node"
node_wrapper "$FNMD/aliases/default/bin/node"
for spec in "cron Linux 1" "systemd Linux 0" "launchd Darwin 1"; do
  read -r S UN SD <<<"$spec"
  D="$(branch "node-fnm-$S")"
  SCHED_NODE_UNSET=1 SCHED_FNM_DIR="$FNMD" SCHED_FNM_MULTI="$MULTI" SCHED_PATH_HEAD="$MULTI" sched "$D" "$UN" "$SD"
  ck "$S: register with an fnm multishell node exits 0" "0" "$?"
  P="$(baked_path "$S" "$D")"
  ck "$S: the PATH's first entry is FNM_DIR/aliases/default/bin" "1" "$(same "${P%%:*}" "$FNMD/aliases/default/bin")"
  ck "$S: no PATH entry under FNM_MULTISHELL_PATH" "0" "$(path_has_under "$P" "$MULTI")"
done

# FNM_MULTISHELL_PATH unset: a `fnm_multishells` segment in the node's path alone marks it as the fnm exception.
MULTI4="$ROOT/fnm_multishells/555_1"
node_wrapper "$MULTI4/node"
D="$(branch node-fnm-segment-only)"
SCHED_NODE_UNSET=1 SCHED_FNM_DIR="$FNMD" SCHED_PATH_HEAD="$MULTI4" sched "$D" Linux 1
ck "segment-only: register exits 0" "0" "$?"
P="$(baked_path cron "$D")"
ck "segment-only: the PATH's first entry is FNM_DIR/aliases/default/bin" "1" "$(same "${P%%:*}" "$FNMD/aliases/default/bin")"
