#!/usr/bin/env bash
# a-aggregation.sh — install.sh's final report: Failed list, exit code, cron jobs status line (#2007 C1-C6).
# Tests: install.sh
# Tags: TL2, installer, step-aggregation, fail-safe, scope:issue-specific, pwsh-not-required
set -uo pipefail
_A_AGGREGATION_SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
. "$_A_AGGREGATION_SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"
# shellcheck source=./_lib.sh
. "$(dirname "${BASH_SOURCE[0]}")/_lib.sh"

case_begin "optional-step-failure-continues-and-aggregates" "install.sh"
SB="$(make_sandbox c1)"
printf '1' >"$SB/rc/pwsh"
run_install "$SB"
ck "C1: harness: every step stub exists (no exit 127)" "no" "$(grep -q 'No such file\|command not found' "$SB/out" && echo yes || echo no)"
ck "C1: install.sh exits 1 when one optional step fails" "1" "$(cat "$SB/rc.txt")"
ck "C1: codegraph still runs after the pwsh failure" "yes" "$(called "$SB" codegraph)"
ck "C1: RTK still runs after the pwsh failure" "yes" "$(called "$SB" rtk)"
ck "C1: cron-jobs still runs after the pwsh failure" "yes" "$(called "$SB" cron-jobs)"
ck_out "C1: Failed heading counts one step" "$SB" yes "=== Failed (1 step(s)) ==="
ck "C1: the pwsh step is listed under Failed" "yes" "$(failed_list_has "$SB" "$PWSH_HEADING")"
ck "C1: the re-run hint follows the Failed heading" "yes" "$(line_after "$SB" "=== Failed (" "$RERUN_HINT")"
ck_out "C1: cron jobs schedule reported as ran" "$SB" yes "Cron jobs schedule: ran"
ck "C1: exactly one cron jobs status line" "1" "$(cron_lines "$SB")"
ck_out "C1: no 'not run' cron jobs line on a run that reached the step" "$SB" no "Cron jobs schedule: not run"
ck_out "C1: Done is not printed on a failed run" "$SB" no "=== Done ==="
ck "C1: the cron jobs line precedes the Failed heading" "yes" "$(line_after "$SB" "Cron jobs schedule:" "=== Failed (")"
case_end

case_begin "all-steps-succeed" "install.sh"
SB="$(make_sandbox c2)"
run_install "$SB"
ck "C2: install.sh exits 0 when every step succeeds" "0" "$(cat "$SB/rc.txt")"
ck_out "C2: Done is printed" "$SB" yes "=== Done ==="
ck_out "C2: cron jobs schedule reported as ran" "$SB" yes "Cron jobs schedule: ran"
ck "C2: exactly one cron jobs status line" "1" "$(cron_lines "$SB")"
ck_out "C2: no 'not run' cron jobs line" "$SB" no "Cron jobs schedule: not run"
ck_out "C2: no Failed heading" "$SB" no "=== Failed ("
ck_out "C2: no re-run hint on a clean run" "$SB" no "$RERUN_HINT"
ck "C2: the cron jobs line precedes Done" "yes" "$(line_after "$SB" "Cron jobs schedule:" "=== Done ===")"
ck "C2: restart guidance printed exactly once on a clean run" "1" "$(grep -c 'Restart your shell or run: source' "$SB/out")"
case_end

case_begin "required-step-failure-stops-and-reports-cron-jobs" "install.sh"
SB="$(make_sandbox c3)"
printf '1' >"$SB/rc/npm"
run_install "$SB"
RC="$(cat "$SB/rc.txt")"
if [ "$RC" != "0" ]; then pass "C3: a required step failure exits non-zero (rc=$RC)"; else fail "C3: a required step failure exits non-zero" "rc=0"; fi
ck "C3: install.sh stops before codex" "no" "$(called "$SB" codex)"
ck "C3: install.sh stops before the cron jobs step" "no" "$(called "$SB" cron-jobs)"
ck_out "C3: cron jobs schedule reported as not run" "$SB" yes "Cron jobs schedule: not run"
ck "C3: exactly one cron jobs status line" "1" "$(cron_lines "$SB")"
ck_out "C3: Done is not printed" "$SB" no "=== Done ==="
case_end

case_begin "cron-jobs-step-failure-reported" "install.sh"
SB="$(make_sandbox c4)"
printf '1' >"$SB/rc/cron-jobs"
run_install "$SB"
ck "C4: install.sh exits 1 when the cron jobs step fails" "1" "$(cat "$SB/rc.txt")"
ck_out "C4: cron jobs schedule reported as failed" "$SB" yes "Cron jobs schedule: failed"
ck "C4: exactly one cron jobs status line" "1" "$(cron_lines "$SB")"
ck "C4: the cron jobs step is listed under Failed" "yes" "$(failed_list_has "$SB" "$CRON_HEADING")"
case_end

case_begin "restart-guidance-on-failed-run" "install.sh"
SB="$(make_sandbox c5)"
printf '1' >"$SB/rc/shellcheck"
run_install "$SB"
ck "C5: fixture: the fresh .bashrc got the profile sourcing block" "yes" "$(grep -qF 'BEGIN agents profile sourcing' "$SB/home/.bashrc" 2>/dev/null && echo yes || echo no)"
ck_out "C5: Failed heading printed" "$SB" yes "=== Failed (1 step(s)) ==="
ck_out "C5: restart guidance still printed on a failed run" "$SB" yes "Restart your shell or run: source"
case_end

case_begin "failure-line-carries-exit-code" "install.sh"
SB="$(make_sandbox c6)"
printf '2' >"$SB/rc/jq"
run_install "$SB"
ck "C6: install.sh exits 1 (not the step's own code)" "1" "$(cat "$SB/rc.txt")"
ck "C6: the failure line names the step and exit code 2" "yes" "$(grep -qE 'Installing jq.* failed \(exit code: 2\)' "$SB/out" && echo yes || echo no)"
ck "C6: later steps still run after a non-1 exit code" "yes" "$(called "$SB" cron-jobs)"
case_end

case_begin "two-failures-listed-in-order" "install.sh"
SB="$(make_sandbox m2)"
printf '1' >"$SB/rc/pwsh"
printf '1' >"$SB/rc/codegraph"
run_install "$SB"
ck "M2: install.sh exits 1 when two optional steps fail" "1" "$(cat "$SB/rc.txt")"
ck_out "M2: Failed heading counts two steps" "$SB" yes "=== Failed (2 step(s)) ==="
ck "M2: both steps listed in execution order" "$PWSH_HEADING|$CODEGRAPH_HEADING|" "$(failed_list "$SB")"
ck "M2: the cron jobs step still runs" "yes" "$(called "$SB" cron-jobs)"
case_end

echo "Results: $PASS passed, $FAIL failed"
[ "$FAIL" -eq 0 ]
