#!/usr/bin/env bash
# tests/hooks/feature-1794-stop-guard-exemptions.sh
# Tests: hooks/stop-premature-stop-guard.js, hooks/supervisor-guard.js, hooks/supervisor-guard/detect.js, hooks/lib/stop-exemption-policy.js, hooks/lib/session-markers.js, hooks/lib/sentinel-patterns.js, hooks/workflow-state/lifecycle.js, hooks/workflow-state/state-io/zombie-cleanup.js, hooks/workflow-mark/enforce-override-handlers.js, bin/workflow/lib/next-step/verdict.js, hooks/session-start.js, hooks/workflow-state/state-io/events.js, hooks/workflow-state/effective-state.js, settings.json, hooks/user-prompt-submit-mechanism-check.js
# Tags: stop-hook, supervisor-guard, exemption, session-marker, session-inherit, provenance, regression-1794, prompt-notify, regression-2169, scope:issue-specific, pwsh-not-required, TL1, TL2, test-lang-exception:e2e

# Issues #1794 (isWorkflowStarted + C4_EXEMPTIONS/C2 pre-workflow-init gate), #1665 (background-work marker removal, replaced by state-derived write-code-in-flight), and #2169 (the promptNotify column) — the Stop-guard exemption layer. X/T/Z are TL2 real hook/next-step runs; M/N is TL1 plus a TL2 cross-check of EXEMPTION_MATRIX; Z1 is the marker-suffix sweep-containment/resilience row; I1-I14 are the #1794 session-inheritance adoption regression (real session-start.js against a upstream state + transcript), with I4/I7/I12 as over-suppression guards (I8 lives in feature-3380-session-start-followup-state.js) and I10/I10b/I11/I13/I14 as the TL1 predicate and idempotency tables.
# Split for per-file test time: this file runs X/T/Z and N; M runs in feature-1794-stop-guard-exemptions-policy-matrix.sh, the I cases in -inherited-adoption.sh and -inherited-robustness.sh.

# TL3 gap: real Claude Code Stop/PostToolUse/SessionStart/UserPromptSubmit hook wiring and a real stop_hook_active auto-resume round trip are not exercised here. Closest-to-action mitigation: WORKFLOW_USER_VERIFIED preflight, bin/check-verification-gate.sh category: hook-registration

set -u

# isolation (#2512): pin state and plans dirs once for this file
_ISOLATION_TMP_ROOT="$(mktemp -d)"; readonly _ISOLATION_TMP_ROOT
mkdir -p "$_ISOLATION_TMP_ROOT/workflow-state" "$_ISOLATION_TMP_ROOT/plans"
export WORKFLOW_STATE_DIR="$_ISOLATION_TMP_ROOT/workflow-state" WORKFLOW_PLANS_DIR="$_ISOLATION_TMP_ROOT/plans"
trap 'rm -rf "$_ISOLATION_TMP_ROOT"' EXIT

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
if command -v cygpath >/dev/null 2>&1; then
    _SCRIPT_CHECKOUT_ROOT_NODE="$(cygpath -m "$SCRIPT_CHECKOUT_ROOT")"
else
    _SCRIPT_CHECKOUT_ROOT_NODE="$SCRIPT_CHECKOUT_ROOT"
fi
RWT="$SCRIPT_CHECKOUT_ROOT/bin/run-with-timeout.sh"
CASE_DIR="$SCRIPT_CHECKOUT_ROOT/tests/hooks/feature-1794-stop-guard-exemptions"
export TEST_FIXTURE_GROUP=feature-1794-stop-guard-exemptions

# The harness supplies the case markers below; the local fail() adds its per-case FAIL record.
# shellcheck source=tests/lib/harness.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"
PASS=0; FAIL=0; SKIP=0
pass() { echo "PASS: $1"; PASS=$((PASS + 1)); }
fail() { echo "FAIL: $1"; FAIL=$((FAIL + 1)); _harness_detail_record "$1"; _harness_case_failed; }
skip() { echo "SKIP: $1"; SKIP=$((SKIP + 1)); }

