#!/usr/bin/env bash
# tests/install/feature-3383-cron-jobs-schedule.sh
# Tests: install/linux/cron-jobs-schedule.sh, install/linux/cron-jobs-schedule/launchd.sh, install/linux/cron-jobs-schedule/systemd.sh, install/linux/cron-jobs-schedule/crontab.sh, install/linux/cron-jobs-schedule/common.sh
# Tags: TL2, scope:issue-specific, installer, scheduler, cron-jobs, migration, install-marker, uninstall
# TL3 gap (what this test does NOT catch):
# - a real launchd / systemd --user / cron loading, firing and unloading the job (all are PATH fakes)
# - a macOS release whose `launchctl print` or `print-disabled` text differs from the fake's
# - the job being killed by the scheduler when its own timer is removed
# - a real uninstall.sh and a real nightly run crossing on one host
# Closest-to-action mitigation: run the installer, then uninstall.sh while a job runs, once on each OS; compare `list` with the scheduler's own listing.
set -uo pipefail
SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"

# Interface: bash install/linux/cron-jobs-schedule.sh list | register | release (#3383 detail plan, the registration script), and
# the uninstalled mark against `register`. `--keep` takes "<scheduler>:<name>", as `list` prints it.
# Case bodies live in the sibling fragment dir; this file keeps the pins and its case markers.
ROOT="$(make_tmp)"
readonly ROOT
trap 'rm -rf "$ROOT"' EXIT
harness_isolate "$ROOT/iso"
unset CLAUDE_CODE_SESSION_ID XDG_CONFIG_HOME
export NO_LOG=true
export TEST_FIXTURE_GROUP=feature-3383-cron-jobs-schedule
D=""

_SUBDIR="$SCRIPT_CHECKOUT_ROOT/tests/install/feature-3383-cron-jobs-schedule"
source "$_SUBDIR/pins.sh"
source "$_SUBDIR/fakes.sh"
source "$_SUBDIR/lib.sh"
source "$_SUBDIR/list.sh"
source "$_SUBDIR/register.sh"
source "$_SUBDIR/release.sh"
source "$_SUBDIR/mark.sh"

# The bodies run side by side here; each case below then reports its own body's results.
if [ -f "$SCHED" ]; then
  run_bodies body_release_judged_by_what_is_left body_release_own_timer_last body_release_keep \
    body_register_failure body_mark_during_register body_mark_with_failed_register body_bad_arguments \
    body_release_systemd_every_state body_release_systemd_odd_states body_release_keep_systemd body_release_keep_crontab \
    body_release_keep_systemd_own body_release_keep_crontab_own body_release_crontab \
    body_register_leaves_the_others body_register_systemd body_mark_before_register \
    body_register_crontab body_register_launchd body_register_systemd_over_every_state body_register_launchd_swaps_sides \
    body_release_launchd_every_state body_release_keep_bad_values body_release_cannot_tell body_release_launchd_loaded_without_plist \
    body_register_launchd_lifts_the_disabled_mark body_list_launchd_unknown_definition body_list_launchd_states \
    body_list_systemd_states body_list_crontab_states body_list_empty_host body_list_systemd_unreachable \
    body_list_launchd_cannot_tell body_list_crontab_cannot_read body_register_unreadable_crontab body_mark_after_the_caller_died
fi

case_begin "list-empty-host" "install/linux/cron-jobs-schedule.sh"
if ready "list-empty"; then replay body_list_empty_host; fi
case_end

case_begin "list-launchd-states" "install/linux/cron-jobs-schedule/launchd.sh"
if ready "list-launchd"; then replay body_list_launchd_states; fi
case_end

case_begin "list-launchd-unknown-definition" "install/linux/cron-jobs-schedule/launchd.sh"
if ready "list-launchd-unknown"; then replay body_list_launchd_unknown_definition; fi
case_end

case_begin "list-launchd-cannot-tell" "install/linux/cron-jobs-schedule/launchd.sh"
if ready "list-launchd-denied"; then replay body_list_launchd_cannot_tell; fi
case_end

case_begin "list-systemd-states" "install/linux/cron-jobs-schedule/systemd.sh"
if ready "list-systemd"; then replay body_list_systemd_states; fi
case_end

case_begin "list-systemd-unreachable" "install/linux/cron-jobs-schedule/systemd.sh"
if ready "list-systemd-down"; then replay body_list_systemd_unreachable; fi
case_end

case_begin "list-crontab-states" "install/linux/cron-jobs-schedule/crontab.sh"
if ready "list-crontab"; then replay body_list_crontab_states; fi
case_end

case_begin "list-crontab-cannot-read" "install/linux/cron-jobs-schedule/crontab.sh"
if ready "list-crontab-denied"; then replay body_list_crontab_cannot_read; fi
case_end

