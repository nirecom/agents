#!/usr/bin/env bash
# tests/bin/feature-2687-calibration-widths-publish.sh
# Tests: bin/calibrate-test-parallelism/aggregate.sh
# Tags: TL2, scope:issue-specific, calibrator, parallel, cpu-count
# Serial: each case runs the calibrator end to end against a stub measurer
# #2687 stage 5: the schema-4 record of a full 75-candidate calibration (part of feature-2687-calibration-widths.sh).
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

# ── PUB schema 4 publish ────────────────────────────────────────────────────
case_begin "calibration-publish-schema4" "bin/calibrate-test-parallelism/aggregate.sh"
KEYS10="host_id logical_cpu_count max_lanes_per_host max_width_measured measured_at os repeat sample_size schema width_limit"
corpus 38 37 6
st="$(cf_stub "4:20000 6:14000 8:10000 12:7000 16:5000 20:3000")"; : > "$st/noseg"
cf_run "$SK" "$RK" "$st" --repeat 3 --warmup 0
ck "PUB 75 candidates: calibration exits 0" "0" "$CF_RC"
ck "PUB schema=4" "4" "$(conf_value "$RK" schema)"
ck "PUB exactly the ten schema-4 keys" "$KEYS10" "$(conf_keys "$RK")"
ck "PUB logical_cpu_count=20" "20" "$(conf_value "$RK" logical_cpu_count)"
ck "PUB max_lanes_per_host is the knee as selected" "$(cf_selected)" "$(conf_value "$RK" max_lanes_per_host)"
ck "PUB not narrowed: max_width_measured=20" "20" "$(conf_value "$RK" max_width_measured)"
ck "PUB width_limit=logical-cpu-count" "logical-cpu-count" "$(conf_value "$RK" width_limit)"
ck_lacks "PUB no narrowing line when the corpus fills the widest width" "widths narrowed"
ck_has "PUB knee at the logical CPU count: the ceiling note" "the knee reached the logical CPU count"
ck_lacks "PUB knee at the ceiling: no rerun advice" "rerun with a wider --widths"
case_end

entry_results
