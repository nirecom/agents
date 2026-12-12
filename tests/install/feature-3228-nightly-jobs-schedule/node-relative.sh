# Sourced inside case "relative-nightly-jobs-node-is-refused" (#3228 p3-11): a relative NIGHTLY_JOBS_NODE is refused
# before the existence check with "NIGHTLY_JOBS_NODE '<v>' is not an absolute path." plus a way out (an absolute
# path, or unset it); the old #2488 job, the scheduler and the install marker are left untouched.
REL_MSG_RE() { printf "NIGHTLY_JOBS_NODE '%s' is not an absolute path\\." "$1"; }

# A relative path that DOES resolve from the installer's cwd to a runnable node: refused all the same, so the
# absolute-path check runs before the existence / runs checks.
D="$(branch node-relative-cron)"
seed_old_cron "$D"
node_wrapper "$D/rel/node"
( cd "$D" || exit 97; SCHED_NODE="rel/node" sched "$D" Linux 1 ); nz "relative: an existing relative NIGHTLY_JOBS_NODE exits non-zero" "$?"
ck "relative: the output says the value is not an absolute path" "1" "$(has "$D/out" "$(REL_MSG_RE 'rel/node')")"
ck "relative: the output gives the way out (an absolute path)" "1" "$(has "$D/out" 'absolute path')"
ck "relative: the output gives the way out (unset NIGHTLY_JOBS_NODE)" "1" "$(has "$D/out" '[Uu]nset')"
ck "relative: no 'does not exist' / 'does not run' message (refused first)" "0" "$(has "$D/out" 'does not (exist|run)')"
ck "relative: the old line is left" "1" "$(old_cron_lines "$D/crontab")"
ck "relative: no nightly-jobs line" "0" "$(lines_with "$NEW" "$D/crontab")"
ck "relative: no crontab write at all" "1" "$(no_writes "$D")"
ck "relative: no install marker" "no" "$([ -f "$(marker_file "$D")" ] && echo yes || echo no)"

# A bare command name (no slash at all) is relative too, and gets the same message, not a PATH lookup.
D="$(branch node-relative-bare)"
seed_old_cron "$D"
SCHED_NODE="node" sched "$D" Linux 1; nz "bare: NIGHTLY_JOBS_NODE=node exits non-zero" "$?"
ck "bare: the output says 'node' is not an absolute path" "1" "$(has "$D/out" "$(REL_MSG_RE 'node')")"
ck "bare: no crontab write at all" "1" "$(no_writes "$D")"
ck "bare: no install marker" "no" "$([ -f "$(marker_file "$D")" ] && echo yes || echo no)"

# A dot-relative value on systemd: same refusal, the old units untouched.
D="$(branch node-relative-systemd)"
seed_old_systemd "$D"
SCHED_NODE="./no-such/node" sched "$D" Linux 0; nz "systemd: ./no-such/node exits non-zero" "$?"
ck "systemd: the output says './no-such/node' is not an absolute path" "1" "$(has "$D/out" "$(REL_MSG_RE '\./no-such/node')")"
ck "systemd: the old unit files are left" "2" "$(count "$D/home/.config/systemd/user" "$OLD.*")"
ck "systemd: no systemctl enable/disable/daemon-reload" "1" "$(no_writes "$D")"

# Counterpart: the absolute NODE_REAL still registers (the check does not refuse absolute paths).
D="$(branch node-absolute-counterpart)"
sched "$D" Linux 1; ck "absolute: the default absolute NIGHTLY_JOBS_NODE registers (rc 0)" "0" "$?"
ck "absolute: no 'not an absolute path' message" "0" "$(has "$D/out" 'is not an absolute path')"
ck "absolute: one nightly-jobs line" "1" "$(lines_with "# agents:$NEW" "$D/crontab")"
