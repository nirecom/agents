#!/usr/bin/env bash
# tests/install/feature-3228-cron-jobs-schedule.sh
# Tests: install/linux/cron-jobs-schedule.sh
# Tags: TL2, scope:issue-specific, installer, scheduler, test-debt, cron-jobs, migration, qcd-kpi, bash-resolution, node-resolution, fnm, install-marker
# TL3 gap (what this test does NOT catch):
# - the real launchd / systemd --user / cron reading the escaped definition and firing the job with the baked PATH (all three are PATH stubs)
# - a host where `systemctl --user` works but no user session bus is running at fire time
# - a scheduler-started run whose baked --bash then runs run-all.sh / heavy.sh to the end (#2488)
# - a real fnm / nvm install surviving a reboot: the fnm layout here is wrapper scripts in temp dirs
# Closest-to-action mitigation: run the installer on each OS once, list the job, reboot, and read the job's log after its next fire.
set -uo pipefail
SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"

# One registration that resolves node and bash itself, what it bakes and refuses, and the move from the #2488 / #3228
# jobs. The three commands' own contract is feature-3383-cron-jobs-schedule.sh's.
ROOT="$(make_tmp)"
readonly ROOT
trap 'rm -rf "$ROOT"' EXIT
harness_isolate "$ROOT/iso"
unset CLAUDE_CODE_SESSION_ID XDG_CONFIG_HOME
export NO_LOG=true
export TEST_FIXTURE_GROUP=feature-3228-cron-jobs-schedule
D=""

_SHARED="$SCRIPT_CHECKOUT_ROOT/tests/install/feature-3383-cron-jobs-schedule"
source "$_SHARED/pins.sh"
source "$_SHARED/fakes.sh"
source "$_SHARED/lib.sh"
_SUBDIR="$SCRIPT_CHECKOUT_ROOT/tests/install/feature-3228-cron-jobs-schedule"
source "$_SUBDIR/lib.sh"
source "$_SUBDIR/register.sh"
source "$_SUBDIR/migrate.sh"
source "$_SUBDIR/agents-dir.sh"
source "$_SUBDIR/bash-arg.sh"
source "$_SUBDIR/node-path.sh"
source "$_SUBDIR/node-fnm.sh"
source "$_SUBDIR/node-refusal.sh"
source "$_SUBDIR/node-relative.sh"
source "$_SUBDIR/install-marker.sh"

# The bodies run side by side here; each case below then reports its own body's results.
if [ -f "$SCHED" ]; then
  run_bodies body_agents_dir_is_the_scripts_own_checkout body_launchd_migrates_old_job body_systemd_migrates_old_job \
    body_cron_migrates_old_line body_launchd_old_removal_failure body_systemd_old_removal_failure \
    body_cron_old_removal_failure body_scheduler_switch_leaves_one_job body_launchd_on_darwin \
    body_unresolvable_node_touches_no_scheduler body_fnm_multishell_node_becomes_the_default_alias \
    body_relative_node_is_refused body_install_marker_is_not_the_scripts body_baked_path_leads_with_the_node_dir \
    body_unresolvable_bash_touches_no_scheduler body_bash_arg_baked_into_every_scheduler \
    body_bash_path_with_a_quote_and_a_space body_launchd_plist_escapes_xml_specials body_release_does_not_resolve_bash \
    body_systemd_user_timer_on_linux body_crontab_fallback body_systemd_unusable_old_units \
    body_cron_command_survives_a_quote body_bad_arguments
fi

case_begin "launchd-on-darwin" "install/linux/cron-jobs-schedule.sh"
if ready "launchd"; then replay body_launchd_on_darwin; fi
case_end

case_begin "systemd-user-timer-on-linux" "install/linux/cron-jobs-schedule.sh"
if ready "systemd"; then replay body_systemd_user_timer_on_linux; fi
case_end

case_begin "crontab-fallback" "install/linux/cron-jobs-schedule.sh"
if ready "cron"; then replay body_crontab_fallback; fi
case_end

case_begin "launchd-migrates-old-job" "install/linux/cron-jobs-schedule.sh"
if ready "launchd-migrate"; then replay body_launchd_migrates_old_job; fi
case_end

