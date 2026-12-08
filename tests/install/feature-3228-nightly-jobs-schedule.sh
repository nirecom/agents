#!/usr/bin/env bash
# tests/install/feature-3228-nightly-jobs-schedule.sh
# Tests: install/linux/nightly-jobs-schedule.sh
# Tags: TL2, scope:issue-specific, installer, scheduler, test-debt, nightly-jobs, migration, qcd-kpi, node-resolution, fnm, install-marker
# TL3 gap (what this test does NOT catch):
# - a real fnm / nvm install surviving a reboot: the fnm layout here is wrapper scripts in temp dirs
# - the real launchd / systemd --user / cron daemons loading and firing the job (all three are PATH stubs)
# - a host where `systemctl --user` works but no user session bus is running at fire time
# Closest-to-action mitigation: run the installer on each OS once and list the job (launchctl list / systemctl --user list-timers / crontab -l).
set -uo pipefail
SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"

# Assumed interface (#3228 detail plan S6): bash install/linux/nightly-jobs-schedule.sh [--uninstall] picks the
# scheduler from `uname -s` (Darwin -> LaunchAgent plist; Linux with `systemctl --user show-environment` rc 0 ->
# .service + .timer; else one crontab line) and registers one job `agents-nightly-jobs` running bin/nightly-jobs.
# Before registering it removes the #2488 job (agents.audit-test-debt.plist, audit-test-debt.service/.timer,
# the `# agents:audit-test-debt` cron line); if that removal fails it registers nothing and exits non-zero
# naming audit-test-debt. --uninstall removes the new and the old job and exits 0 when neither exists.
# Both modes clear the two jobs from every available scheduler (launchd on Darwin, usable systemd, crontab) first.

ROOT="$(make_tmp)"
readonly ROOT
trap 'rm -rf "$ROOT"' EXIT
harness_isolate "$ROOT/iso"
unset CLAUDE_CODE_SESSION_ID XDG_CONFIG_HOME
export NO_LOG=true
SCHED_REL="install/linux/nightly-jobs-schedule.sh"
SCHED="$SCRIPT_CHECKOUT_ROOT/$SCHED_REL"
OLD="audit-test-debt"
NEW="nightly-jobs"

# The stubs shadow uname / launchctl / systemctl / crontab; each logs its argv to $STUB_LOG.
# STUB_FAIL_OLD=1 makes launchctl / systemctl fail on any argv naming audit-test-debt, and crontab fail
# on every write (stdin or file), so removing the old job cannot succeed.
STUB="$ROOT/stub"
mkdir -p "$STUB"
cat >"$STUB/uname" <<'EOF'
#!/usr/bin/env bash
printf "%s\n" "$STUB_UNAME"
EOF
cat >"$STUB/launchctl" <<'EOF'
#!/usr/bin/env bash
echo "launchctl $*" >>"$STUB_LOG"
if [ "${STUB_FAIL_OLD:-0}" = 1 ]; then case "$*" in *audit-test-debt*) echo "launchctl: stub failure" >&2; exit 5 ;; esac; fi
exit 0
EOF
cat >"$STUB/systemctl" <<'EOF'
#!/usr/bin/env bash
echo "systemctl $*" >>"$STUB_LOG"
case " $* " in *" show-environment "*) exit "$STUB_SYSTEMD" ;; esac
if [ "${STUB_FAIL_OLD:-0}" = 1 ]; then case "$*" in *audit-test-debt*) echo "systemctl: stub failure" >&2; exit 5 ;; esac; fi
exit 0
EOF
cat >"$STUB/crontab" <<'EOF'
#!/usr/bin/env bash
echo "crontab $*" >>"$STUB_LOG"
case "${1:-}" in
  -l) if [ -f "$STUB_CRON" ]; then cat "$STUB_CRON"; exit 0; fi; echo "no crontab for user" >&2; exit 1 ;;
esac
if [ "${STUB_FAIL_OLD:-0}" = 1 ]; then cat >/dev/null; echo "crontab: stub failure" >&2; exit 5; fi
case "${1:-}" in
  -r) rm -f "$STUB_CRON"; exit 0 ;;
  ""|-) cat >"$STUB_CRON"; exit 0 ;;
  *) if [ -f "$1" ]; then cp "$1" "$STUB_CRON"; exit 0; fi; exit 1 ;;