case_begin "register-launchd" "install/linux/cron-jobs-schedule/launchd.sh"
if ready "register-launchd"; then replay body_register_launchd; fi
case_end

case_begin "register-launchd-swaps-sides" "install/linux/cron-jobs-schedule/launchd.sh"
if ready "register-swap"; then replay body_register_launchd_swaps_sides; fi
case_end

case_begin "register-launchd-lifts-the-disabled-mark" "install/linux/cron-jobs-schedule/launchd.sh"
if ready "register-marked"; then replay body_register_launchd_lifts_the_disabled_mark; fi
case_end

case_begin "register-systemd" "install/linux/cron-jobs-schedule/systemd.sh"
if ready "register-systemd"; then replay body_register_systemd; fi
case_end

case_begin "register-systemd-over-every-state" "install/linux/cron-jobs-schedule/systemd.sh"
if ready "register-systemd-states"; then replay body_register_systemd_over_every_state; fi
case_end

case_begin "register-crontab" "install/linux/cron-jobs-schedule/crontab.sh"
if ready "register-crontab"; then replay body_register_crontab; fi
case_end

case_begin "register-leaves-the-others" "install/linux/cron-jobs-schedule.sh"
if ready "register-others"; then replay body_register_leaves_the_others; fi
case_end

case_begin "register-failure" "install/linux/cron-jobs-schedule.sh"
if ready "register-failure"; then replay body_register_failure; fi
case_end

case_begin "register-unreadable-crontab" "install/linux/cron-jobs-schedule/crontab.sh"
if ready "register-cron-denied"; then replay body_register_unreadable_crontab; fi
case_end

case_begin "bad-arguments" "install/linux/cron-jobs-schedule.sh"
if ready "bad-arguments"; then replay body_bad_arguments; fi
case_end

# --- release ---
case_begin "release-launchd-every-state" "install/linux/cron-jobs-schedule/launchd.sh"
if ready "release-launchd"; then replay body_release_launchd_every_state; fi
case_end

case_begin "release-launchd-loaded-without-plist" "install/linux/cron-jobs-schedule/launchd.sh"
if ready "release-no-plist"; then replay body_release_launchd_loaded_without_plist; fi
case_end

case_begin "release-systemd-every-state" "install/linux/cron-jobs-schedule/systemd.sh"
if ready "release-systemd"; then replay body_release_systemd_every_state; replay body_release_systemd_odd_states; fi
case_end

case_begin "release-crontab" "install/linux/cron-jobs-schedule/crontab.sh"
if ready "release-crontab"; then replay body_release_crontab; fi
case_end

case_begin "release-judged-by-what-is-left" "install/linux/cron-jobs-schedule/common.sh"
if ready "release-left"; then replay body_release_judged_by_what_is_left; fi
case_end

case_begin "release-cannot-tell" "install/linux/cron-jobs-schedule/common.sh"
if ready "release-denied"; then replay body_release_cannot_tell; fi
case_end

case_begin "release-keep" "install/linux/cron-jobs-schedule.sh"
if ready "release-keep"; then replay body_release_keep; fi
case_end

case_begin "release-keep-one-scheduler" "install/linux/cron-jobs-schedule.sh"
if ready "release-keep-one"; then
  replay body_release_keep_systemd; replay body_release_keep_crontab
  replay body_release_keep_systemd_own; replay body_release_keep_crontab_own
fi
case_end

case_begin "release-keep-bad-values" "install/linux/cron-jobs-schedule.sh"
if ready "release-keep-bad"; then replay body_release_keep_bad_values; fi
case_end

case_begin "release-own-timer-last" "install/linux/cron-jobs-schedule.sh"
if ready "release-own"; then replay body_release_own_timer_last; fi
case_end

# --- the uninstalled mark: written before `register`, during it, and after its caller died ---
case_begin "mark-before-register" "install/linux/cron-jobs-schedule/common.sh"
if ready "mark-before"; then replay body_mark_before_register; fi
case_end

case_begin "mark-during-register" "install/linux/cron-jobs-schedule.sh"
if ready "mark-during"; then replay body_mark_during_register; fi
case_end

case_begin "mark-with-a-failed-register" "install/linux/cron-jobs-schedule/common.sh"
if ready "mark-failed"; then replay body_mark_with_failed_register; fi
case_end

case_begin "mark-after-the-caller-died" "install/linux/cron-jobs-schedule/common.sh"
if ready "mark-orphan"; then replay body_mark_after_the_caller_died; fi
case_end

echo "Results: $PASS passed, $FAIL failed"
[ "$FAIL" -eq 0 ]
