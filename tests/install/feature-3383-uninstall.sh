#!/usr/bin/env bash
# tests/install/feature-3383-uninstall.sh
# Tests: uninstall.sh, install/uninstall-leftovers.txt
# Tags: TL2, scope:issue-specific, installer, uninstall, scheduler, cron-jobs, change-lock
# TL3 gap (what this test does NOT catch):
# - a real launchd / systemd --user / cron unloading the job (all are PATH fakes)
# - a real `cron-jobs reconcile` holding the lock and registering again after the wait
# - whether each manual removal in the leftovers list really works
# Closest-to-action mitigation: run uninstall.sh once on each OS and compare `list` with the scheduler's own listing.
set -uo pipefail
SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"

# Interface: bash uninstall.sh [--wait-seconds <n>] (#3383 detail plan, commit 4 item 7).
ROOT="$(make_tmp)"
readonly ROOT
# holders: the pids of the processes that stand in for lock owners.
clean_up() {
  local p
  while read -r p; do
    kill "$p" 2>/dev/null
  done <"$ROOT/holders"
  rm -rf "${ROOT:?}"
}
trap clean_up EXIT
: >"$ROOT/holders"
harness_isolate "$ROOT/iso"
unset CLAUDE_CODE_SESSION_ID XDG_CONFIG_HOME
export NO_LOG=true
export TEST_FIXTURE_GROUP=feature-3383-uninstall
D=""
LIST_REL="install/uninstall-leftovers.txt"
LIST="$SCRIPT_CHECKOUT_ROOT/$LIST_REL"

# The pins, the fakes and the seeds are the registration test's.
_SHARED="$SCRIPT_CHECKOUT_ROOT/tests/install/feature-3383-cron-jobs-schedule"
source "$_SHARED/pins.sh"
source "$_SHARED/fakes.sh"
source "$_SHARED/lib.sh"
source "$SCRIPT_CHECKOUT_ROOT/tests/install/feature-3383-uninstall/cases.sh"
source "$SCRIPT_CHECKOUT_ROOT/tests/install/feature-3383-uninstall/left.sh"

there() { [ -f "$SCRIPT_CHECKOUT_ROOT/$2" ] && return 0; fail "$1" "not implemented: $2"; return 1; }

# The bodies run side by side here; each case below then reports its own body's results.
if [ -f "$UNINST" ]; then
  run_bodies body_broken_lock body_every_state_without_node body_shared_record body_owner_changes \
    body_something_is_left body_bad_calls body_repeat_and_clean_host body_owner_does_not_end body_owner_ends_in_time \
    body_owner_ends_in_the_default_wait body_nothing_is_left body_cannot_tell body_runner_at_work body_owner_already_dead body_leftovers_shown
fi

case_begin "every-state-goes-without-node" "uninstall.sh"
if there "every-state" "$UNINST_REL"; then replay body_every_state_without_node; fi
case_end

case_begin "a-clean-host-and-a-second-run" "uninstall.sh"
if there "repeat" "$UNINST_REL"; then replay body_repeat_and_clean_host; fi
case_end

case_begin "a-runner-at-work-is-not-waited-for" "uninstall.sh"
if there "runner" "$UNINST_REL"; then replay body_runner_at_work; fi
case_end

case_begin "the-lock-owner-ends-within-the-wait" "uninstall.sh"
if there "owner-ends" "$UNINST_REL"; then replay body_owner_ends_in_time; fi
case_end

case_begin "the-lock-owner-ends-within-the-default-wait" "uninstall.sh"
if there "owner-ends-default" "$UNINST_REL"; then replay body_owner_ends_in_the_default_wait; fi
case_end

case_begin "the-lock-owner-is-already-dead" "uninstall.sh"
if there "owner-dead" "$UNINST_REL"; then replay body_owner_already_dead; fi
case_end

case_begin "the-lock-owner-does-not-end" "uninstall.sh"
if there "owner-stays" "$UNINST_REL"; then replay body_owner_does_not_end; fi
case_end

case_begin "the-lock-changes-hands-or-is-released" "uninstall.sh"
if there "owner-changes" "$UNINST_REL"; then replay body_owner_changes; fi
case_end

case_begin "a-broken-lock" "uninstall.sh"
if there "broken-lock" "$UNINST_REL"; then replay body_broken_lock; fi
case_end

case_begin "something-is-left" "uninstall.sh"
if there "left" "$UNINST_REL"; then replay body_something_is_left; fi
case_end

case_begin "nothing-is-left-no-guidance" "uninstall.sh"
if there "nothing-left" "$UNINST_REL"; then replay body_nothing_is_left; fi
case_end

case_begin "what-is-left-cannot-be-read" "uninstall.sh"
if there "cannot-tell" "$UNINST_REL"; then replay body_cannot_tell; fi
case_end

case_begin "bad-arguments-and-an-unwritable-mark" "uninstall.sh"
if there "bad-calls" "$UNINST_REL"; then replay body_bad_calls; fi
case_end

case_begin "the-shared-record-names-this-pc" "uninstall.sh"
if there "shared-record" "$UNINST_REL"; then replay body_shared_record; fi
case_end

case_begin "the-leftovers-list-is-shown" "uninstall.sh"
if there "list-shown" "$UNINST_REL" && there "list-shown" "$LIST_REL"; then replay body_leftovers_shown; fi
case_end

case_begin "the-leftovers-list-covers-every-installer-step" "install/uninstall-leftovers.txt"
if there "list-covers" "$LIST_REL"; then check_leftovers_cover_every_step; fi
case_end

echo "Results: $PASS passed, $FAIL failed"
[ "$FAIL" -eq 0 ]
