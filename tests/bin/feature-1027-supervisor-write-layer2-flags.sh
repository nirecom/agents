#!/bin/bash
# tests/bin/feature-1027-supervisor-write-layer2-flags.sh
# Tests: bin/supervisor-write-alert, hooks/lib/supervisor-state-writer.js
# Tags: supervisor, em-supervisor, l2-findings, scope:issue-specific
# Tests for issue #1027 — CLI flags --mark-findings-surfaced and
# --set-alert-eligible-phase <value>.
#
# # L3 gap
# CLI exercised at L2 (real process spawn + tmpdir state). L3 would require
# a live Stop-hook firing under `claude -p`; covered by the stop-hook E2E
# suite separately.

set -u

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# shellcheck source=tests/lib/harness.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"

_ISOLATION_TMP_ROOT="$(make_tmp)"; readonly _ISOLATION_TMP_ROOT
harness_isolate "$_ISOLATION_TMP_ROOT"
trap 'rm -rf "$_ISOLATION_TMP_ROOT"' EXIT

CLI="$SCRIPT_CHECKOUT_ROOT/bin/supervisor-write-alert"
WRITER_NODE="$(np "$SCRIPT_CHECKOUT_ROOT")/hooks/lib/supervisor-state-writer.js"

# place_shown_findings <sid> — #3382: the flag is refused unless the findings text is registered and shown.
place_shown_findings() {
    mkdir -p "$WORKFLOW_STATE_DIR/$1.control"
    printf '%s' '{"draft":null,"entries":[{"id":"f1","body":"Stored findings.","registered_at":"2026-01-01T00:00:00.000Z","shown_at":"2026-01-01T00:01:00.000Z"}]}' \
        > "$WORKFLOW_STATE_DIR/$1.control/verbatim-display-session-close-findings.json"
}

# --- C1: --mark-findings-surfaced writes a non-null ISO timestamp -----------
case_begin "mark-findings-surfaced-writes-iso-timestamp" "bin/supervisor-write-alert"
run_c1() {
    local rc out
    place_shown_findings c1-sid
    run_with_timeout 10 node "$CLI" --session-id c1-sid --mark-findings-surfaced >/dev/null 2>&1
    rc=$?
    if [ "$rc" != "0" ]; then
        fail "C1: CLI returned non-zero (rc=$rc) for --mark-findings-surfaced"
        return
    fi
    out="$(run_with_timeout 10 node -e "
const w = require('$WRITER_NODE');
const st = w.readState('c1-sid');
if (!st) { process.exit(2); }
const v = st.alert.findings_surfaced_at;
if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}T/.test(v)) { process.exit(3); }
console.log('OK');
" 2>/dev/null)"
    if [ "$out" = "OK" ]; then
        pass "C1: --mark-findings-surfaced writes ISO timestamp"
    else
        fail "C1: timestamp not written / not ISO (out=$out)"
    fi
}
run_c1
case_end

# --- C2: --set-alert-eligible-phase post_final_report_window persists ----------
case_begin "eligible-phase-persists" "hooks/lib/supervisor-state-writer.js"
run_c2() {
    local rc out
    run_with_timeout 10 node "$CLI" --session-id c2-sid --set-alert-eligible-phase post_final_report_window >/dev/null 2>&1
    rc=$?
    if [ "$rc" != "0" ]; then
        fail "C2: CLI returned non-zero (rc=$rc)"
        return
    fi
    out="$(run_with_timeout 10 node -e "
const w = require('$WRITER_NODE');
const st = w.readState('c2-sid');
if (!st) { process.exit(2); }
if (st.alert.alert_eligible_phase !== 'post_final_report_window') { process.exit(3); }
console.log('OK');
" 2>/dev/null)"
    if [ "$out" = "OK" ]; then
        pass "C2: --set-alert-eligible-phase post_final_report_window persists"
    else
        fail "C2: alert_eligible_phase not persisted (out=$out)"
    fi
}
run_c2
case_end

