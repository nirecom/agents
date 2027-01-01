#!/usr/bin/env bash
if [ "${BASH_SOURCE[0]}" = "$0" ]; then echo "lib.sh: source only" >&2; exit 1; fi
# Seeds, the runner and the assertions of the timer registration tests (#3383). Uses the entry's ROOT and
# SCRIPT_CHECKOUT_ROOT, and ./fakes.sh for the scheduler commands. Sourced by feature-3383-cron-jobs-schedule*.sh,
# feature-3383-uninstall.sh and feature-3228-cron-jobs-schedule*.sh.

SCHED_REL="install/linux/cron-jobs-schedule.sh"
SCHED="$SCRIPT_CHECKOUT_ROOT/$SCHED_REL"
STUB="$ROOT/stub"
make_fakes "$STUB"
# A node first on PATH that records being called: the paths that must not need node run with SCHED_NO_NODE=1.
NO_NODE="$ROOT/no-node"
mkdir -p "$NO_NODE"
printf '#!/usr/bin/env bash\necho called >>"$FAKE/node-used"\nexit 1\n' >"$NO_NODE/node"
chmod +x "$NO_NODE/node"

# run_bodies <body...> — runs the case bodies side by side (half the CPUs, 6 to 12), each in its own subshell, and
# keeps their results for `replay`. Bodies share no branch directory, so the order does not matter.
run_bodies() {
  local b n=0 max
  max=$(( $(nproc 2>/dev/null || echo 12) / 2 ))
  [ "$max" -ge 6 ] || max=6
  [ "$max" -le 12 ] || max=12
  mkdir -p "$ROOT/res"
  for b in "$@"; do
    ( pass() { printf 'P%s\0' "$1"; }
      fail() { printf 'F%s\0' "$1${2:+ — $2}"; }
      "$b" >"$ROOT/res/$b" 2>"$ROOT/res/$b.err"; : >"$ROOT/res/$b.done" ) &
    n=$((n+1))
    if [ "$n" -ge "$max" ]; then wait -n 2>/dev/null || true; n=$((n-1)); fi
  done
  wait
}
# replay <body> — reports a kept result in the open case; a body that never ended or checked nothing is a failure.
replay() {
  local r n=0
  while IFS= read -r -d '' r; do
    n=$((n+1))
    case "$r" in P*) pass "${r#P}" ;; *) fail "${r#F}" ;; esac
  done < <(cat "$ROOT/res/$1" 2>/dev/null)
  if [ "$n" -eq 0 ] || [ ! -e "$ROOT/res/$1.done" ]; then fail "$1" "the case body did not finish: $(head -c 300 "$ROOT/res/$1.err" 2>/dev/null)"; fi
}

branch() { mkdir -p "$ROOT/$1/home" "$ROOT/$1/state"; : >"$ROOT/$1/log"; : >"$ROOT/$1/events"; : >"$ROOT/$1/out"; : >"$ROOT/$1/err"; printf '%s' "$ROOT/$1"; }

# with_fakes <branch-dir> <Darwin|Linux> <command...> — runs <command> with that branch's HOME, state dir and fakes.
with_fakes() {
  local d="$1" un="$2"
  shift 2
  ( export HOME="$d/home" USERPROFILE="$d/home" AGENTS_STATE_DIR="$d/state" FAKE="$d" FAKE_UNAME="$un"
    export PATH="$STUB:${SCHED_PATH_HEAD:+$SCHED_PATH_HEAD:}$PATH"
    if [ "${SCHED_NO_NODE:-0}" = 1 ]; then PATH="$NO_NODE:$PATH"; fi
    run_with_timeout "${SCHED_TIMEOUT:-60}" "$@" )
}
# sched <branch-dir> <Darwin|Linux> <args...> — the registration script; stdout in <dir>/out, stderr in <dir>/err.
# SCHED_RUN runs a copy of the script instead.
sched() {
  local d="$1" un="$2"
  shift 2
  with_fakes "$d" "$un" bash "${SCHED_RUN:-$SCHED}" "$@" >"$d/out" 2>"$d/err"
}
# reg <branch-dir> <uname> <name> <times> [args...] — register with the pinned node and bash.
reg() { local d="$1" un="$2" n="$3" t="$4"; shift 4; sched "$d" "$un" register --name "$n" --times "$t" --node "$NODE_REAL" --bash "$BASH_PIN" "$@"; }

ck() { if [ "$2" = "$3" ]; then pass "$1"; else fail "$1" "want=[$2] got=[$3]${D:+ err=[$(head -c 300 "$D/err" 2>/dev/null | tr '\n' ' ')]}"; fi; }
nz() { if [ "$2" -ne 0 ]; then pass "$1"; else fail "$1" "want a non-zero exit, got 0"; fi; }
ready() { [ -f "$SCHED" ] && return 0; fail "$1" "not implemented: $SCHED_REL"; return 1; }
exists() { if [ -e "$1" ]; then echo yes; else echo no; fi; }
has() { if grep -qE -- "$2" "$1" 2>/dev/null; then echo 1; else echo 0; fi; }
lines_with() { local n; n="$(grep -cF -- "$1" "$2" 2>/dev/null)"; printf '%s' "${n:-0}"; }
count() { local n; n="$(find "$1" -maxdepth 1 -name "$2" 2>/dev/null | wc -l | tr -d ' ')"; printf '%s' "${n:-0}"; }
no_unexpected() { ck "$1: no unplanned scheduler call" "0" "$(lines_with UNEXPECTED "$2/log")"; }

