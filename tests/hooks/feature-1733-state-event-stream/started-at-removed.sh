#!/usr/bin/env bash
# tests/hooks/feature-1733-state-event-stream/started-at-removed.sh
# Tests: hooks/workflow-state/state-io/core.js, hooks/workflow-state/state-io/events.js, hooks/workflow-state/step-timestamps.js
# Tags: workflow-state, event-stream, started-at, removal, config-toggle, scope:issue-specific, pwsh-not-required, TL2
#
# #1733 deletes `started_at` + RECORD_STEP_TIMESTAMPS (event `at` values replace them).
# Migration cases cannot prove that: every case here writes NEW state with the toggle
# set and asserts absence in the events, in `current`, and in the file's bytes.
#
# TL3 gap: no real .env sets the toggle (process env only, as load-env surfaces it);
# see bin/check-verification-gate.sh category: hook-registration.

[ "${TEST_FIXTURE_GROUP:-}" = "feature-1733-state-event-stream" ] || { echo "run through the feature-1733-state-event-stream entry" >&2; exit 1; }
SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
CASE_TAG="noSA"
# shellcheck source=tests/hooks/feature-1733-state-event-stream/common.sh
source "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/common.sh"

# Common body: mark one step twice (the transition that used to mint started_at), then
# report every surface the field could hide on.
SA_JS='
S.markStep(sid, "run_tests", "in_progress");
sleep(5);
S.markStep(sid, "run_tests", "complete");
const disk = rd();
const inEvents = disk.events.filter((e) => Object.prototype.hasOwnProperty.call(e, "started_at")).length;
const inCurrent = Object.keys(disk.current.steps || {}).filter(
  (s) => Object.prototype.hasOwnProperty.call(disk.current.steps[s], "started_at")).length;
const inBytes = raw().indexOf("started_at") !== -1;
console.log([
  "events_with_field=" + inEvents,
  "current_with_field=" + inCurrent,
  "in_bytes=" + inBytes,
  "status=" + disk.current.steps.run_tests.status,
].join(" "));
'
SA_WANT="events_with_field=0 current_with_field=0 in_bytes=false status=complete"

echo "== T1: RECORD_STEP_TIMESTAMPS=on -> the toggle is dead, no started_at anywhere =="
if run_case "T1/toggle-on"; then
    next_sid
    nodejs_env "RECORD_STEP_TIMESTAMPS=on" "$SID" "$PRE$SA_JS"
    assert_eq "T1/toggle-on" "$SA_WANT" "$NODE_OUT"
fi

echo "== T2: RECORD_STEP_TIMESTAMPS=off -> same result (the two branches have merged) =="
if run_case "T2/toggle-off"; then
    next_sid
    nodejs_env "RECORD_STEP_TIMESTAMPS=off" "$SID" "$PRE$SA_JS"
    assert_eq "T2/toggle-off" "$SA_WANT" "$NODE_OUT"
fi

echo "== T3: toggle unset -> same result =="
if run_case "T3/toggle-unset"; then
    next_sid
    nodejs "$SID" "$PRE$SA_JS"
    assert_eq "T3/toggle-unset" "$SA_WANT" "$NODE_OUT"
fi

echo "== T4: a garbage toggle value cannot resurrect the field =="
if run_case "T4/toggle-garbage"; then
    next_sid
    nodejs_env "RECORD_STEP_TIMESTAMPS=yes-please" "$SID" "$PRE$SA_JS"
    assert_eq "T4/toggle-garbage" "$SA_WANT" "$NODE_OUT"
fi

echo "== T5: a caller that explicitly supplies started_at cannot get it persisted =="
if run_case "T5/caller-supplied-started-at"; then
    next_sid
    # extraFields is caller-supplied, so this is the one route by which the field could
    # survive the deletion of the toggle: an old call site (or a stale hook on disk during
    # a partial deploy) still passing started_at through markStep.
    nodejs_env "RECORD_STEP_TIMESTAMPS=on" "$SID" "$PRE"'
let threw = "-";
try {
  S.markStep(sid, "run_tests", "in_progress", { started_at: "2020-01-01T00:00:00.000Z" });
} catch (e) { threw = e.name; }
// Either outcome is acceptable for the CALL (refuse, or accept-and-drop); what is not
// acceptable is the value reaching the file.
const disk = rd();
const anyEvent = disk.events.some((e) => Object.prototype.hasOwnProperty.call(e, "started_at")
  || (e.kind === "step_annotation" && e.key === "started_at"));
console.log([
  "event_carries=" + anyEvent,
  "in_bytes=" + (raw().indexOf("started_at") !== -1),
  "in_bytes_2020=" + (raw().indexOf("2020-01-01") !== -1),
  "threw=" + threw,
].join(" "));
'
    if printf '%s' "$NODE_OUT" | grep -q "^event_carries=false in_bytes=false in_bytes_2020=false threw="; then
        pass "T5/caller-supplied-started-at"
    else
        fail "T5/caller-supplied-started-at" "$NODE_OUT"
    fi
fi

echo "== T6: the toggle's implementation is gone from the code base, not just unused =="
if run_case "T6/module-and-export-removed"; then
    # A left-behind module is a live re-entry point: any hook that still requires it keeps
    # writing a field the schema no longer allows, and the allowlist would reject the write
    # at runtime rather than at review time.
    T6_MOD="present"
    [ -f "$SCRIPT_CHECKOUT_ROOT/hooks/workflow-state/step-timestamps.js" ] || T6_MOD="absent"
    T6_EXPORT="present"
    exports_have "./hooks/workflow-state/state-io" "recordStepTimestampsEnabled" || T6_EXPORT="absent"
    T6_REFS="$(cd "$SCRIPT_CHECKOUT_ROOT" && grep -rl "step-timestamps\|recordStepTimestampsEnabled\|applyStartedAt" \
        hooks bin skills 2>/dev/null | wc -l | tr -d ' ')"
    assert_eq "T6/module-removed" "absent" "$T6_MOD"
    assert_eq "T6/barrel-export-removed" "absent" "$T6_EXPORT"
    assert_eq "T6/no-remaining-references" "0" "$T6_REFS"
fi

finish "started-at-removed"
