#!/usr/bin/env bash
# tests/install/feature-3228-nightly-jobs-schedule.sh
# Tests: install/linux/nightly-jobs-schedule.sh
# Tags: TL2, scope:issue-specific, installer, scheduler, test-debt, nightly-jobs, migration, qcd-kpi, node-resolution, fnm, install-marker, bash-resolution
# TL3 gap (what this test does NOT catch):
# - a real fnm / nvm install surviving a reboot: the fnm layout here is wrapper scripts in temp dirs
# - the real launchd / systemd --user / cron daemons loading and firing the job (all three are PATH stubs)
# - a host where `systemctl --user` works but no user session bus is running at fire time
# - a scheduler-started run whose baked --bash then runs run-all.sh / heavy.sh to the end (#2488)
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
# Case bodies live in the sibling fragment dir; this file keeps the pins and every case marker.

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

# #3228 reopen D6: the installer resolves node (NIGHTLY_JOBS_NODE first) and writes its install marker under
# AGENTS_STATE_DIR; both are pinned here and per branch in sched, so no run reads the developer's real state dir.
pmform() { if command -v cygpath >/dev/null 2>&1; then cygpath -m "$1"; else printf '%s' "$1"; fi; }
NODE_REAL="$(command -v node)"
export NIGHTLY_JOBS_NODE="$NODE_REAL"
export AGENTS_STATE_DIR
AGENTS_STATE_DIR="$(pmform "$ROOT/agents-state")"
# #2488: the installer resolves bash too (NIGHTLY_JOBS_BASH first); pin a real one, symmetric with node, and
# drop the AGENTS_BASH_PATH the nightly run-all exports. Windows pins Git's bin/bash.exe (the MINGW64 one).
unset AGENTS_BASH_PATH
# git_bash_pin — the first <root>/bin/bash.exe (mixed form), roots in hooks/lib/git-for-windows-locate.js order:
# CLAUDE_CODE_GIT_BASH_PATH, each PATH dir .../cmd holding git.exe, then %ProgramFiles%/Git; last, three dirs above
# `git --exec-path`. Paths stay in Windows form: `cygpath -u` maps the Git root to / (pin //bin/bash.exe).
git_bash_pin() {
  local c d e old_ifs="$IFS"
  local -a cands=()
  if [ -n "${CLAUDE_CODE_GIT_BASH_PATH:-}" ]; then
    d="$(dirname "$(cygpath -m "$CLAUDE_CODE_GIT_BASH_PATH")")"
    case "$d" in */usr/bin) cands+=("${d%/usr/bin}") ;; */bin) cands+=("${d%/bin}") ;; esac
  fi
  IFS=:
  for e in $PATH; do
    case "${e%/}" in */cmd) [ -f "${e%/}/git.exe" ] && cands+=("$(cygpath -m "$(dirname "${e%/}")")") ;; esac
  done
  IFS="$old_ifs"
  [ -n "${ProgramFiles:-}" ] && cands+=("$(cygpath -m "$ProgramFiles")/Git")
  d="$(cygpath -m "$(git --exec-path)")"
  cands+=("$(dirname "$(dirname "$(dirname "$d")")")")
  for c in "${cands[@]}"; do
    if [ -f "$c/bin/bash.exe" ]; then printf '%s' "$c/bin/bash.exe"; return 0; fi
  done
  return 1
}
if command -v cygpath >/dev/null 2>&1; then
  BASH_PIN="$(git_bash_pin)" || BASH_PIN="$(pmform "$(command -v bash)")"
else
  BASH_PIN="$(command -v bash)"
fi
export NIGHTLY_JOBS_BASH="$BASH_PIN"

_SUBDIR="$SCRIPT_CHECKOUT_ROOT/tests/install/feature-3228-nightly-jobs-schedule"
source "$_SUBDIR/lib.sh"
source "$_SUBDIR/register.sh"
source "$_SUBDIR/migrate.sh"
source "$_SUBDIR/agents-dir.sh"

case_begin "launchd-on-darwin" "install/linux/nightly-jobs-schedule.sh"
if ready "launchd"; then body_launchd_on_darwin; fi
case_end

case_begin "systemd-user-timer-on-linux" "install/linux/nightly-jobs-schedule.sh"
if ready "systemd"; then body_systemd_user_timer_on_linux; fi
case_end