esac
EOF
chmod +x "$STUB"/*

# #3228 reopen D6: the installer resolves node (NIGHTLY_JOBS_NODE first) and writes its install marker under
# AGENTS_STATE_DIR; both are pinned here and per branch in sched, so no run reads the developer's real state dir.
pmform() { if command -v cygpath >/dev/null 2>&1; then cygpath -m "$1"; else printf '%s' "$1"; fi; }
NODE_REAL="$(command -v node)"
export NIGHTLY_JOBS_NODE="$NODE_REAL"
export AGENTS_STATE_DIR
AGENTS_STATE_DIR="$(pmform "$ROOT/agents-state")"

# sched <branch-dir> <uname> <systemd-rc> [args...] — runs the installer with HOME and the stubs of that branch.
# STUB_FAIL_OLD comes from the caller's environment (default 0); SCHED_RUN runs a copy of the script instead.
# Node knobs from the caller: SCHED_NODE (default NODE_REAL; SCHED_NODE_UNSET=1 unsets NIGHTLY_JOBS_NODE),
# SCHED_FNM_DIR / SCHED_FNM_MULTI (FNM_DIR / FNM_MULTISHELL_PATH, else unset), SCHED_PATH_HEAD (put first on PATH),
# SCHED_STATE (AGENTS_STATE_DIR, default <branch-dir>/state).
sched() {
  local d="$1" un="$2" sd="$3"
  shift 3
  ( export HOME="$d/home" PATH="$STUB:${SCHED_PATH_HEAD:+$SCHED_PATH_HEAD:}$PATH" STUB_UNAME="$un" STUB_SYSTEMD="$sd" STUB_LOG="$d/log" STUB_CRON="$d/crontab" STUB_FAIL_OLD="${STUB_FAIL_OLD:-0}"
    export AGENTS_STATE_DIR="${SCHED_STATE:-$(pmform "$d/state")}" NIGHTLY_JOBS_NODE="${SCHED_NODE:-$NODE_REAL}"
    unset FNM_DIR FNM_MULTISHELL_PATH
    if [ "${SCHED_NODE_UNSET:-0}" = 1 ]; then unset NIGHTLY_JOBS_NODE; fi
    if [ -n "${SCHED_FNM_DIR:-}" ]; then export FNM_DIR="$SCHED_FNM_DIR"; fi
    if [ -n "${SCHED_FNM_MULTI:-}" ]; then export FNM_MULTISHELL_PATH="$SCHED_FNM_MULTI"; fi
    run_with_timeout 120 bash "${SCHED_RUN:-$SCHED}" "$@" ) >>"$d/out" 2>&1
}
branch() { mkdir -p "$ROOT/$1/home"; : >"$ROOT/$1/log"; : >"$ROOT/$1/out"; printf '%s' "$ROOT/$1"; }
count() { local n; n="$(find "$1" -maxdepth 1 -name "$2" 2>/dev/null | wc -l | tr -d ' ')"; printf '%s' "${n:-0}"; }
ck() { if [ "$2" = "$3" ]; then pass "$1"; else fail "$1" "want=[$2] got=[$3]"; fi; }
nz() { if [ "$2" -ne 0 ]; then pass "$1"; else fail "$1" "want a non-zero exit, got 0"; fi; }
ready() { [ -f "$SCHED" ] && return 0; fail "$1" "not implemented: $SCHED_REL"; return 1; }
has() { if grep -qE "$2" "$1" 2>/dev/null; then echo 1; else echo 0; fi; }
has_text() { if [[ $1 == *"$2"* ]]; then echo 1; else echo 0; fi; }
lines_with() { local n; n="$(grep -c "$1" "$2" 2>/dev/null)"; printf '%s' "${n:-0}"; }
CLI_ABS="$SCRIPT_CHECKOUT_ROOT/bin/nightly-jobs"
CLI_ABS_M="$(command -v cygpath >/dev/null 2>&1 && cygpath -m "$CLI_ABS" || printf '%s' "$CLI_ABS")"
# names_cli <text> — 1 when <text> holds this checkout's absolute bin/nightly-jobs (either path form), else 0.
names_cli() { if printf '%s' "$1" | grep -qF -e "$CLI_ABS" -e "$CLI_ABS_M"; then echo 1; else echo 0; fi; }

# The old #2488 artifacts, written exactly as install/linux/audit-test-debt-schedule.sh wrote them.
seed_old_launchd() { mkdir -p "$1/home/Library/LaunchAgents"; printf '<plist><dict><key>Label</key><string>agents.audit-test-debt</string></dict></plist>\n' >"$1/home/Library/LaunchAgents/agents.audit-test-debt.plist"; }
seed_old_systemd() { local u="$1/home/.config/systemd/user"; mkdir -p "$u"; printf '[Service]\nExecStart="/xroot/bin/audit-test-debt"\n' >"$u/audit-test-debt.service"; printf '[Timer]\nOnCalendar=*-*-* 03:00:00\n' >"$u/audit-test-debt.timer"; }
seed_old_cron() { printf "0 3 * * * cd '/xroot' && '/xroot/bin/audit-test-debt' >>'/xroot/audit-test-debt.log' 2>&1 # agents:audit-test-debt\n" >>"$1/crontab"; }

case_begin "launchd-on-darwin" "install/linux/nightly-jobs-schedule.sh"
if ready "launchd"; then
  D="$(branch launchd)"
  LA="$D/home/Library/LaunchAgents"
  sched "$D" Darwin 1; ck "first register exits 0" "0" "$?"
  sched "$D" Darwin 1; ck "second register exits 0" "0" "$?"
  ck "exactly one nightly-jobs plist" "1" "$(count "$LA" "*$NEW*.plist")"
  ck "launchctl was asked to load the job" "1" "$(has "$D/log" '^launchctl (load|bootstrap)')"
  PA="$(sed -n '/<key>ProgramArguments<\/key>/,/<\/array>/p' "$LA"/*$NEW*.plist 2>/dev/null)"
  ck "ProgramArguments names this checkout's absolute bin/nightly-jobs" "1" "$(names_cli "$PA")"
  SCI="$(sed -n '/<key>StartCalendarInterval<\/key>/,/<\/dict>/p' "$LA"/*$NEW*.plist 2>/dev/null | tr -d ' \t\r\n')"
  ck "StartCalendarInterval is Hour 3, Minute 0" "1 1" "$(has_text "$SCI" '<key>Hour</key><integer>3</integer>') $(has_text "$SCI" '<key>Minute</key><integer>0</integer>')"
  ck "no cron entry on Darwin" "no" "$([ -f "$D/crontab" ] && echo yes || echo no)"
  ck "no systemd unit on Darwin" "0" "$(count "$D/home/.config/systemd/user" "*$NEW*")"
  sched "$D" Darwin 1 --uninstall; ck "uninstall exits 0" "0" "$?"
  ck "uninstall removes the plist" "0" "$(count "$LA" "*$NEW*.plist")"
  ck "launchctl was asked to unload the job" "1" "$(has "$D/log" '^launchctl (unload|bootout)')"
  sched "$D" Darwin 1 --uninstall; ck "uninstall when absent exits 0" "0" "$?"
fi
case_end

case_begin "systemd-user-timer-on-linux" "install/linux/nightly-jobs-schedule.sh"
if ready "systemd"; then
  D="$(branch systemd)"
  U="$D/home/.config/systemd/user"
  sched "$D" Linux 0; ck "first register exits 0" "0" "$?"
  sched "$D" Linux 0; ck "second register exits 0" "0" "$?"
  ck "exactly one nightly-jobs timer" "1" "$(count "$U" "*$NEW*.timer")"
  ck "exactly one nightly-jobs service" "1" "$(count "$U" "*$NEW*.service")"
  ck "the timer has an OnCalendar schedule at 03:00" "1" "$(cat "$U"/*$NEW*.timer 2>/dev/null | grep -c '^OnCalendar=.*03:00' | awk '{print ($1 > 0)}')"
  ck "systemctl --user enabled the timer" "1" "$(has "$D/log" '^systemctl --user .*enable')"
  ck "ExecStart names this checkout's absolute bin/nightly-jobs" "1" "$(names_cli "$(grep -h '^ExecStart=' "$U"/*$NEW*.service 2>/dev/null)")"
  ck "no cron entry when systemd is usable" "no" "$([ -f "$D/crontab" ] && echo yes || echo no)"
  ck "no LaunchAgent on Linux" "0" "$(count "$D/home/Library/LaunchAgents" "*$NEW*")"
  sched "$D" Linux 0 --uninstall; ck "uninstall exits 0" "0" "$?"
  ck "uninstall removes the timer and the service" "0" "$(count "$U" "*$NEW*")"
  ck "systemctl --user disabled the timer" "1" "$(has "$D/log" '^systemctl --user .*disable')"
  sched "$D" Linux 0 --uninstall; ck "uninstall when absent exits 0" "0" "$?"
fi
case_end

case_begin "crontab-fallback" "install/linux/nightly-jobs-schedule.sh"
if ready "cron"; then
  D="$(branch cron)"
  printf '0 1 * * * /usr/bin/keep-me\n' >"$D/crontab"
  sched "$D" Linux 1; ck "first register exits 0" "0" "$?"
  sched "$D" Linux 1; ck "second register exits 0" "0" "$?"
  ck "exactly one nightly-jobs line" "1" "$(lines_with "$NEW" "$D/crontab")"
  ck "the unrelated line is kept" "1" "$(lines_with 'keep-me' "$D/crontab")"
  ck "the cron line names this checkout's absolute bin/nightly-jobs" "1" "$(names_cli "$(grep "$NEW" "$D/crontab" 2>/dev/null)")"
  ck "the cron line fires at 03:00 daily (0 3 * * *)" "1" "$(grep "$NEW" "$D/crontab" 2>/dev/null | grep -c '^0 3 \* \* \* ')"
  ck "no systemd unit without a usable systemd" "0" "$(count "$D/home/.config/systemd/user" "*$NEW*")"
  sched "$D" Linux 1 --uninstall; ck "uninstall exits 0" "0" "$?"
  ck "uninstall removes the nightly-jobs line" "0" "$(lines_with "$NEW" "$D/crontab")"
  ck "uninstall keeps the unrelated line" "1" "$(lines_with 'keep-me' "$D/crontab")"
  sched "$D" Linux 1 --uninstall; ck "uninstall when absent exits 0" "0" "$?"
  E="$(branch cron-empty)"
  sched "$E" Linux 1 --uninstall; ck "uninstall with no crontab at all exits 0" "0" "$?"
fi
case_end

case_begin "launchd-migrates-old-job" "install/linux/nightly-jobs-schedule.sh"
if ready "launchd-migrate"; then
  D="$(branch launchd-migrate)"
  LA="$D/home/Library/LaunchAgents"
  seed_old_launchd "$D"
  ck "fixture: the old plist is present" "1" "$(count "$LA" "*$OLD*.plist")"
  sched "$D" Darwin 1; ck "register over an old job exits 0" "0" "$?"
  ck "the old audit-test-debt plist is removed" "0" "$(count "$LA" "*$OLD*.plist")"
  ck "launchctl was asked to unload the old job" "1" "$(has "$D/log" "^launchctl (unload|bootout).*$OLD")"
  ck "exactly one nightly-jobs plist" "1" "$(count "$LA" "*$NEW*.plist")"
  sched "$D" Darwin 1; ck "re-run exits 0" "0" "$?"
  ck "re-run leaves one plist in all (no duplicate, no old)" "1" "$(count "$LA" '*.plist')"
  seed_old_launchd "$D"
  sched "$D" Darwin 1 --uninstall; ck "uninstall with the new and the old job exits 0" "0" "$?"
  ck "uninstall removes the new and the old plist" "0" "$(count "$LA" '*.plist')"
  F="$(branch launchd-only-old)"
  seed_old_launchd "$F"
  sched "$F" Darwin 1 --uninstall; ck "uninstall with only the old job exits 0" "0" "$?"
  ck "uninstall removes the old plist alone" "0" "$(count "$F/home/Library/LaunchAgents" '*.plist')"
fi
case_end

case_begin "launchd-old-removal-failure-registers-nothing" "install/linux/nightly-jobs-schedule.sh"
if ready "launchd-fail"; then
  D="$(branch launchd-fail)"
  LA="$D/home/Library/LaunchAgents"
  seed_old_launchd "$D"
  STUB_FAIL_OLD=1 sched "$D" Darwin 1; nz "failed old removal exits non-zero" "$?"
  ck "no nightly-jobs plist is written" "0" "$(count "$LA" "*$NEW*.plist")"
  ck "launchctl never loaded a nightly-jobs job" "0" "$(has "$D/log" "^launchctl (load|bootstrap).*$NEW")"
  ck "the old plist is left as it was" "1" "$(count "$LA" "*$OLD*.plist")"
  ck "the output names the old job" "1" "$(has "$D/out" "$OLD")"
  sched "$D" Darwin 1; ck "re-run after the fault exits 0 and finishes the move" "0" "$?"
  ck "after the re-run: new plist only" "1 0" "$(count "$LA" "*$NEW*.plist") $(count "$LA" "*$OLD*.plist")"
fi
case_end

case_begin "systemd-migrates-old-job" "install/linux/nightly-jobs-schedule.sh"
if ready "systemd-migrate"; then
  D="$(branch systemd-migrate)"
  U="$D/home/.config/systemd/user"
  seed_old_systemd "$D"
  sched "$D" Linux 0; ck "register over an old job exits 0" "0" "$?"
  ck "the old audit-test-debt unit files are removed" "0" "$(count "$U" "$OLD.*")"
  ck "systemctl --user disabled the old timer" "1" "$(has "$D/log" "^systemctl --user .*disable.*$OLD")"
  ck "exactly one nightly-jobs timer and service" "1 1" "$(count "$U" "*$NEW*.timer") $(count "$U" "*$NEW*.service")"
  sched "$D" Linux 0; ck "re-run exits 0" "0" "$?"
  ck "re-run leaves one timer and one service in all" "1 1" "$(count "$U" '*.timer') $(count "$U" '*.service')"
  seed_old_systemd "$D"
  sched "$D" Linux 0 --uninstall; ck "uninstall with the new and the old job exits 0" "0" "$?"
  ck "uninstall removes the new and the old units" "0 0" "$(count "$U" '*.timer') $(count "$U" '*.service')"
  F="$(branch systemd-only-old)"
  seed_old_systemd "$F"
  sched "$F" Linux 0 --uninstall; ck "uninstall with only the old job exits 0" "0" "$?"
  ck "uninstall removes the old units alone" "0" "$(count "$F/home/.config/systemd/user" "$OLD.*")"
fi
case_end

case_begin "systemd-old-removal-failure-registers-nothing" "install/linux/nightly-jobs-schedule.sh"
if ready "systemd-fail"; then
  D="$(branch systemd-fail)"
  U="$D/home/.config/systemd/user"
  seed_old_systemd "$D"
  STUB_FAIL_OLD=1 sched "$D" Linux 0; nz "failed old removal exits non-zero" "$?"
  ck "no nightly-jobs unit is written" "0" "$(count "$U" "*$NEW*")"
  ck "systemctl never enabled a nightly-jobs timer" "0" "$(has "$D/log" "^systemctl --user .*enable.*$NEW")"
  ck "the old unit files are left as they were" "2" "$(count "$U" "$OLD.*")"
  ck "the output names the old job" "1" "$(has "$D/out" "$OLD")"
fi
case_end

case_begin "cron-migrates-old-line" "install/linux/nightly-jobs-schedule.sh"
if ready "cron-migrate"; then
  D="$(branch cron-migrate)"
  printf '0 1 * * * /usr/bin/keep-me\n' >"$D/crontab"
  seed_old_cron "$D"
  sched "$D" Linux 1; ck "register over an old line exits 0" "0" "$?"
  ck "the old audit-test-debt line is removed" "0" "$(lines_with "$OLD" "$D/crontab")"
  ck "exactly one nightly-jobs line" "1" "$(lines_with "$NEW" "$D/crontab")"
  ck "the unrelated line is kept" "1" "$(lines_with 'keep-me' "$D/crontab")"
  sched "$D" Linux 1; ck "re-run exits 0" "0" "$?"
  ck "re-run leaves one nightly-jobs line and no old line" "1 0" "$(lines_with "$NEW" "$D/crontab") $(lines_with "$OLD" "$D/crontab")"
  seed_old_cron "$D"
  sched "$D" Linux 1 --uninstall; ck "uninstall with the new and the old line exits 0" "0" "$?"
  ck "uninstall removes the new and the old line" "0 0" "$(lines_with "$NEW" "$D/crontab") $(lines_with "$OLD" "$D/crontab")"
  ck "uninstall keeps the unrelated line" "1" "$(lines_with 'keep-me' "$D/crontab")"
  F="$(branch cron-only-old)"
  seed_old_cron "$F"
  sched "$F" Linux 1 --uninstall; ck "uninstall with only the old line exits 0" "0" "$?"
  ck "uninstall removes the old line alone" "0" "$(lines_with "$OLD" "$F/crontab")"
fi
case_end

case_begin "cron-old-removal-failure-registers-nothing" "install/linux/nightly-jobs-schedule.sh"
if ready "cron-fail"; then
  D="$(branch cron-fail)"
  seed_old_cron "$D"
  STUB_FAIL_OLD=1 sched "$D" Linux 1; nz "failed old removal exits non-zero" "$?"
  ck "no nightly-jobs line is written" "0" "$(lines_with "$NEW" "$D/crontab")"
  ck "the old line is left as it was" "1" "$(lines_with "$OLD" "$D/crontab")"
  ck "the output names the old job" "1" "$(has "$D/out" "$OLD")"
fi
case_end

case_begin "scheduler-switch-leaves-one-job" "install/linux/nightly-jobs-schedule.sh"
if ready "switch"; then
  D="$(branch switch-cron-to-systemd)"
  U="$D/home/.config/systemd/user"
  printf '0 1 * * * /usr/bin/keep-me\n' >"$D/crontab"
  sched "$D" Linux 1; ck "fixture: a cron registration exits 0" "0" "$?"
  ck "fixture: one nightly-jobs cron line" "1" "$(lines_with "$NEW" "$D/crontab")"
  sched "$D" Linux 0; ck "register after systemd became usable exits 0" "0" "$?"
  ck "the stale nightly-jobs cron line is removed" "0" "$(lines_with "$NEW" "$D/crontab")"
  ck "the unrelated cron line is kept" "1" "$(lines_with 'keep-me' "$D/crontab")"
  ck "exactly one nightly-jobs timer" "1" "$(count "$U" "*$NEW*.timer")"
  seed_old_cron "$D"
  sched "$D" Linux 1; ck "register after falling back to cron exits 0" "0" "$?"
  ck "one nightly-jobs cron line and no old line" "1 0" "$(lines_with "$NEW" "$D/crontab") $(lines_with "$OLD" "$D/crontab")"
  printf '0 3 * * * /xroot/bin/nightly-jobs # agents:nightly-jobs\n' >>"$D/crontab"
  sched "$D" Linux 0 --uninstall; ck "uninstall from the systemd side exits 0" "0" "$?"
  ck "uninstall removes the systemd units" "0" "$(count "$U" "*$NEW*")"
  ck "uninstall also removes every nightly-jobs cron line" "0" "$(lines_with "$NEW" "$D/crontab")"
  ck "uninstall keeps the unrelated cron line" "1" "$(lines_with 'keep-me' "$D/crontab")"
  M="$(branch switch-cron-to-launchd)"
  printf '0 3 * * * /xroot/bin/nightly-jobs # agents:nightly-jobs\n' >"$M/crontab"
  sched "$M" Darwin 1; ck "launchd register over a cron line exits 0" "0" "$?"
  ck "the cron line is removed on Darwin" "0" "$(lines_with "$NEW" "$M/crontab")"
  ck "exactly one nightly-jobs plist" "1" "$(count "$M/home/Library/LaunchAgents" "*$NEW*.plist")"
fi
case_end

# PML2 (#3245 installer step retargeted): the script takes [--uninstall] [<agents-dir>]; a given <agents-dir> is made
# absolute (cd <dir> && pwd) and the job runs <agents-dir>/bin/nightly-jobs with <agents-dir> as its working directory.
# forms <path> — <path> lower-cased in each of git-bash's path forms, one per line.
forms() {
  local p="$1"
  printf '%s\n' "${p,,}"
  if command -v cygpath >/dev/null 2>&1; then local m u; m="$(cygpath -m "$p")"; u="$(cygpath -u "$p")"; printf '%s\n%s\n' "${m,,}" "${u,,}"; fi
}
# holds <text> <path> — 1 when <text> contains <path> in any path form.
holds() { local t="${1,,}" f; while IFS= read -r f; do [[ -n $f && $t == *"$f"* ]] && { echo 1; return; }; done < <(forms "$2"); echo 0; }
# same <value> <path> — 1 when <value> equals <path> in some path form.
same() { local v="${1,,}" f; while IFS= read -r f; do [[ $v == "$f" ]] && { echo 1; return; }; done < <(forms "$2"); echo 0; }
AD="$ROOT/other-agents"
mkdir -p "$AD/bin"

case_begin "agents-dir-names-the-given-checkout" "install/linux/nightly-jobs-schedule.sh"
if ready "agents-dir"; then
  D="$(branch agents-dir-systemd)"
  U="$D/home/.config/systemd/user"
  sched "$D" Linux 0 "$AD"; ck "systemd: register with <agents-dir> exits 0" "0" "$?"
  EXEC="$(grep -h '^ExecStart=' "$U"/*$NEW*.service 2>/dev/null)"
  ck "systemd: ExecStart names <agents-dir>/bin/nightly-jobs" "1" "$(holds "$EXEC" "$AD/bin/nightly-jobs")"
  ck "systemd: ExecStart does not name this checkout" "0" "$(names_cli "$EXEC")"
  WD="$(grep -h '^WorkingDirectory=' "$U"/*$NEW*.service 2>/dev/null)"
  ck "systemd: WorkingDirectory is <agents-dir>" "1" "$(same "${WD#WorkingDirectory=}" "$AD")"
  D="$(branch agents-dir-cron)"
  printf '0 1 * * * /usr/bin/keep-me\n' >"$D/crontab"
  sched "$D" Linux 1 "$AD"; ck "cron: register with <agents-dir> exits 0" "0" "$?"
  LINE="$(grep "$NEW" "$D/crontab" 2>/dev/null)"
  ck "cron: the line names <agents-dir>/bin/nightly-jobs" "1" "$(holds "$LINE" "$AD/bin/nightly-jobs")"
  ck "cron: the line does not name this checkout" "0" "$(names_cli "$LINE")"
  CD_TO="$(printf '%s' "$LINE" | sed -n "s/^.* cd '\([^']*\)'.*\$/\1/p")"
  ck "cron: the line runs in <agents-dir>" "1" "$(same "$CD_TO" "$AD")"
  sched "$D" Linux 1 --uninstall "$AD"; ck "cron: --uninstall <agents-dir> exits 0" "0" "$?"
  ck "cron: --uninstall <agents-dir> removes the line" "0" "$(lines_with "$NEW" "$D/crontab")"
  ck "cron: --uninstall <agents-dir> keeps the unrelated line" "1" "$(lines_with 'keep-me' "$D/crontab")"
fi
case_end

case_begin "agents-dir-relative-is-made-absolute" "install/linux/nightly-jobs-schedule.sh"
if ready "agents-dir-relative"; then
  mkdir -p "$ROOT/rel-agents/bin"
  D="$(branch agents-dir-relative)"
  ( cd "$ROOT" || exit 97; sched "$D" Linux 1 rel-agents ); ck "register with a relative <agents-dir> exits 0" "0" "$?"
  LINE="$(grep "$NEW" "$D/crontab" 2>/dev/null)"
  ck "the line names the absolute <agents-dir>/bin/nightly-jobs" "1" "$(holds "$LINE" "$ROOT/rel-agents/bin/nightly-jobs")"
fi
case_end

# cron_run <branch-dir> — runs the registered cron command (schedule and marker stripped) under sh -c, as cron would.
cron_run() {
  local d="$1" line cmd
  line="$(grep "# agents:$NEW" "$d/crontab" 2>/dev/null)"
  [ -n "$line" ] || { echo "cron_run: no nightly-jobs cron line" >>"$d/out"; return 1; }
  cmd="${line#0 3 \* \* \* }"
  cmd="${cmd% # agents:$NEW}"
  ( cd "$ROOT" || exit 97; export HOME="$d/home" CRON_RUN_MARK="$d/ran"; run_with_timeout 30 sh -c "$cmd" ) >>"$d/out" 2>&1
}
# cron_ran <branch-dir> <dir> — the cron command ran to the end, the stub CLI ran, and it ran in <dir>.
cron_ran() {
  local d="$1" dir="$2" rc
  cron_run "$d"; rc=$?
  ck "$3: the cron command finishes (rc 0)" "0" "$rc"
  ck "$3: the stub bin/nightly-jobs ran" "yes" "$([ -f "$d/ran" ] && echo yes || echo no)"
  ck "$3: it ran in the checkout holding the quote" "1" "$(same "$(cat "$d/ran" 2>/dev/null)" "$dir")"
}

case_begin "cron-command-survives-a-quote-in-the-path" "install/linux/nightly-jobs-schedule.sh"
if ready "cron-quote"; then
  QD="$ROOT/it's checkout"
  mkdir -p "$QD/bin" "$QD/install/linux"
  # A bash/JS polyglot: cron runs it as bash (writes the mark); the installer's `node bin/nightly-jobs
  # --mark-installed` (#3228 reopen D4) reads `true //...` as an expression plus a comment and exits 0.
  printf '#!/usr/bin/env bash\ntrue //; pwd >"$CRON_RUN_MARK"; exit 0\n' >"$QD/bin/nightly-jobs"
  chmod +x "$QD/bin/nightly-jobs"
  D="$(branch cron-quote-arg)"
  sched "$D" Linux 1 "$QD"; ck "register with a quoted <agents-dir> exits 0" "0" "$?"
  cron_ran "$D" "$QD" "<agents-dir> argument"
  # The same quoting through the default checkout (no argument): a copy of the script inside the quoted dir.
  cp "$SCHED" "$QD/$SCHED_REL"
  D="$(branch cron-quote-own)"
  SCHED_RUN="$QD/$SCHED_REL" sched "$D" Linux 1; ck "register from a quoted checkout exits 0" "0" "$?"
  cron_ran "$D" "$QD" "own checkout"
fi
case_end

case_begin "bad-arguments-exit-2-register-nothing" "install/linux/nightly-jobs-schedule.sh"
if ready "bad-arguments"; then
  D="$(branch bad-flag)"
  sched "$D" Linux 1 -x; ck "an unknown -x exits 2" "2" "$?"
  ck "an unknown -x writes no crontab" "no" "$([ -f "$D/crontab" ] && echo yes || echo no)"
  ck "an unknown -x prints the usage" "1" "$(has "$D/out" 'Usage')"
  D="$(branch bad-two-dirs)"
  sched "$D" Linux 1 "$AD" "$AD"; ck "two positional arguments exit 2" "2" "$?"
  ck "two positional arguments write no crontab" "no" "$([ -f "$D/crontab" ] && echo yes || echo no)"
  D="$(branch bad-flag-systemd)"
  sched "$D" Linux 0 -x "$AD"; ck "an unknown -x with <agents-dir> exits 2" "2" "$?"
  ck "an unknown -x writes no systemd unit" "0" "$(count "$D/home/.config/systemd/user" "*$NEW*")"
fi
case_end

# Old systemd units on disk but every `systemctl --user` call fails (disable included) while crontab works:
# the units cannot be disabled, so that is an old-removal failure.
case_begin "systemd-unusable-old-units-registers-nothing" "install/linux/nightly-jobs-schedule.sh"
if ready "systemd-unusable-old"; then
  D="$(branch systemd-unusable-old)"
  U="$D/home/.config/systemd/user"
  seed_old_systemd "$D"
  SU="$ROOT/stub-systemd-unusable"
  mkdir -p "$SU"
  cp "$STUB"/* "$SU/"
  printf '#!/usr/bin/env bash\necho "systemctl $*" >>"$STUB_LOG"\necho "Failed to connect to bus" >&2\nexit 1\n' >"$SU/systemctl"
  chmod +x "$SU/systemctl"
  STUB="$SU" sched "$D" Linux 1; nz "old units with an unusable systemctl --user exit non-zero" "$?"
  ck "no nightly-jobs cron line is written" "0" "$(lines_with "$NEW" "$D/crontab")"
  ck "no nightly-jobs unit is written" "0" "$(count "$U" "*$NEW*")"
  ck "the old unit files are left as they were" "2" "$(count "$U" "$OLD.*")"
  ck "the output names the old job" "1" "$(has "$D/out" "$OLD")"
fi
case_end

# #3228 reopen: node resolution (D2) and the install marker (D4) — case bodies live in the sibling fragment dir.
_SUBDIR="$SCRIPT_CHECKOUT_ROOT/tests/install/feature-3228-nightly-jobs-schedule"
source "$_SUBDIR/node-lib.sh"

case_begin "baked-path-leads-with-the-node-dir" "install/linux/nightly-jobs-schedule.sh"
if ready "node-path"; then source "$_SUBDIR/node-path.sh"; fi
case_end

case_begin "fnm-multishell-node-baked-as-the-default-alias" "install/linux/nightly-jobs-schedule.sh"
if ready "node-fnm"; then source "$_SUBDIR/node-fnm.sh"; fi
case_end

case_begin "unresolvable-node-touches-no-scheduler" "install/linux/nightly-jobs-schedule.sh"
if ready "node-refusal"; then source "$_SUBDIR/node-refusal.sh"; fi
case_end

case_begin "install-marker-written-and-cleared" "install/linux/nightly-jobs-schedule.sh"
if ready "install-marker"; then source "$_SUBDIR/install-marker.sh"; fi
case_end

echo "Results: $PASS passed, $FAIL failed"
[ "$FAIL" -eq 0 ]
