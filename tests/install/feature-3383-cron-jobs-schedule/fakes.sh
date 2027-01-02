#!/usr/bin/env bash
if [ "${BASH_SOURCE[0]}" = "$0" ]; then echo "fakes.sh: source only" >&2; exit 1; fi
# Fake uname / launchctl / systemctl / crontab for the timer registration tests (#3383). Each keeps the state a real
# scheduler would keep under $FAKE (one directory per run), logs its argv to $FAKE/log, and fails on any call it was
# not written for (exit 64, "UNEXPECTED" in the log), so an unplanned call never passes silently.
# $FAKE/events: one line per change, start|stop <scheduler> <name> markers=<n left> def=<definition files left>.

# make_fakes <dir> — writes the four commands and their shared parts into <dir>.
make_fakes() {
  local s="$1"
  mkdir -p "$s/parts" || return 1
  # FAKE_UNAME=Darwin|Linux
  printf '#!/usr/bin/env bash\nprintf "%%s\\n" "$FAKE_UNAME"\n' >"$s/uname"

  # FAKE_MARK_AT=register writes the uninstalled mark while the OS registration runs. FAKE_GATE=<file>: the
  # registration writes <file>.reached and waits (20 s at most) until <file> exists.
  cat >"$s/parts/common.inc" <<'EOF'
unexpected() { echo "UNEXPECTED $*" >>"$FAKE/log"; echo "fake: unexpected call: $*" >&2; exit 64; }
event() {
  local n=0 f
  for f in "$AGENTS_STATE_DIR/logs" "$HOME/.agents/logs"; do
    [ -f "$f/cron-jobs-install.json" ] && n=$((n+1)); [ -f "$f/nightly-install.json" ] && n=$((n+1)); done
  echo "$1 $2 $3 markers=$n def=$4" >>"$FAKE/events"
}
registering() {
  if [ "${FAKE_MARK_AT:-}" = register ]; then
    mkdir -p "$HOME/.agents/cron-jobs"; printf '{"v":1,"at":"2026-01-01T00:00:00.000Z"}\n' >"$HOME/.agents/cron-jobs/uninstalled.json"
  fi
  if [ -n "${FAKE_GATE:-}" ]; then
    : >"$FAKE_GATE.reached"; local i=0
    while [ ! -e "$FAKE_GATE" ] && [ "$i" -lt 200 ]; do sleep 0.1; i=$((i+1)); done
  fi
}
EOF

  # Prints LABEL / T <hour> <minute> / ARG / WD lines of a plist.
  cat >"$s/parts/plist.awk" <<'EOF'
function un(t) { gsub(/&lt;/,"<",t); gsub(/&gt;/,">",t); gsub(/&quot;/,"\"",t); gsub(/&apos;/,"'",t); gsub(/&amp;/,"\\&",t); return t }
BEGIN { RS="<" }
{ i=index($0,">"); if (!i) next; tag=substr($0,1,i-1); txt=substr($0,i+1); sub(/[ \t\r\n]+$/,"",txt)
  if (tag=="key") { key=txt; if (txt=="StartCalendarInterval") sci=1; else if (txt!="Hour" && txt!="Minute") sci=0 }
  else if (tag=="integer" && sci && key=="Hour") h=txt
  else if (tag=="integer" && sci && key=="Minute") m=txt
  else if (tag=="/dict" && sci && (h!="" || m!="")) { print "T " h " " m; h=""; m="" }
  else if (tag=="string" && key=="Label") print "LABEL " un(txt)
  else if (tag=="string" && key=="ProgramArguments") print "ARG " un(txt)
  else if (tag=="string" && key=="WorkingDirectory") print "WD " un(txt) }
EOF

  # FAKE_STOP=fail|fail-done|lie (exit 5 unchanged / exit 5 but done / exit 0 unchanged), FAKE_START=fail|lie,
  # FAKE_PRINT_DISABLED=fail, FAKE_PRINT=garbled, FAKE_DISABLED_WORD=true (older print-disabled form),
  # FAKE_BOOTOUT=unsupported.
  cat >"$s/launchctl" <<'EOF'
#!/usr/bin/env bash
P="${0%/*}/parts"; . "$P/common.inc"
echo "launchctl $*" >>"$FAKE/log"
L="$FAKE/ld"; mkdir -p "$L/loaded" "$L/marks"
name_of() { local n="${1##*/}"; printf '%s' "$n"; }
def_of() { [ -f "$HOME/Library/LaunchAgents/$1.plist" ] && echo 1 || echo 0; }
stop() {
  local n="$1" rc=0
  event stop launchd "${n#agents.}" "$(def_of "$n")"
  [ -f "$L/loaded/$n" ] || { echo "Could not find service \"$n\"" >&2; exit 3; }
  case "${FAKE_STOP:-}" in fail) exit 5 ;; lie) exit 0 ;; fail-done) rc=5 ;; esac
  rm -f "$L/loaded/$n"; exit "$rc"
}
case "${1:-}" in
  list)
    [ $# -eq 1 ] || { [ -f "$L/loaded/$2" ] && exit 0; exit 113; }
    printf 'PID\tStatus\tLabel\n312\t0\tcom.example.other\n'
    for f in "$L/loaded"/*; do [ -f "$f" ] && printf -- '-\t0\t%s\n' "${f##*/}"; done; exit 0 ;;
  print-disabled)
    [ "${FAKE_PRINT_DISABLED:-}" = fail ] && { echo "Could not print disabled services" >&2; exit 125; }
    case "${2:-}" in gui/*|user/*) ;; *) unexpected "launchctl $*" ;; esac
    printf '\n\tdisabled services = {\n\t\t"com.example.other" => %s\n' "$([ "${FAKE_DISABLED_WORD:-}" = true ] && echo true || echo disabled)"
    for f in "$L/marks"/*; do
      [ -f "$f" ] || continue
      w="$(<"$f")"
      if [ "${FAKE_DISABLED_WORD:-}" = true ]; then if [ "$w" = disabled ]; then w=true; else w=false; fi; fi
      printf '\t\t"%s" => %s\n' "${f##*/}" "$w"
    done
    printf '\t}\n\tlogin item associations = {\n\t}\n'; exit 0 ;;
  print)
    n="$(name_of "${2:-}")"; f="$L/loaded/$n"
    [ -f "$f" ] || { echo "Could not find service \"$n\" in domain for user gui" >&2; exit 113; }
    [ "${FAKE_PRINT:-}" = garbled ] && { echo "service $n: (new format)"; exit 0; }
    printf '%s = {\n\tactive count = 0\n\tpath = %s/Library/LaunchAgents/%s.plist\n\ttype = LaunchAgent\n\tstate = not running\n\n' "$2" "$HOME" "$n"
    awk -f "$P/plist.awk" "$f" >"$FAKE/print.tmp"
    sed -n 's/^ARG \(.*\)/\1/p' "$FAKE/print.tmp" | sed -n '1s/^/\tprogram = /p'
    printf '\targuments = {\n'; sed -n 's/^ARG /\t\t/p' "$FAKE/print.tmp"; printf '\t}\n\n'
    sed -n 's/^WD /\tworking directory = /p' "$FAKE/print.tmp"
    printf '\n\tinherited environment = {\n\t\tSSH_AUTH_SOCK => /private/tmp/x\n\t}\n\n\tdomain = gui/501 [100005]\n\truns = 0\n\n\tevent triggers = {\n'
    i=0
    while read -r k h m; do
      [ "$k" = T ] || continue
      i=$((i+1))
      printf '\t\t%s.2684354%02d => {\n\t\t\tkeepalive = 0\n\t\t\tservice = %s\n\t\t\tstream = com.apple.launchd.calendarinterval\n\t\t\tmonitor = com.apple.UserEventAgent-Aqua\n\t\t\tdescriptor = {\n\t\t\t\t"Minute" => %s\n\t\t\t\t"Hour" => %s\n\t\t\t}\n\t\t}\n' "$n" "$i" "$n" "$m" "$h"
    done <"$FAKE/print.tmp"
    printf '\t}\n}\n'; exit 0 ;;
  enable|disable) [ $# -eq 2 ] || unexpected "launchctl $*"; printf '%sd' "$1" >"$L/marks/$(name_of "$2")"; exit 0 ;;
  load|bootstrap)
    f="${!#}"; [ -f "$f" ] || { echo "Load failed: 2: No such file" >&2; exit 0; }
    n="$(awk -f "$P/plist.awk" "$f" | sed -n 's/^LABEL //p')"
    registering
    case "${FAKE_START:-}" in fail) echo "Load failed: 5: Input/output error" >&2; exit 5 ;; lie) exit 0 ;; esac
    # As the real one: a disabled or already loaded label is not (re)loaded, and `load` still exits 0.
    if [ "$(cat "$L/marks/$n" 2>/dev/null)" = disabled ]; then echo "$f: service is disabled" >&2; exit 0; fi
    if [ -f "$L/loaded/$n" ]; then echo "Load failed: 5: Input/output error" >&2; exit 0; fi
    cp "$f" "$L/loaded/$n"; event start launchd "${n#agents.}" 1; exit 0 ;;
  bootout)
    [ "${FAKE_BOOTOUT:-}" = unsupported ] && { echo "Unrecognized subcommand: bootout" >&2; exit 64; }
    case "${2:-}" in gui/*/agents.*|user/*/agents.*) stop "$(name_of "$2")" ;; esac
    unexpected "launchctl $*" ;;
  remove) stop "${2:-}" ;;
  *) unexpected "launchctl $*" ;;