case_begin "systemd-migrates-old-job" "install/linux/cron-jobs-schedule.sh"
if ready "systemd-migrate"; then replay body_systemd_migrates_old_job; fi
case_end

case_begin "cron-migrates-old-line" "install/linux/cron-jobs-schedule.sh"
if ready "cron-migrate"; then replay body_cron_migrates_old_line; fi
case_end

case_begin "launchd-old-removal-failure-keeps-the-new-job" "install/linux/cron-jobs-schedule.sh"
if ready "launchd-fail"; then replay body_launchd_old_removal_failure; fi
case_end

case_begin "systemd-old-removal-failure-keeps-the-new-job" "install/linux/cron-jobs-schedule.sh"
if ready "systemd-fail"; then replay body_systemd_old_removal_failure; fi
case_end

case_begin "cron-old-removal-failure-keeps-the-new-job" "install/linux/cron-jobs-schedule.sh"
if ready "cron-fail"; then replay body_cron_old_removal_failure; fi
case_end

case_begin "scheduler-switch-leaves-one-job" "install/linux/cron-jobs-schedule.sh"
if ready "switch"; then replay body_scheduler_switch_leaves_one_job; fi
case_end

case_begin "systemd-unusable-old-units-fall-back-to-crontab" "install/linux/cron-jobs-schedule.sh"
if ready "systemd-unusable-old"; then replay body_systemd_unusable_old_units; fi
case_end

case_begin "agents-dir-is-the-scripts-own-checkout" "install/linux/cron-jobs-schedule.sh"
if ready "agents-dir"; then replay body_agents_dir_is_the_scripts_own_checkout; fi
case_end

case_begin "cron-command-survives-a-quote-in-the-path" "install/linux/cron-jobs-schedule.sh"
if ready "cron-quote"; then replay body_cron_command_survives_a_quote; fi
case_end

case_begin "bad-arguments-register-nothing" "install/linux/cron-jobs-schedule.sh"
if ready "bad-arguments"; then replay body_bad_arguments; fi
case_end

# --- the node and the PATH one registration bakes when it resolves node itself ---
case_begin "baked-path-leads-with-the-node-dir" "install/linux/cron-jobs-schedule.sh"
if ready "node-path"; then replay body_baked_path_leads_with_the_node_dir; fi
case_end

case_begin "fnm-multishell-node-baked-as-the-default-alias" "install/linux/cron-jobs-schedule.sh"
if ready "node-fnm"; then replay body_fnm_multishell_node_becomes_the_default_alias; fi
case_end

case_begin "unresolvable-node-touches-no-scheduler" "install/linux/cron-jobs-schedule.sh"
if ready "node-refusal"; then replay body_unresolvable_node_touches_no_scheduler; fi
case_end

case_begin "relative-cron-jobs-node-is-refused" "install/linux/cron-jobs-schedule.sh"
if ready "node-relative"; then replay body_relative_node_is_refused; fi
case_end

case_begin "install-marker-is-not-the-scripts" "install/linux/cron-jobs-schedule.sh"
if ready "install-marker"; then replay body_install_marker_is_not_the_scripts; fi
case_end

# --- the bash it resolves and bakes after --bash ---
case_begin "bash-arg-baked-into-every-scheduler" "install/linux/cron-jobs-schedule.sh"
if ready "bash-arg"; then replay body_bash_arg_baked_into_every_scheduler; fi
case_end

case_begin "bash-path-with-a-quote-and-a-space" "install/linux/cron-jobs-schedule.sh"
if ready "bash-quote"; then replay body_bash_path_with_a_quote_and_a_space; fi
case_end

case_begin "launchd-plist-escapes-xml-specials" "install/linux/cron-jobs-schedule.sh"
if ready "bash-xml"; then replay body_launchd_plist_escapes_xml_specials; fi
case_end

case_begin "unresolvable-bash-touches-no-scheduler" "install/linux/cron-jobs-schedule.sh"
if ready "bash-refusal"; then replay body_unresolvable_bash_touches_no_scheduler; fi
case_end

case_begin "release-does-not-resolve-bash" "install/linux/cron-jobs-schedule.sh"
if ready "bash-release"; then replay body_release_does_not_resolve_bash; fi
case_end

echo "Results: $PASS passed, $FAIL failed"
[ "$FAIL" -eq 0 ]
