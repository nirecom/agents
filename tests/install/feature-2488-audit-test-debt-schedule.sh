#!/usr/bin/env bash
# tests/install/feature-2488-audit-test-debt-schedule.sh
# Tests: install/linux/audit-test-debt-schedule.sh
# Tags: TL2, scope:issue-specific, installer, scheduler, test-debt
# TL3 gap (what this test does NOT catch):
# - the real launchd / systemd --user / cron daemons loading and firing the job (all three are PATH stubs)
# - a host where `systemctl --user` works but no user session bus is running at fire time
# Closest-to-action mitigation: run the installer on each OS once and list the job (launchctl list / systemctl --user list-timers / crontab -l).
set -uo pipefail
SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"

# Assumed interface: bash install/linux/audit-test-debt-schedule.sh [--uninstall] picks the scheduler from `uname -s`:
# - Darwin -> a LaunchAgent plist $HOME/Library/LaunchAgents/*audit-test-debt*.plist, loaded through launchctl;
# - Linux where `systemctl --user show-environment` exits 0 -> *audit-test-debt*.service + .timer (OnCalendar=)
#   under $HOME/.config/systemd/user, enabled through systemctl --user;
# - otherwise -> exactly one crontab line naming audit-test-debt, other lines kept.
# Registering again is idempotent; --uninstall removes what was registered and exits 0 when nothing was.
# Each job (plist ProgramArguments, service ExecStart, cron line) names this checkout's absolute bin/audit-test-debt.

ROOT="$(make_tmp)"
readonly ROOT
trap 'rm -rf "$ROOT"' EXIT
harness_isolate "$ROOT/iso"
unset CLAUDE_CODE_SESSION_ID XDG_CONFIG_HOME
export NO_LOG=true
SCHED_REL="install/linux/audit-test-debt-schedule.sh"
SCHED="$SCRIPT_CHECKOUT_ROOT/$SCHED_REL"

# The stubs shadow uname / launchctl / systemctl / crontab; each logs its argv to $STUB_LOG.
STUB="$ROOT/stub"
mkdir -p "$STUB"
printf '#!/usr/bin/env bash\nprintf "%%s\\n" "$STUB_UNAME"\n' >"$STUB/uname"
printf '#!/usr/bin/env bash\necho "launchctl $*" >>"$STUB_LOG"\nexit 0\n' >"$STUB/launchctl"
cat_systemctl='#!/usr/bin/env bash
echo "systemctl $*" >>"$STUB_LOG"
case " $* " in *" show-environment "*) exit "$STUB_SYSTEMD" ;; esac
exit 0
'
printf '%s' "$cat_systemctl" >"$STUB/systemctl"
cat_crontab='#!/usr/bin/env bash
echo "crontab $*" >>"$STUB_LOG"
case "${1:-}" in
  -l) if [ -f "$STUB_CRON" ]; then cat "$STUB_CRON"; exit 0; fi; echo "no crontab for user" >&2; exit 1 ;;
  -r) rm -f "$STUB_CRON"; exit 0 ;;
  ""|-) cat >"$STUB_CRON"; exit 0 ;;
  *) if [ -f "$1" ]; then cp "$1" "$STUB_CRON"; exit 0; fi; exit 1 ;;
