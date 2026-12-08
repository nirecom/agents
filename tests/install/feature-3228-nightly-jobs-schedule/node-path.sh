# Sourced inside case "baked-path-leads-with-the-node-dir" (#3228 reopen D2): every scheduler's baked PATH starts
# with the directory of the resolved node (NIGHTLY_JOBS_NODE here) and still carries the registering PATH after it.
NODE_DIR="$(dirname "$NODE_REAL")"
for spec in "cron Linux 1" "systemd Linux 0" "launchd Darwin 1"; do
  read -r S UN SD <<<"$spec"
  D="$(branch "node-path-$S")"
  sched "$D" "$UN" "$SD"; ck "$S: register exits 0" "0" "$?"
  P="$(baked_path "$S" "$D")"
  ck "$S: the job carries a PATH" "yes" "$([ -n "$P" ] && echo yes || echo no)"
  ck "$S: the PATH's first entry is dirname of the resolved node" "1" "$(same "${P%%:*}" "$NODE_DIR")"
  ck "$S: the registering PATH follows (the stub dir is in it)" "1" "$(path_has_under "${P#*:}" "$STUB")"
done
