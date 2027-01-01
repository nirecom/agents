#!/usr/bin/env bash
if [ "${BASH_SOURCE[0]}" = "$0" ]; then echo "lib.sh: source only" >&2; exit 1; fi
# Helpers of feature-3228-cron-jobs-schedule*.sh on top of the shared pins / fakes / lib of
# feature-3383-cron-jobs-schedule: one <kind> word (launchd | systemd | crontab) picks the OS and the scheduler state.

OLD="audit-test-debt"
PREV="nightly-jobs"
KINDS="launchd systemd crontab"
unset FNM_DIR FNM_MULTISHELL_PATH

# on <kind> <branch-dir> <args...> — the registration script on a host where <kind> is the scheduler it must pick.
on() {
  local k="$1" d="$2"
  shift 2
  case "$k" in
    launchd) sched "$d" Darwin "$@" ;;
    systemd) sched "$d" Linux "$@" ;;
    crontab) FAKE_SYSTEMD=1 sched "$d" Linux "$@" ;;
  esac
}
# timers_on <kind> <branch-dir> — `list` on that host, as ./lib.sh's `timers` prints it.
timers_on() { case "$1" in launchd) timers "$2" Darwin ;; systemd) timers "$2" Linux ;; crontab) FAKE_SYSTEMD=1 timers "$2" Linux ;; esac; }
# name_on <kind> — the logical name a first registration takes there.
name_on() { if [ "$1" = launchd ]; then echo cron-jobs.a; else echo cron-jobs; fi; }
# reg_own <kind> <branch-dir> — register at 3:00 without --node and --bash, so the script resolves both itself.
reg_own() { on "$1" "$2" register --name "$(name_on "$1")" --times "3:00"; }
# seed_old <kind> <branch-dir> <name> — an old job of that name, registered and running.
seed_old() { case "$1" in launchd) seed_launchd "$2" "$3" "3:00" loaded enabled ;; systemd) seed_systemd "$2" "$3" "3:00" loaded ;; crontab) seed_cron "$2" "$3" "3:00" ;; esac; }

# plist_of / service_of / line_of <branch-dir> — the definition a registration wrote.
plist_of() { printf '%s' "$1/home/Library/LaunchAgents/agents.cron-jobs.a.plist"; }
service_of() { printf '%s' "$1/home/.config/systemd/user/cron-jobs.service"; }
line_of() { grep "# agents:cron-jobs\$" "$1/crontab" 2>/dev/null; }

# no_writes <branch-dir> — 1 when no scheduler was asked to change anything (reads are fine), else 0.
no_writes() {
  if grep -qE '^(crontab ([^-]|-r|-$|$)|launchctl (load|unload|bootstrap|bootout|remove|enable|disable)|systemctl --user .*(enable|disable|daemon-reload|start|stop|unmask))' "$1/log" 2>/dev/null; then echo 0; else echo 1; fi
}
# refused <label> <kind> <branch-dir> <rc> <message ERE> — a failed register left the old timer and wrote nothing.
refused() {
  ck "$1: exits 1" "1" "$4"
  ck "$1: the old timer is still the only one" "$2:$OLD=loaded@3:00" "$(timers_on "$2" "$3")"
  ck "$1: no scheduler write, no marker" "1 $GONE_MARKERS" "$(no_writes "$3") $(markers_of "$3")"
  ck "$1: the message says why" "1" "$(printf '%s' "$(cat "$3/reg.err" 2>/dev/null)" | grep -cE -- "$5" | awk '{print ($1 > 0)}')"
}
# try_reg <kind> <branch-dir> — reg_own over a seeded old job, both its streams kept in <dir>/reg.err.
try_reg() { local rc; seed_old "$1" "$2" "$OLD"; reg_own "$1" "$2"; rc=$?; cat "$2/err" "$2/out" >"$2/reg.err"; return "$rc"; }

# baked_path <kind> <branch-dir> — the PATH the registered job carries; empty when none.
baked_path() {
  case "$1" in
    crontab) line_of "$2" | sed -n "s/^.* PATH='\([^']*\)'.*\$/\1/p" ;;
    systemd) sed -n 's/^Environment="PATH=\(.*\)"$/\1/p' "$(service_of "$2")" 2>/dev/null ;;
    launchd) tr -d '\r\n' <"$(plist_of "$2")" 2>/dev/null | sed -n 's|.*<key>PATH</key>[[:space:]]*<string>\([^<]*\)</string>.*|\1|p' ;;
  esac
}
# path_has_under <path-value> <dir> — 1 when some entry of <path-value> is <dir> or under it (any path form), else 0.
path_has_under() {
  local e f fs
  fs="$(forms "$2")"   # once: asking cygpath again for every PATH entry took most of the test's time
  while IFS= read -r e; do
    [ -n "$e" ] || continue
    while IFS= read -r f; do
      if [ -n "$f" ] && { [[ ${e,,} == "$f" ]] || [[ ${e,,} == *"${f%/}/"* ]]; }; then echo 1; return; fi
    done <<<"$fs"
  done < <(printf '%s\n' "$1" | tr ':' '\n')
  echo 0
}
# node_wrapper <file> — a `node` that execs the real node, so a "does it run" check passes.
node_wrapper() { mkdir -p "$(dirname "$1")"; printf '#!/bin/sh\nexec "%s" "$@"\n' "$NODE_REAL" >"$1"; chmod +x "$1"; }

# copy_checkout <dir> — the script and its parts in another checkout, beside a stub bin/cron-jobs that answers
# resolve-bash with CRON_JOBS_BASH as given and, for run, writes its cwd and each argument to $CRON_RUN_MARK.
copy_checkout() {
  mkdir -p "$1/bin" "$1/install/linux" || return 1
  cp "$SCHED" "$1/$SCHED_REL"
  if [ -d "${SCHED%.sh}" ]; then cp -r "${SCHED%.sh}" "$1/install/linux/"; fi
  if [ -d "$SCRIPT_CHECKOUT_ROOT/install/linux/lib" ]; then cp -r "$SCRIPT_CHECKOUT_ROOT/install/linux/lib" "$1/install/linux/"; fi
  cat >"$1/bin/cron-jobs" <<'EOF'
#!/usr/bin/env node
const a = process.argv.slice(2);
if (a[0] === "resolve-bash") console.log(process.env.CRON_JOBS_BASH);
else if (a[0] === "run") require("fs").writeFileSync(process.env.CRON_RUN_MARK, [process.cwd().replace(/\\/g, "/"), ...a].join("\n") + "\n");
else process.exit(9);
EOF
}
# cron_run <branch-dir> — runs the registered cron command (schedule and marker stripped) under sh -c, as cron would.
cron_run() {
  local d="$1" cmd
  cmd="$(line_of "$d" | sed -E 's/^[0-9]+ [0-9]+ \* \* \* //; s/ # agents:cron-jobs$//')"
  [ -n "$cmd" ] || { echo "cron_run: no cron-jobs line" >>"$d/err"; return 1; }
  ( cd "$ROOT" || exit 97; export HOME="$d/home" CRON_RUN_MARK; CRON_RUN_MARK="$(pmform "$d/ran")"; run_with_timeout 30 sh -c "$cmd" ) >>"$d/err" 2>&1
}