# --- C3: --set-alert-eligible-phase null clears the field ----------------------
case_begin "eligible-phase-null-clears" "hooks/lib/supervisor-state-writer.js"
run_c3() {
    local rc out
    run_with_timeout 10 node "$CLI" --session-id c3-sid --set-alert-eligible-phase post_final_report_window >/dev/null 2>&1
    run_with_timeout 10 node "$CLI" --session-id c3-sid --set-alert-eligible-phase null >/dev/null 2>&1
    rc=$?
    if [ "$rc" != "0" ]; then
        fail "C3: second CLI call returned non-zero (rc=$rc)"
        return
    fi
    out="$(run_with_timeout 10 node -e "
const w = require('$WRITER_NODE');
const st = w.readState('c3-sid');
if (!st) { process.exit(2); }
if (st.alert.alert_eligible_phase !== null) { process.exit(3); }
console.log('OK');
" 2>/dev/null)"
    if [ "$out" = "OK" ]; then
        pass "C3: --set-alert-eligible-phase null clears the field"
    else
        fail "C3: alert_eligible_phase not cleared (out=$out)"
    fi
}
run_c3
case_end

# --- C4: invalid value -> exit 1 with usage on stderr -----------------------
case_begin "eligible-phase-invalid-value-refused" "bin/supervisor-write-alert"
run_c4() {
    local rc err
    err="$(run_with_timeout 10 node "$CLI" --session-id c4-sid --set-alert-eligible-phase normal_run 2>&1 >/dev/null)"
    rc=$?
    if [ "$rc" != "0" ] && echo "$err" | grep -q -- "--set-alert-eligible-phase must be one of"; then
        pass "C4: invalid --set-alert-eligible-phase value -> exit non-zero + usage/error on stderr"
    else
        fail "C4: expected non-zero exit + usage (rc=$rc, err=$err)"
    fi
}
run_c4
case_end

# --- C5: --mark-findings-surfaced combined with --set-alert-phase done ----------
case_begin "mark-findings-surfaced-with-phase-done" "bin/supervisor-write-alert"
run_c5() {
    local rc out
    place_shown_findings c5-sid
    run_with_timeout 10 node "$CLI" --session-id c5-sid --mark-findings-surfaced --set-alert-phase done >/dev/null 2>&1
    rc=$?
    if [ "$rc" != "0" ]; then
        fail "C5: combined invocation returned non-zero (rc=$rc)"
        return
    fi
    out="$(run_with_timeout 10 node -e "
const w = require('$WRITER_NODE');
const st = w.readState('c5-sid');
if (!st) { process.exit(2); }
if (typeof st.alert.findings_surfaced_at !== 'string') { process.exit(3); }
if (st.alert.alert_phase !== 'done') { process.exit(4); }
console.log('OK');
" 2>/dev/null)"
    if [ "$out" = "OK" ]; then
        pass "C5: --mark-findings-surfaced + --set-alert-phase done both apply"
    else
        fail "C5: combined effects not applied (out=$out)"
    fi
}
run_c5
case_end

# --- C6: missing --session-id -> exit non-zero with usage on stderr ---------
case_begin "missing-session-id-refused" "bin/supervisor-write-alert"
run_c6() {
    local rc err
    err="$(run_with_timeout 10 node "$CLI" --mark-findings-surfaced 2>&1 >/dev/null)"
    rc=$?
    if [ "$rc" != "0" ] && echo "$err" | grep -qi "session-id\|usage"; then
        pass "C6: missing --session-id -> exit non-zero + usage/error on stderr"
    else
        fail "C6: expected non-zero exit + usage when --session-id absent (rc=$rc, err=$err)"
    fi
}
run_c6
case_end

echo ""
echo "Results: $PASS passed, $FAIL failed, $SKIP skipped"
[ "$FAIL" -gt 0 ] && exit 1
exit 0
