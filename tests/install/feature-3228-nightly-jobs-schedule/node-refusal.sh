# Sourced inside case "unresolvable-node-touches-no-scheduler" (#3228 reopen D2): node is resolved before the removal
# loop; when it cannot be (NIGHTLY_JOBS_NODE names no runnable node, or an fnm multishell node with FNM_DIR missing)
# the script exits non-zero naming NIGHTLY_JOBS_NODE, the old #2488 job is left alone and no scheduler is written.
BAD="$ROOT/no-such-node"
D="$(branch node-bad-cron)"
seed_old_cron "$D"
SCHED_NODE="$BAD" sched "$D" Linux 1; nz "cron: a bad NIGHTLY_JOBS_NODE exits non-zero" "$?"
ck "cron: the old line is left" "1" "$(lines_with "$OLD" "$D/crontab")"
ck "cron: no nightly-jobs line" "0" "$(lines_with "$NEW" "$D/crontab")"
ck "cron: no crontab write at all" "1" "$(no_writes "$D")"
ck "cron: the output names NIGHTLY_JOBS_NODE" "1" "$(has "$D/out" 'NIGHTLY_JOBS_NODE')"
ck "cron: no install marker" "no" "$([ -f "$(marker_file "$D")" ] && echo yes || echo no)"

D="$(branch node-bad-systemd)"
seed_old_systemd "$D"
SCHED_NODE="$BAD" sched "$D" Linux 0; nz "systemd: a bad NIGHTLY_JOBS_NODE exits non-zero" "$?"
ck "systemd: the old unit files are left" "2" "$(count "$D/home/.config/systemd/user" "$OLD.*")"
ck "systemd: no nightly-jobs unit" "0" "$(count "$D/home/.config/systemd/user" "*$NEW*")"
ck "systemd: no systemctl enable/disable/daemon-reload" "1" "$(no_writes "$D")"

D="$(branch node-bad-launchd)"
seed_old_launchd "$D"
SCHED_NODE="$BAD" sched "$D" Darwin 1; nz "launchd: a bad NIGHTLY_JOBS_NODE exits non-zero" "$?"
ck "launchd: the old plist is left" "1" "$(count "$D/home/Library/LaunchAgents" "*$OLD*.plist")"
ck "launchd: no nightly-jobs plist" "0" "$(count "$D/home/Library/LaunchAgents" "*$NEW*.plist")"
ck "launchd: no launchctl call" "1" "$(no_writes "$D")"

D="$(branch node-fnm-missing)"
seed_old_cron "$D"
MULTI2="$ROOT/fnm_multishells/789_0"
node_wrapper "$MULTI2/node"
SCHED_NODE_UNSET=1 SCHED_FNM_DIR="$ROOT/no-fnm-dir" SCHED_FNM_MULTI="$MULTI2" SCHED_PATH_HEAD="$MULTI2" sched "$D" Linux 1
nz "fnm: a multishell node with FNM_DIR missing exits non-zero" "$?"
ck "fnm: the old line is left" "1" "$(lines_with "$OLD" "$D/crontab")"
ck "fnm: no crontab write at all" "1" "$(no_writes "$D")"
ck "fnm: the output names NIGHTLY_JOBS_NODE" "1" "$(has "$D/out" 'NIGHTLY_JOBS_NODE')"

# Check (d): NIGHTLY_JOBS_NODE names a file that exists but fails `-e "process.exit(0)"` (exit 1).
EXIT1="$ROOT/exit1-node/node"
mkdir -p "$(dirname "$EXIT1")"
printf '#!/bin/sh\nexit 1\n' >"$EXIT1"
chmod +x "$EXIT1"
D="$(branch node-exit1-cron)"
seed_old_cron "$D"
SCHED_NODE="$EXIT1" sched "$D" Linux 1; nz "exit1: a node that exits 1 makes the installer exit non-zero" "$?"
ck "exit1: the old line is left" "1" "$(lines_with "$OLD" "$D/crontab")"
ck "exit1: no nightly-jobs line" "0" "$(lines_with "$NEW" "$D/crontab")"
ck "exit1: no crontab write at all" "1" "$(no_writes "$D")"
ck "exit1: the output names NIGHTLY_JOBS_NODE" "1" "$(has "$D/out" 'NIGHTLY_JOBS_NODE')"

# fnm exception with FNM_DIR present but no aliases/default/bin/node in it.
D="$(branch node-fnm-no-alias)"
seed_old_cron "$D"
MULTI3="$ROOT/fnm_multishells/321_0"
node_wrapper "$MULTI3/node"
mkdir -p "$ROOT/fnm-no-alias/aliases"
SCHED_NODE_UNSET=1 SCHED_FNM_DIR="$ROOT/fnm-no-alias" SCHED_FNM_MULTI="$MULTI3" SCHED_PATH_HEAD="$MULTI3" sched "$D" Linux 1
nz "fnm-no-alias: FNM_DIR without a default-alias node exits non-zero" "$?"
ck "fnm-no-alias: the old line is left" "1" "$(lines_with "$OLD" "$D/crontab")"
ck "fnm-no-alias: no nightly-jobs line" "0" "$(lines_with "$NEW" "$D/crontab")"
ck "fnm-no-alias: no crontab write at all" "1" "$(no_writes "$D")"
ck "fnm-no-alias: the output names NIGHTLY_JOBS_NODE" "1" "$(has "$D/out" 'NIGHTLY_JOBS_NODE')"