esac
EOF

  # FAKE_SYSTEMD=1: no user bus, every call fails. FAKE_STOP and FAKE_START as above.
  cat >"$s/systemctl" <<'EOF'
#!/usr/bin/env bash
P="${0%/*}/parts"; . "$P/common.inc"
echo "systemctl $*" >>"$FAKE/log"
S="$FAKE/sd"; U="$HOME/.config/systemd/user"; mkdir -p "$S/loaded" "$S/active"
# As systemd documents it, an empty unit file means the unit is masked.
masked() { [ -f "$S/loaded/$1" ] && [ ! -s "$S/loaded/$1" ]; }
USER_MODE="" NOW="" VALUE="" PROPS="" VERB="" UNITS=()
while [ $# -gt 0 ]; do
  case "$1" in
    --user) USER_MODE=1 ;; --now) NOW=1 ;; --value) VALUE=1 ;;
    --no-pager|--quiet|-q|--no-ask-password|--no-block|--all|-a) ;;
    -p|--property) PROPS="$PROPS,$2"; shift ;;
    -p*) PROPS="$PROPS,${1#-p}" ;; --property=*) PROPS="$PROPS,${1#--property=}" ;;
    -*) unexpected "systemctl $1" ;;
    *) if [ -z "$VERB" ]; then VERB="$1"; else UNITS+=("$1"); fi ;;
  esac; shift