# shellcheck source=/dev/null
. "$CASE_DIR/helpers.sh"
# shellcheck source=/dev/null
. "$CASE_DIR/x-lifecycle.sh"
# shellcheck source=/dev/null
. "$CASE_DIR/n-prompt-notify-matrix.sh"

# Sourced-fragment sanity gate. `.` on a path that does not exist, or a fragment
# that dies half-way through (syntax error in a later function, a helper renamed
# on one side of a split), leaves SOME functions defined and the rest missing —
# and with `set -u` alone a case body calling a missing function just prints a
# "command not found" line to stderr and carries on, which a grep-based
# assertion can silently read as a pass. Verify every helper and every case
# entrypoint is actually defined BEFORE a single case runs, and abort loudly.
require_defined() {
    local missing="" fn
    for fn in "$@"; do
        declare -f "$fn" >/dev/null 2>&1 || missing="$missing $fn"
    done
    if [ -n "$missing" ]; then
        echo "FATAL: partial source — these functions are not defined:$missing" >&2
        echo "       (check the '. \$CASE_DIR/...' lines above and each fragment's syntax)" >&2
        echo ""
        echo "Results: 0 passed, 1 failed, 0 skipped"
        exit 1
    fi
}
require_defined \
    pass fail skip f1794_assert_eq \
    make_tmp node_path seed_started seed_preinit seed_raw_state seed_corrupt_state \
    seed_sup_armed seed_sup_error seed_write_code_in_flight seed_pause_marker age_file \
    run_c4 run_c2 run_mark run_next_step hostile_sid_probe no_new_finding \
    run_X1 run_X2 run_X3 run_X4 run_X5 run_X6 run_X7 run_T17 run_T18 run_Z1 \
    run_N1 run_N2 run_N3

# X1-X7 + T17/T18 — isWorkflowStarted and the C4/C2 restructuring
case_begin "x1-is-workflow-started-truth-table" "hooks/workflow-state/lifecycle.js"
run_X1
case_end
case_begin "x2-barrel-reexports-is-workflow-started" "hooks/workflow-state/lifecycle.js"
run_X2
case_end
case_begin "x3-c2-fail-open-missing-state-dir" "hooks/supervisor-guard.js"
run_X3
case_end
case_begin "x4-c2-pre-init-severity-error-blocks" "hooks/supervisor-guard.js"
run_X4
case_end
case_begin "x5-c2-pre-init-armed-alert-silent" "hooks/supervisor-guard.js"
run_X5
case_end
case_begin "x6-c2-started-armed-alert-blocks" "hooks/supervisor-guard.js"
run_X6
case_end
case_begin "x7-c2-spawned-child-stderr-empty" "hooks/supervisor-guard.js"
run_X7
case_end
case_begin "t17-c4-blocks-after-workflow-init" "hooks/stop-premature-stop-guard.js"
run_T17
case_end
case_begin "t18-c4-pre-init-records-no-finding" "hooks/stop-premature-stop-guard.js"
run_T18
case_end
case_begin "z1-zombie-sweep-marker-family" "hooks/workflow-state/state-io/zombie-cleanup.js"
run_Z1
case_end

# N1-N3 — the promptNotify column (#2169) cross-checked against
# hooks/user-prompt-submit-mechanism-check.js
case_begin "n1-prompt-notify-ids-match-hook" "hooks/user-prompt-submit-mechanism-check.js"
run_N1
case_end
case_begin "n2-is-prompt-notify-exempt-table" "hooks/user-prompt-submit-mechanism-check.js"
run_N2
case_end
case_begin "n3-prompt-notify-deps-failure-fail-open" "hooks/user-prompt-submit-mechanism-check.js"
run_N3
case_end

echo "Results: $PASS passed, $FAIL failed, $SKIP skipped"
[ "$FAIL" -gt 0 ] && exit 1
exit 0
