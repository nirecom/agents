#!/usr/bin/env bash
# tests/bin/feature-2687-calibration-widths.sh — dispatcher of the split suite (feature-2687-calibration-widths-*.sh)
# Tests: bin/calibrate-test-parallelism.sh, bin/lib/run-all-parallelism.sh
# Tags: TL2, scope:issue-specific, calibrator, parallel, cpu-count, dup-group-keep:time-hard-limit
# Serial: each case runs the calibrator end to end against a stub measurer
# #2687 stage 1 + 5: CPU-derived widths (CPU4), dry-run estimate, and #2687 lanes: the retired width-list flag is refused.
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

# ── CPU4 the width list derived from the logical CPU count ──────────────────
case_begin "calibration-widths-derived" "bin/lib/run-all-parallelism.sh"
# Table: <logical-cpu-count ("" = unknown)>|<expected widths>|<note>
CPU4_TABLE=(
    "20|4 6 8 12 16 20|"
    "17|4 6 8 12 17|16 is within a quarter of 17, dropped"
    "8|4 6 8|"
    "3|1 2 3|below 4: every width up to the count"
    "1|1|"
    "2|1 2|"
    "4|4|no base width below the count"
    "5|4 5|gap 1 is not below a quarter of 4"
    "64|4 6 8 12 16 24 32 48 64|"
    "|4 6 8 12 16|unknown: the former list"
)
for _row in "${CPU4_TABLE[@]}"; do
    IFS='|' read -r _n _want _note <<< "$_row"
    ck "CPU4 ${_n:-unknown} -> $_want${_note:+ ($_note)}" "$_want" "$(widths_of "$_n")"
done
case_end

case_begin "calibration-widths-dry-run" "bin/calibrate-test-parallelism.sh"
corpus 38 37 6
cf_run "$SK" "$RK" - --dry-run
ck "CPU4 dry-run exits 0" "0" "$CF_RC"
ck_has "CPU4 dry-run with 20 logical CPUs plans the derived widths" "plan: widths 4 6 8 12 16 20;"
EST="$(both | sed -n 's/^plan: estimate_total_s=\([0-9][0-9]*\)$/\1/p' | head -n 1)"
TOT="$(both | sed -n 's/^plan: estimate ~[0-9]*s per ladder pass, ~\([0-9]*\)s in total.*/\1/p' | head -n 1)"
[[ $EST =~ ^[0-9]+$ ]] && pass "DRY1 dry-run prints plan: estimate_total_s=<n> ($EST)" \
    || fail "DRY1 no 'plan: estimate_total_s=<n>' line" "out=$(printf '%q' "$CF_OUT")"
ck "DRY1 no probe needed: estimate_total_s equals the ladder total" "$TOT" "$EST"
# Independent figure: sample 60 x band midpoint 8 s = 480 s; per pass 120+80+60+40+30+24 = 354;
# warmup 1 + repeat 3 -> 1416 s.
ck "DRY1 estimate_total_s matches the fixture's independent total" "1416" "$EST"
ck_has "DRY1 the existing plan text stays" "plan: nothing was measured and nothing was written"
cf_run "$SK" "$RK" - --dry-run --widths "4 32"
ck "CPU4 --widths wider than the 20 logical CPUs exits 2" "2" "$CF_RC"
CF_PATH_PREFIX_SAVE="$CF_PATH_PREFIX"; CF_PATH_PREFIX="$(cf_cpu_shim unknown)"
cf_run "$SK" "$RK" - --dry-run --widths "4 32"
ck "CPU4 logical CPU count unknown: a wide --widths is not refused" "0" "$CF_RC"
CF_PATH_PREFIX="$CF_PATH_PREFIX_SAVE"
corpus 20 20 6
cf_run "$SK" "$RK" - --dry-run
ck_has "DRY1 dry-run narrows by the same rule: 40 candidates -> widths 4 6 8 12" "plan: widths 4 6 8 12;"
EST="$(both | sed -n 's/^plan: estimate_total_s=\([0-9][0-9]*\)$/\1/p' | head -n 1)"
[[ $EST =~ ^[0-9]+$ ]] && pass "DRY1 narrowed dry-run still prints estimate_total_s ($EST)" \
    || fail "DRY1 narrowed dry-run: no estimate_total_s line" "out=$(printf '%q' "$CF_OUT")"