esac
'
printf '%s' "$cat_crontab" >"$STUB/crontab"
chmod +x "$STUB"/*

# sched <branch-dir> <uname> <systemd-rc> [args...] — runs the installer with HOME and the stubs of that branch.
sched() {
  local d="$1" un="$2" sd="$3"
  shift 3
  ( export HOME="$d/home" PATH="$STUB:$PATH" STUB_UNAME="$un" STUB_SYSTEMD="$sd" STUB_LOG="$d/log" STUB_CRON="$d/crontab"
    run_with_timeout 120 bash "$SCHED" "$@" ) >>"$d/out" 2>&1
}
branch() { mkdir -p "$ROOT/$1/home"; : >"$ROOT/$1/log"; printf '%s' "$ROOT/$1"; }
count() { local n; n="$(find "$1" -maxdepth 1 -name "$2" 2>/dev/null | wc -l | tr -d ' ')"; printf '%s' "${n:-0}"; }
ck() { if [ "$2" = "$3" ]; then pass "$1"; else fail "$1" "want=[$2] got=[$3]"; fi; }
ready() { [ -f "$SCHED" ] && return 0; fail "$1" "not implemented: $SCHED_REL"; return 1; }
CLI_ABS="$SCRIPT_CHECKOUT_ROOT/bin/audit-test-debt"
CLI_ABS_M="$(command -v cygpath >/dev/null 2>&1 && cygpath -m "$CLI_ABS" || printf '%s' "$CLI_ABS")"
# names_cli <text> — 1 when <text> holds this checkout's absolute bin/audit-test-debt (either path form), else 0.
names_cli() { if printf '%s' "$1" | grep -qF -e "$CLI_ABS" -e "$CLI_ABS_M"; then echo 1; else echo 0; fi; }

case_begin "launchd-on-darwin" "install/linux/audit-test-debt-schedule.sh"
if ready "launchd"; then
  D="$(branch launchd)"
  LA="$D/home/Library/LaunchAgents"
  sched "$D" Darwin 1; ck "first register exits 0" "0" "$?"
  sched "$D" Darwin 1; ck "second register exits 0" "0" "$?"
  ck "exactly one audit-test-debt plist" "1" "$(count "$LA" '*audit-test-debt*.plist')"
  ck "launchctl was asked to load the job" "1" "$(grep -cE '^launchctl (load|bootstrap)' "$D/log" | awk '{print ($1 > 0)}')"
  PA="$(sed -n '/<key>ProgramArguments<\/key>/,/<\/array>/p' "$LA"/*audit-test-debt*.plist 2>/dev/null)"
  ck "ProgramArguments names this checkout's absolute bin/audit-test-debt" "1" "$(names_cli "$PA")"
  ck "no cron entry on Darwin" "no" "$([ -f "$D/crontab" ] && echo yes || echo no)"
  ck "no systemd unit on Darwin" "0" "$(count "$D/home/.config/systemd/user" '*audit-test-debt*')"
  sched "$D" Darwin 1 --uninstall; ck "uninstall exits 0" "0" "$?"
  ck "uninstall removes the plist" "0" "$(count "$LA" '*audit-test-debt*.plist')"
  ck "launchctl was asked to unload the job" "1" "$(grep -cE '^launchctl (unload|bootout)' "$D/log" | awk '{print ($1 > 0)}')"
  sched "$D" Darwin 1 --uninstall; ck "uninstall when absent exits 0" "0" "$?"
fi
case_end

case_begin "systemd-user-timer-on-linux" "install/linux/audit-test-debt-schedule.sh"
if ready "systemd"; then
  D="$(branch systemd)"
  U="$D/home/.config/systemd/user"
  sched "$D" Linux 0; ck "first register exits 0" "0" "$?"
  sched "$D" Linux 0; ck "second register exits 0" "0" "$?"
  ck "exactly one audit-test-debt timer" "1" "$(count "$U" '*audit-test-debt*.timer')"
  ck "exactly one audit-test-debt service" "1" "$(count "$U" '*audit-test-debt*.service')"
  ck "the timer has an OnCalendar schedule" "1" "$(cat "$U"/*audit-test-debt*.timer 2>/dev/null | grep -c '^OnCalendar=' | awk '{print ($1 > 0)}')"
  ck "systemctl --user enabled the timer" "1" "$(grep -c '^systemctl --user .*enable' "$D/log" | awk '{print ($1 > 0)}')"
  ck "ExecStart names this checkout's absolute bin/audit-test-debt" "1" "$(names_cli "$(grep -h '^ExecStart=' "$U"/*audit-test-debt*.service 2>/dev/null)")"
  ck "no cron entry when systemd is usable" "no" "$([ -f "$D/crontab" ] && echo yes || echo no)"
  ck "no LaunchAgent on Linux" "0" "$(count "$D/home/Library/LaunchAgents" '*audit-test-debt*')"
  sched "$D" Linux 0 --uninstall; ck "uninstall exits 0" "0" "$?"
  ck "uninstall removes the timer and the service" "0" "$(count "$U" '*audit-test-debt*')"
  ck "systemctl --user disabled the timer" "1" "$(grep -c '^systemctl --user .*disable' "$D/log" | awk '{print ($1 > 0)}')"
  sched "$D" Linux 0 --uninstall; ck "uninstall when absent exits 0" "0" "$?"
fi
case_end

case_begin "crontab-fallback" "install/linux/audit-test-debt-schedule.sh"
if ready "cron"; then
  D="$(branch cron)"
  printf '0 1 * * * /usr/bin/keep-me\n' >"$D/crontab"
  sched "$D" Linux 1; ck "first register exits 0" "0" "$?"
  sched "$D" Linux 1; ck "second register exits 0" "0" "$?"
  ck "exactly one audit-test-debt line" "1" "$(grep -c 'audit-test-debt' "$D/crontab" 2>/dev/null)"
  ck "the unrelated line is kept" "1" "$(grep -c 'keep-me' "$D/crontab" 2>/dev/null)"
  ck "the cron line names this checkout's absolute bin/audit-test-debt" "1" "$(names_cli "$(grep 'audit-test-debt' "$D/crontab" 2>/dev/null)")"
  ck "no systemd unit without a usable systemd" "0" "$(count "$D/home/.config/systemd/user" '*audit-test-debt*')"
  sched "$D" Linux 1 --uninstall; ck "uninstall exits 0" "0" "$?"
  ck "uninstall removes the audit-test-debt line" "0" "$(grep -c 'audit-test-debt' "$D/crontab" 2>/dev/null || true)"
  ck "uninstall keeps the unrelated line" "1" "$(grep -c 'keep-me' "$D/crontab" 2>/dev/null)"
  sched "$D" Linux 1 --uninstall; ck "uninstall when absent exits 0" "0" "$?"
  E="$(branch cron-empty)"
  sched "$E" Linux 1 --uninstall; ck "uninstall with no crontab at all exits 0" "0" "$?"
fi
case_end

echo "Results: $PASS passed, $FAIL failed"
[ "$FAIL" -eq 0 ]
