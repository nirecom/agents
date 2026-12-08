# Sourced inside case "install-marker-written-and-cleared" (#3228 reopen D4): after a successful register the script
# runs its own checkout's bin/nightly-jobs --mark-installed <scheduler> with the resolved node, so
# <AGENTS_STATE_DIR>/logs/nightly-install.json exists; a failed marker write fails the script; --uninstall clears it
# best-effort, and an unresolvable node there only warns.
D="$(branch marker-cron)"
sched "$D" Linux 1; ck "register exits 0" "0" "$?"
ck "the install marker exists" "yes" "$([ -f "$(marker_file "$D")" ] && echo yes || echo no)"
ck "the marker names the cron scheduler" "cron" "$(marker_field "$D" scheduler)"
ck "the marker names a node" "yes" "$([ -n "$(marker_field "$D" node)" ] && echo yes || echo no)"
sched "$D" Linux 1; ck "re-register exits 0" "0" "$?"
ck "re-register leaves one marker file" "1" "$(count "$D/state/logs" 'nightly-install*')"
sched "$D" Linux 1 --uninstall; ck "uninstall exits 0" "0" "$?"
ck "uninstall removes the marker" "no" "$([ -f "$(marker_file "$D")" ] && echo yes || echo no)"

D="$(branch marker-systemd)"
sched "$D" Linux 0; ck "systemd: register exits 0" "0" "$?"
ck "systemd: the marker names the systemd scheduler" "systemd" "$(marker_field "$D" scheduler)"
D="$(branch marker-launchd)"
sched "$D" Darwin 1; ck "launchd: register exits 0" "0" "$?"
ck "launchd: the marker names the launchd scheduler" "launchd" "$(marker_field "$D" scheduler)"

D="$(branch marker-write-fails)"
printf 'x\n' >"$D/state-file"
SCHED_STATE="$(pmform "$D/state-file")" sched "$D" Linux 1; nz "a marker that cannot be written fails the script" "$?"

D="$(branch marker-uninstall-no-node)"
sched "$D" Linux 1; ck "fixture: register exits 0" "0" "$?"
SCHED_NODE="$ROOT/no-such-node" sched "$D" Linux 1 --uninstall; ck "uninstall with no resolvable node exits 0" "0" "$?"
ck "uninstall with no resolvable node still removes the job" "0" "$(lines_with "$NEW" "$D/crontab")"