# timers <branch-dir> <uname> — `list` as "<scheduler>:<name>=<state>@<times>" words, sorted; "rc=<n>" when it fails.
timers() {
  local d="$1" rc
  with_fakes "$d" "$2" bash "${SCHED_RUN:-$SCHED}" list >"$d/list" 2>"$d/list.err"; rc=$?
  [ "$rc" -eq 0 ] || { printf 'rc=%s' "$rc"; return; }
  awk '{ sub(/\r$/,"") } /^TIMER=/ { t=substr($0,7) } /^STATE=/ { s=substr($0,7) } /^TIMES=/ { print t "=" s "@" substr($0,7) }' "$d/list" | LC_ALL=C sort | tr '\n' ' ' | sed 's/ $//'
}
# command_of <branch-dir> <scheduler:name> — that timer's COMMAND from the last `timers` run, quotes dropped.
command_of() { awk -v w="TIMER=$2" '$0==w{f=1;next} /^TIMER=/{f=0} f&&/^COMMAND=/{print substr($0,9);exit}' "$1/list" | tr -d "'\"\r"; }

# forms <path> — <path> lower-cased in each of git-bash's path forms, one per line.
forms() {
  local p="$1"
  printf '%s\n' "${p,,}"
  if command -v cygpath >/dev/null 2>&1; then local m u; m="$(cygpath -m "$p")"; u="$(cygpath -u "$p")"; printf '%s\n%s\n' "${m,,}" "${u,,}"; fi
}
# holds <text> <path> [after] — 1 when <text> contains <path> (then <after>) in any path form.
holds() { local t="${1,,}" f; while IFS= read -r f; do [[ -n $f && $t == *"$f${3:-}"* ]] && { echo 1; return; }; done < <(forms "$2"); echo 0; }
# same <value> <path> — 1 when <value> equals <path> in some path form.
same() { local v="${1,,}" f; while IFS= read -r f; do [[ $v == "$f" ]] && { echo 1; return; }; done < <(forms "$2"); echo 0; }
# job_ok <text> <name> [root] — 1 when <text> runs <node> <root>/bin/cron-jobs run --timer <name> --bash <bash>.
job_ok() {
  local root="${3:-$SCRIPT_CHECKOUT_ROOT}"
  if [ "$(holds "$1" "$NODE_REAL" " ")" = 1 ] && [ "$(holds "$1" "$root/bin/cron-jobs" " run --timer $2 --bash ")" = 1 ] && [ "$(holds "$1" "$BASH_PIN")" = 1 ]; then echo 1; else echo 0; fi
}

# --- seeds: what the OS already holds before a run. <times> is "H:MM;H:MM". ---
seed_command() { case "$1" in audit-test-debt) printf '/xroot/bin/audit-test-debt' ;; nightly-jobs) printf '/xroot/bin/nightly-jobs --bash /bin/bash' ;; *) printf '/xnode/node /xroot/bin/cron-jobs run --timer %s --bash /bin/bash' "$1" ;; esac; }