case_begin "crontab-fallback" "install/linux/nightly-jobs-schedule.sh"
if ready "cron"; then body_crontab_fallback; fi
case_end

case_begin "launchd-migrates-old-job" "install/linux/nightly-jobs-schedule.sh"
if ready "launchd-migrate"; then body_launchd_migrates_old_job; fi
case_end

case_begin "launchd-old-removal-failure-registers-nothing" "install/linux/nightly-jobs-schedule.sh"
if ready "launchd-fail"; then body_launchd_old_removal_failure; fi
case_end

case_begin "systemd-migrates-old-job" "install/linux/nightly-jobs-schedule.sh"
if ready "systemd-migrate"; then body_systemd_migrates_old_job; fi
case_end

case_begin "systemd-old-removal-failure-registers-nothing" "install/linux/nightly-jobs-schedule.sh"
if ready "systemd-fail"; then body_systemd_old_removal_failure; fi
case_end

case_begin "cron-migrates-old-line" "install/linux/nightly-jobs-schedule.sh"
if ready "cron-migrate"; then body_cron_migrates_old_line; fi
case_end

case_begin "cron-old-removal-failure-registers-nothing" "install/linux/nightly-jobs-schedule.sh"
if ready "cron-fail"; then body_cron_old_removal_failure; fi
case_end

case_begin "scheduler-switch-leaves-one-job" "install/linux/nightly-jobs-schedule.sh"
if ready "switch"; then body_scheduler_switch_leaves_one_job; fi
case_end

# PML2 (#3245 installer step retargeted): the script takes [--uninstall] [<agents-dir>]; a given <agents-dir> is made
# absolute (cd <dir> && pwd) and the job runs <agents-dir>/bin/nightly-jobs with <agents-dir> as its working directory.
case_begin "agents-dir-names-the-given-checkout" "install/linux/nightly-jobs-schedule.sh"
if ready "agents-dir"; then body_agents_dir_names_the_given_checkout; fi
case_end

case_begin "agents-dir-relative-is-made-absolute" "install/linux/nightly-jobs-schedule.sh"
if ready "agents-dir-relative"; then body_agents_dir_relative_is_made_absolute; fi
case_end

case_begin "cron-command-survives-a-quote-in-the-path" "install/linux/nightly-jobs-schedule.sh"
if ready "cron-quote"; then body_cron_command_survives_a_quote; fi
case_end

case_begin "bad-arguments-exit-2-register-nothing" "install/linux/nightly-jobs-schedule.sh"
if ready "bad-arguments"; then body_bad_arguments_exit_2; fi
case_end

case_begin "systemd-unusable-old-units-registers-nothing" "install/linux/nightly-jobs-schedule.sh"
if ready "systemd-unusable-old"; then body_systemd_unusable_old_units; fi
case_end

# #3228 reopen: node resolution (D2) and the install marker (D4) — case bodies live in the sibling fragment dir.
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

case_begin "relative-nightly-jobs-node-is-refused" "install/linux/nightly-jobs-schedule.sh"
if ready "node-relative"; then source "$_SUBDIR/node-relative.sh"; fi
case_end

# #2488: bash resolution baked as --bash into every scheduler — case bodies live in the sibling fragment dir.
source "$_SUBDIR/bash-arg.sh"

case_begin "bash-arg-baked-into-every-scheduler" "install/linux/nightly-jobs-schedule.sh"
if ready "bash-arg"; then body_bash_arg_baked_into_every_scheduler; fi
case_end

case_begin "bash-path-with-a-quote-and-a-space" "install/linux/nightly-jobs-schedule.sh"
if ready "bash-quote"; then body_bash_path_with_a_quote_and_a_space; fi
case_end

case_begin "launchd-plist-escapes-xml-specials" "install/linux/nightly-jobs-schedule.sh"
if ready "bash-xml"; then body_launchd_plist_escapes_xml_specials; fi
case_end

case_begin "unresolvable-bash-touches-no-scheduler" "install/linux/nightly-jobs-schedule.sh"
if ready "bash-refusal"; then body_unresolvable_bash_touches_no_scheduler; fi
case_end

case_begin "uninstall-does-not-resolve-bash" "install/linux/nightly-jobs-schedule.sh"
if ready "bash-uninstall"; then body_uninstall_does_not_resolve_bash; fi
case_end

echo "Results: $PASS passed, $FAIL failed"
[ "$FAIL" -eq 0 ]