# Independent figure: sample 3 x 12 = 36 x band midpoint 8 s = 288 s; per pass 72+48+36+24 = 180;
# warmup 1 + repeat 3 -> 720 s.
ck "DRY1 narrowed estimate_total_s matches the fixture's independent total" "720" "$EST"
# With a probe: 70 recorded + 10 unrecorded. Required 60 + 15 = 75, shortfall 5, probe targets
# min(8 x 5, 10) = 10 -> ceil(10 / 4) = 3 rounds x deadline (default band 5:10, 10 + 2) s = 36 s;
# 70 >= 60 keeps every width, so the ladder stays 1416 s -> 1452 s.
corpus 35 35 6
for _i in 01 02 03 04 05 06 07 08 09 10; do cf_add "$SK" "bin/u$_i"; done
cf_run "$SK" "$RK" - --dry-run
ck_has "DRY1 probe dry-run plans the probe rounds" "at most 3 rounds (~36s)"
EST="$(both | sed -n 's/^plan: estimate_total_s=\([0-9][0-9]*\)$/\1/p' | head -n 1)"
ck "DRY1 probe estimate_total_s adds the probe rounds to the ladder total" "1452" "$EST"
case_end

# ── WFL the retired width-list flag is refused ─────────────────────────────
case_begin "calibration-widths-retired-flag" "bin/calibrate-test-parallelism.sh"
corpus40
st="$(cf_stub "4:9000 6:6000 8:3000")"; : > "$st/noseg"
# --- BEGIN temporary: retired TEST_MAX_JOBS_* keys warning, test jobs -> lanes migration added 2026-12-16 ---
# deletion-condition: the user confirms no .env, .env.local or shell profile on any of their hosts still sets a TEST_MAX_JOBS_* key
cf_run "$SK40" "$RK40" "$st" --repeat 3 --warmup 0 --jobs-list "4 6 8"
# --- END temporary: retired TEST_MAX_JOBS_* keys warning, test jobs -> lanes migration ---
ck "WFL the retired width-list flag exits 2" "2" "$CF_RC"
ck "WFL the retired width-list flag measures nothing" "0" "$(cf_calls "$st")"
ck "WFL the retired width-list flag writes no record" "absent" "$([ -e "$RK40/parallelism.conf" ] && echo present || echo absent)"
cf_run "$SK40" "$RK40" "$st" --dry-run --widths "4 6 8"
ck "WFL control: --widths with the same list is accepted" "0" "$CF_RC"
ck_has "WFL control: --widths plans exactly the given widths" "plan: widths 4 6 8;"
case_end

# ── The split suite as a whole ──────────────────────────────────────────────
case_begin "suite-split" "bin/calibrate-test-parallelism.sh"
SPLIT_ENTRIES=("$AGENTS_ROOT"/tests/bin/feature-2687-calibration-widths*.sh)
SPLIT_PLANNED="calibration-widths-derived calibration-widths-dry-run calibration-narrowing calibration-narrowing-limits calibration-publish-schema4 calibration-publish-schema4-explicit-widths calibration-widths-retired-flag"
SPLIT_MISSING=""
for _c in $SPLIT_PLANNED; do
    grep -qF "case_begin \"$_c\"" "${SPLIT_ENTRIES[@]}" || SPLIT_MISSING="${SPLIT_MISSING:+$SPLIT_MISSING }$_c"
done
if [[ -z "$SPLIT_MISSING" ]]; then
    pass "SPLIT1 every planned case is run by one of the ${#SPLIT_ENTRIES[@]} entries"
else
    fail "SPLIT1 planned cases no entry runs" "[$SPLIT_MISSING]"
fi
case_end

entry_results
