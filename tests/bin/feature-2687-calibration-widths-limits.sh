#!/usr/bin/env bash
# tests/bin/feature-2687-calibration-widths-limits.sh
# Tests: bin/calibrate-test-parallelism/sample.sh, bin/calibrate-test-parallelism/aggregate.sh
# Tags: TL2, scope:issue-specific, calibrator, parallel, cpu-count
# Serial: each case runs the calibrator end to end against a stub measurer
# #2687 stage 5: narrowing by the time limit and the sample rule, and the schema-4 record of an explicit --widths run (part of feature-2687-calibration-widths.sh).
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

# ── CPU8 narrowing by the time limit and by the sample rule ─────────────────
case_begin "calibration-narrowing-limits" "bin/calibrate-test-parallelism/sample.sh"
# 75 x 30 s, one pass: widths to 20 estimate 1329 s, to 16 990 s, to 12 675 s against 900 s.
# The estimate binds; the stub's real wall time (4 calls) stays far below the limit.
corpus 38 37 30
st="$(cf_stub)"; : > "$st/noseg"
CF_TIMEOUT=300 cf_run "$SK" "$RK" "$st" --band 1:40 --time-limit 15 --repeat 1 --warmup 0
ck "CPU8 time limit 15 min: succeeds after narrowing" "0" "$CF_RC"
ck_has "CPU8 the time limit narrows 20 -> 12" "calibrate: widths narrowed from 20 to 12 (time-limit)"
ck "CPU8 time limit: max_width_measured=12" "12" "$(conf_value "$RK" max_width_measured)"
ck "CPU8 time limit: width_limit=time-limit" "time-limit" "$(conf_value "$RK" width_limit)"
ck "CPU8 time limit: no run at a dropped width" "" "$(awk '$3 > 12' "$st/calls.log" 2>/dev/null)"

# Sample-dominated: candidate 0 (bin/a01, 40 s) is always in the sample (j = 0), the other 60
# are 12 s. Sum = 40 + (3W-1)*12 vs 40*W: width 8 gives 316 < 320, width 6 gives 244 >= 240.
# 61 candidates satisfy the candidate rule at 20, so only the sample rule narrows 20 -> 6.
SK="$(cf_new_suite)"; RK="$(cf_new_real)"
cf_populate "$SK" "$RK" bin/a 1 40
cf_populate "$SK" "$RK" hooks/b 60 12
st="$(cf_stub)"; : > "$st/noseg"
CF_TIMEOUT=300 cf_run "$SK" "$RK" "$st" --band 1:40 --time-limit 120 --repeat 1 --warmup 0
ck "CPU8 one dominant test: succeeds after narrowing" "0" "$CF_RC"
ck_has "CPU8 the sample rule narrows 20 -> 6" "calibrate: widths narrowed from 20 to 6 (sample)"
ck "CPU8 sample: max_width_measured=6" "6" "$(conf_value "$RK" max_width_measured)"
ck "CPU8 sample: width_limit=sample" "sample" "$(conf_value "$RK" width_limit)"
ck "CPU8 sample: the record's sample_size is recomputed (3 x 6)" "18" "$(conf_value "$RK" sample_size)"
ck "CPU8 sample: no run at a dropped width" "" "$(awk '$3 > 6' "$st/calls.log" 2>/dev/null)"
ck "CPU8 sample: one measured run per narrowed width (4 6)" "2" "$(cf_calls "$st")"
ck "CPU8 sample: every measured run gets the recomputed 18-test sample" "" \
    "$(awk '$6 != 18' "$st/calls.log" 2>/dev/null)"
case_end

# ── PUB schema 4 publish of an explicit --widths run ────────────────────────
case_begin "calibration-publish-schema4-explicit-widths" "bin/calibrate-test-parallelism/aggregate.sh"
corpus40
st="$(cf_stub "4:9000 6:6000 8:3000")"; : > "$st/noseg"
cf_run "$SK40" "$RK40" "$st" --repeat 3 --warmup 0 --widths "4 6 8"
ck "PUB explicit --widths: exits 0" "0" "$CF_RC"
ck "PUB explicit --widths: width_limit=widths" "widths" "$(conf_value "$RK40" width_limit)"
ck "PUB explicit --widths: max_width_measured=8" "8" "$(conf_value "$RK40" max_width_measured)"
ck_has "PUB knee at an explicit top: the rerun advice stays" "rerun with a wider --widths"
case_end

entry_results