done
[ -n "$USER_MODE" ] || unexpected "systemctl without --user: $VERB"
if [ "${FAKE_SYSTEMD:-0}" != 0 ]; then echo "Failed to connect to bus: No medium found" >&2; exit 1; fi
prop() { case ",$PROPS," in ,,|*",$1,"*) if [ -n "$VALUE" ]; then printf '%s\n' "$2"; else printf '%s=%s\n' "$1" "$2"; fi ;; esac; }
# file_state / active <unit> — the answer goes to ST: a subshell per property makes each call slow on Windows.
file_state() {
  if [ ! -f "$U/$1" ]; then ST=""
  elif [ ! -s "$U/$1" ]; then ST=masked
  elif [ -e "$U/timers.target.wants/$1" ]; then ST=enabled
  else case "$1" in *.service) ST=static ;; *) ST=disabled ;; esac; fi
}
active() { if [ -f "$S/active/$1" ]; then ST=active SUB=waiting; else ST=inactive SUB=dead; fi; }
show() {
  local u="$1" load=not-found line argv
  if masked "$u"; then load=masked; elif [ -f "$S/loaded/$u" ]; then load=loaded; fi
  active "$u"
  prop Id "$u"; prop LoadState "$load"; prop ActiveState "$ST"; prop SubState "$SUB"
  if [ "$load" = not-found ]; then prop UnitFileState ""; prop FragmentPath ""; return; fi
  file_state "$u"; prop UnitFileState "$ST"
  if [ -f "$U/$u" ]; then prop FragmentPath "$U/$u"; else prop FragmentPath ""; fi
  [ "$load" = loaded ] || return
  while IFS= read -r line; do
    case "$line" in
      OnCalendar=*) prop TimersCalendar "{ OnCalendar=${line#OnCalendar=} ; next_elapse=Thu 2026-01-01 03:00:00 UTC }" ;;
      ExecStart=*) argv="${line#ExecStart=}"; argv="${argv//\"/}"
        prop ExecStart "{ path=${argv%% *} ; argv[]=$argv ; ignore_errors=no ; start_time=[n/a] ; stop_time=[n/a] ; pid=0 ; code=(null) ; status=0/0 }" ;;
    esac
  done <"$S/loaded/$u"
}
rc=0
case "$VERB" in
  show-environment) echo "HOME=$HOME" ;;
  daemon-reload)
    rm -f "$S/loaded"/*
    for f in "$U"/*.timer "$U"/*.service; do [ -f "$f" ] && cp "$f" "$S/loaded/"; done ;;
  show) first=1; for u in "${UNITS[@]}"; do [ -n "$first" ] || echo; first=""; show "$u"; done ;;
  is-enabled) file_state "${UNITS[0]}"; echo "$ST"; [ "$ST" = enabled ] || rc=1 ;;
  is-active) active "${UNITS[0]}"; echo "$ST"; [ "$ST" = active ] || rc=3 ;;
  enable|start|restart)
    registering
    case "${FAKE_START:-}" in fail) echo "Failed to $VERB unit" >&2; exit 5 ;; lie) exit 0 ;; esac
    for u in "${UNITS[@]}"; do
      if masked "$u"; then echo "Failed to $VERB unit: Unit $u is masked." >&2; rc=1; continue; fi
      if [ ! -f "$S/loaded/$u" ]; then echo "Failed to $VERB unit: Unit $u not found." >&2; rc=5; continue; fi
      if [ "$VERB" = enable ]; then mkdir -p "$U/timers.target.wants"; echo link >"$U/timers.target.wants/$u"; fi
      if [ "$VERB" != enable ] || [ -n "$NOW" ]; then : >"$S/active/$u"; event start systemd "${u%.timer}" 1; fi
    done ;;
  stop|disable)
    for u in "${UNITS[@]}"; do
      event stop systemd "$u" "$([ -f "$U/$u" ] && echo 1 || echo 0)"
      case "${FAKE_STOP:-}" in fail) rc=5; continue ;; lie) continue ;; fail-done) rc=5 ;; esac
      if [ "$VERB" = stop ] || [ -n "$NOW" ]; then
        [ -f "$S/active/$u" ] || [ -f "$S/loaded/$u" ] || rc=5
        rm -f "$S/active/$u"
      fi
      if [ "$VERB" = disable ]; then
        [ -f "$U/$u" ] || { echo "Failed to disable unit: Unit file $u does not exist." >&2; rc=1; }
        rm -f "$U/timers.target.wants/$u"
      fi
    done ;;
  unmask) for u in "${UNITS[@]}"; do if [ -f "$U/$u" ] && [ ! -s "$U/$u" ]; then rm -f "$U/$u" "$S/loaded/$u"; fi; done ;;
  reset-failed) ;;
  *) unexpected "systemctl $VERB ${UNITS[*]}" ;;
esac
exit "$rc"
EOF

  # FAKE_CRON_READ=fail; FAKE_CRON_WRITE=fail|lie|fail-once.
  cat >"$s/crontab" <<'EOF'
#!/usr/bin/env bash
P="${0%/*}/parts"; . "$P/common.inc"
echo "crontab $*" >>"$FAKE/log"
T="$FAKE/crontab"
case "${1:-}" in
  -l)
    [ "${FAKE_CRON_READ:-}" = fail ] && { echo "crontab: cannot open spool: Permission denied" >&2; exit 1; }
    [ -f "$T" ] && { cat "$T"; exit 0; }
    echo "no crontab for user" >&2; exit 1 ;;
  -r) new="" ;;
  ""|-) new="$(cat)" ;;
  -*) unexpected "crontab $*" ;;
  *) [ -f "$1" ] || unexpected "crontab $*"; new="$(cat "$1")" ;;
esac
case "$new" in *"# agents:cron-jobs"*) registering ;; esac
event write crontab all 0
case "${FAKE_CRON_WRITE:-}" in
  fail) echo "crontab: cannot write" >&2; exit 5 ;;
  lie) exit 0 ;;
  fail-once) [ -e "$FAKE/cron-failed" ] || { : >"$FAKE/cron-failed"; echo "crontab: cannot write" >&2; exit 5; } ;;
esac
if [ "${1:-}" = -r ]; then rm -f "$T"; else printf '%s\n' "$new" >"$T"; fi
exit 0
EOF
  chmod +x "$s/uname" "$s/launchctl" "$s/systemctl" "$s/crontab"
}
