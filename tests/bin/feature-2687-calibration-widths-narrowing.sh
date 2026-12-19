#!/usr/bin/env bash
# tests/bin/feature-2687-calibration-widths-narrowing.sh
# Tests: bin/calibrate-test-parallelism/sample.sh
# Tags: TL2, scope:issue-specific, calibrator, parallel, cpu-count
# Serial: each case runs the calibrator end to end against a stub measurer
# #2687 stage 5 CPU8 automatic narrowing by the candidate count (part of feature-2687-calibration-widths.sh).
# TL3 gap (what this test does NOT catch):
# - real Windows PowerShell counters and real external load during a real calibration run
# - real nproc / getconf / NUMBER_OF_PROCESSORS on each host OS; every count here is a shim
# Mitigation: WORKFLOW_USER_VERIFIED preflight calibration on this host.

set -uo pipefail

AGENTS_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# shellcheck source=../lib/harness.sh
source "$AGENTS_ROOT/tests/lib/harness.sh"
# shellcheck source=../tests/feature-1832-run-all-parallel/_cal-fixture.sh
. "$AGENTS_ROOT/tests/tests/feature-1832-run-all-parallel/_cal-fixture.sh"
cf_init
# Top-level pins (cf_init pinned the same values inside a function; repeat them here).
export WORKFLOW_STATE_DIR="$CF_T/workflow"
export WORKFLOW_PLANS_DIR="$CF_T/plans"
unset CLAUDE_CODE_SESSION_ID
GROUP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/feature-2687-calibration-widths"
# shellcheck source=feature-2687-calibration-widths/_entry.sh
. "$GROUP_DIR/_entry.sh"

# ── CPU8 automatic narrowing ────────────────────────────────────────────────
case_begin "calibration-narrowing" "bin/calibrate-test-parallelism/sample.sh"
corpus 20 20 6
st="$(cf_stub "4:9000 6:6000 8:4500 12:3000")"; : > "$st/noseg"
cf_run "$SK" "$RK" "$st" --repeat 3 --warmup 0
ck "CPU8 40 candidates, 20 CPUs: calibration succeeds after narrowing" "0" "$CF_RC"
ck_has "CPU8 the narrowing line names the reason" "calibrate: widths narrowed from 20 to 12 (candidates)"
ck "CPU8 max_width_measured=12" "12" "$(conf_value "$RK" max_width_measured)"
ck "CPU8 width_limit=candidates" "candidates" "$(conf_value "$RK" width_limit)"
ck "CPU8 no run at a dropped width" "" "$(awk '$3 > 12' "$st/calls.log" 2>/dev/null)"
ck_has "CPU8 knee at the narrowed top: the corpus hint" "the corpus supported widths up to 12"
ck_lacks "CPU8 narrowed knee: no manual --widths advice" "rerun with a wider --widths"
SK40="$SK"; RK40="$RK"

corpus 5 5 6
st="$(cf_stub)"; : > "$st/noseg"
cf_run "$SK" "$RK" "$st" --repeat 3 --warmup 0
ck "CPU8 10 candidates: too-few-candidates even at one width" "0" "$(cf_inconclusive too-few-candidates; echo $?)"
ck_has "CPU8 the inconclusive message says how far it narrowed" "narrowed from 20 to 4"
ck "CPU8 too-few-candidates writes no record" "absent" "$([ -e "$RK/parallelism.conf" ] && echo present || echo absent)"

st="$(cf_stub)"; : > "$st/noseg"; rm -f "$RK40/parallelism.conf"
cf_run "$SK40" "$RK40" "$st" --repeat 3 --warmup 0 --widths "4 6 8 12 16 20"
ck "CPU8 explicit --widths is never narrowed: too-few-candidates" "0" "$(cf_inconclusive too-few-candidates; echo $?)"
ck_lacks "CPU8 explicit --widths: no narrowing line" "narrowed"
case_end

entry_results