# seed_launchd <branch-dir> <name> <times> <plist|loaded|loaded-no-plist> [disabled|enabled] — the mark is separate.
seed_launchd() {
  local d="$1" l="agents.$2" t="$3" how="$4" p a h m open='  <array>\n' close='  </array>\n'
  # The two old jobs were written with one bare dict instead of an array.
  case "$2" in nightly-jobs|audit-test-debt) open="" close="" ;; esac
  p="$d/home/Library/LaunchAgents/$l.plist"
  mkdir -p "${p%/*}" "$d/ld/loaded" "$d/ld/marks"
  { printf '<?xml version="1.0" encoding="UTF-8"?>\n<plist version="1.0">\n<dict>\n  <key>Label</key>\n  <string>%s</string>\n  <key>ProgramArguments</key>\n  <array>\n' "$l"
    for a in $(seed_command "$2"); do printf '    <string>%s</string>\n' "$a"; done
    printf '  </array>\n  <key>StartCalendarInterval</key>\n%b' "$open"
    for a in ${t//;/ }; do h="${a%%:*}"; m="${a##*:}"; printf '    <dict>\n      <key>Hour</key>\n      <integer>%s</integer>\n      <key>Minute</key>\n      <integer>%s</integer>\n    </dict>\n' "$((10#$h))" "$((10#$m))"; done
    printf '%b</dict>\n</plist>\n' "$close"; } >"$p"
  case "$how" in loaded) cp "$p" "$d/ld/loaded/$l" ;; loaded-no-plist) mv "$p" "$d/ld/loaded/$l" ;; esac
  if [ -n "${5:-}" ]; then printf '%s' "$5" >"$d/ld/marks/$l"; fi
}
# seed_systemd <branch-dir> <name> <times> <loaded|inactive|disabled|masked|file|active-no-file>
seed_systemd() {
  local d="$1" n="$2" t="$3" how="$4" u="$1/home/.config/systemd/user" a
  mkdir -p "$u/timers.target.wants" "$d/sd/loaded" "$d/sd/active"
  printf '[Service]\nType=oneshot\nExecStart=%s\n' "$(seed_command "$n")" >"$u/$n.service"
  { printf '[Timer]\n'; for a in ${t//;/ }; do printf 'OnCalendar=*-*-* %02d:%s:00\n' "$((10#${a%%:*}))" "${a##*:}"; done
    printf 'Persistent=true\n\n[Install]\nWantedBy=timers.target\n'; } >"$u/$n.timer"
  [ "$how" = file ] && return 0
  if [ "$how" = masked ]; then : >"$u/$n.timer"; fi
  cp "$u/$n.service" "$u/$n.timer" "$d/sd/loaded/"
  case "$how" in
    loaded) echo link >"$u/timers.target.wants/$n.timer"; : >"$d/sd/active/$n.timer" ;;
    inactive) echo link >"$u/timers.target.wants/$n.timer" ;;
    disabled) : >"$d/sd/active/$n.timer" ;;
    active-no-file) : >"$d/sd/active/$n.timer"; rm -f "$u/$n.timer" "$u/$n.service" "$d/sd/loaded/$n.timer" "$d/sd/loaded/$n.service" ;;
  esac
}
# seed_cron <branch-dir> <name> <times> [prefix] — one marked line per time; prefix "#" comments it out.
seed_cron() {
  local a
  for a in ${3//;/ }; do
    printf "%s%s %s * * * cd '/xroot' && PATH='/usr/bin' %s >>'/xroot/x.log' 2>&1 # agents:%s\n" "${4:-}" "$((10#${a##*:}))" "$((10#${a%%:*}))" "$(seed_command "$2")" "$2" >>"$1/crontab"
  done
}
KEEP_LINE='0 1 * * * /usr/bin/keep-me # nightly-jobs and cron-jobs are mentioned here'
seed_other_cron() { printf '%s\n' '# my own comment' "$KEEP_LINE" >>"$1/crontab"; }
others_kept() { printf '%s %s' "$(lines_with '# my own comment' "$1/crontab")" "$(lines_with "$KEEP_LINE" "$1/crontab")"; }

# seed_markers <branch-dir> — the new and the old install marker, in both log directories, each with its own bytes.
seed_markers() {
  mkdir -p "$1/state/logs" "$1/home/.agents/logs"
  printf '{"v":1,"scheduler":"launchd","name":"cron-jobs.a","times":["3:00"],"n":1}\n' >"$1/state/logs/cron-jobs-install.json"
  printf '{"v":1,"scheduler":"cron","n":2}\n' >"$1/state/logs/nightly-install.json"
  printf '{"v":1,"scheduler":"launchd","name":"cron-jobs.a","times":["4:00"],"n":3}\n' >"$1/home/.agents/logs/cron-jobs-install.json"
  printf '{"v":1,"scheduler":"cron","n":4}\n' >"$1/home/.agents/logs/nightly-install.json"
}
# markers_of <branch-dir> — the bytes of the four markers, a missing one as "-".
markers_of() {
  local f
  for f in "$1/state/logs/cron-jobs-install.json" "$1/state/logs/nightly-install.json" "$1/home/.agents/logs/cron-jobs-install.json" "$1/home/.agents/logs/nightly-install.json"; do
    if [ -f "$f" ]; then cat "$f"; else echo "-"; fi
  done
}
GONE_MARKERS=$'-\n-\n-\n-'

mark_file() { printf '%s' "$1/home/.agents/cron-jobs/uninstalled.json"; }
MARK_BYTES='{"v":1,"at":"2026-01-01T00:00:00.000Z"}'
seed_mark() { mkdir -p "$1/home/.agents/cron-jobs"; printf '%s\n' "${2:-$MARK_BYTES}" >"$(mark_file "$1")"; }
# seed_ld_word <branch-dir> <name> <disabled|enabled> — launchd's own override entry, with no job behind it.
seed_ld_word() { mkdir -p "$1/ld/marks"; printf '%s' "$3" >"$1/ld/marks/agents.$2"; }
# stops <branch-dir> — the names whose stop was asked for, in order, repeats folded.
stops() { sed -n 's/^stop [a-z]* \([^ ]*\) .*/\1/p' "$1/events" | sed 's/\.timer$//' | awk '$0!=p{printf "%s%s",(p==""?"":" "),$0;p=$0}'; }
# at_stop <branch-dir> <name> — the "markers=<n> def=<n>" the first stop of <name> saw.
at_stop() { sed -n "s/^stop [a-z]* $2\(\.timer\)\{0,1\} \(markers=.*\)/\2/p" "$1/events" | head -1; }
