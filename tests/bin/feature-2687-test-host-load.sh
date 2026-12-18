#!/usr/bin/env bash
# tests/bin/feature-2687-test-host-load.sh
# Tests: bin/lib/test-host-load.sh, bin/lib/test-host-load-probe.sh
# Tags: TL2, scope:issue-specific, lanes, load-scale-in, external-load, reserved-cores, dup-group-keep:time-hard-limit
# Serial: sampler ticks age samples against wall-clock heartbeats; probe-timeout cases wait out a heartbeat-clamped probe timeout (2-5s) and stub probes sleep up to 8s
# Dispatcher for #2687 / #2506 stage 4: preconditions, the load sample and hysteresis, and the
# integrity of the split suite (the other parts run as feature-2687-test-host-load-*.sh).
# TL3 gap (what this test does NOT catch):
# - real Windows PowerShell counters (Win32_PerfRawData_PerfOS_Processor) under real external load
# - real external load (3D games, builds) shrinking a real run-all; every snapshot here is a fixture
# Mitigation: WORKFLOW_USER_VERIFIED preflight on this host with an external CPU burner running.

set -uo pipefail

AGENTS_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# shellcheck source=../lib/harness.sh
source "$AGENTS_ROOT/tests/lib/harness.sh"
GROUP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/feature-2687-test-host-load"

TMPDIR_BASE="$(mktemp -d)"
readonly TMPDIR_BASE
trap 'rm -rf "$TMPDIR_BASE"' EXIT

# Fixture isolation (rules/test/fixture-isolation.md).
export WORKFLOW_STATE_DIR="$TMPDIR_BASE/workflow"
export WORKFLOW_PLANS_DIR="$TMPDIR_BASE/plans"
export CLAUDE_TRANSCRIPT_BASE_DIR="$TMPDIR_BASE/transcripts"
mkdir -p "$WORKFLOW_STATE_DIR" "$WORKFLOW_PLANS_DIR" "$CLAUDE_TRANSCRIPT_BASE_DIR"
unset CLAUDE_CODE_SESSION_ID

# shellcheck source=feature-2687-test-host-load/_entry.sh
. "$GROUP_DIR/_entry.sh"

case_begin "preconditions-load-lib" "bin/lib/test-host-load.sh"
p0_exists "bin/lib/test-host-load.sh" "$LOAD_LIB"
case_end

case_begin "preconditions-probe-lib" "bin/lib/test-host-load-probe.sh"
p0_exists "bin/lib/test-host-load-probe.sh" "$PROBE_LIB"
case_end

# ── Case files ──────────────────────────────────────────────────────────────
# shellcheck source=feature-2687-test-host-load/_fixture.sh
. "$GROUP_DIR/_fixture.sh"
# shellcheck source=feature-2687-test-host-load/sampler-cases.sh
. "$GROUP_DIR/sampler-cases.sh"

# ── The split suite as a whole ──────────────────────────────────────────────
case_begin "suite-split" "bin/lib/test-host-load.sh"
SPLIT_ENTRIES=("$AGENTS_ROOT"/tests/bin/feature-2687-test-host-load*.sh)
# GRP1 — every group file is sourced by some entry and every sourced file exists.
GRP_PRESENT="$(ls -1 "$GROUP_DIR" 2>/dev/null | grep '\.sh$')"
GRP_SOURCED="$(grp_sourced "${SPLIT_ENTRIES[@]}")"
GRP_UNSOURCED="$(grp_only_in_first "$GRP_PRESENT" "$GRP_SOURCED")"
GRP_ABSENT="$(grp_only_in_first "$GRP_SOURCED" "$GRP_PRESENT")"
if [[ -z "$GRP_UNSOURCED" && -z "$GRP_ABSENT" ]]; then
    pass "GRP1 every case file is sourced and every sourced case file exists"
else
    fail "GRP1 case file set mismatch" "present-but-unsourced: [${GRP_UNSOURCED:-none}] sourced-but-missing: [${GRP_ABSENT:-none}]"
fi
# PLAN1 — the entries' CASE1 lists together still cover every planned case id.
CASE_PLANNED="LS1 LS2 LS3 LS4 LS5 LS7 LS8 LS9 LS10 LS11 LS12 LS13 LS14 LS15 LS16 LS17 SNAP1 SNAP2 IN1 IN2 IN3 IN4 IN5 PB1 PB2 PB3 PB4 PB5 PB6 PB7 PB8 PB9 PB10 PB11 PB12 CL1 CL2 CL3 CL4 CL5 CL6 CL7 CL8 CL9 CL10 CL11 CL12 CL13 CL14 CL15 CL16 CL17 CL18 CL19"
CASE_CLAIMED=" $(sed -n 's/^entry_finish "[^"]*" "[^"]*" "\(.*\)"$/\1/p' "${SPLIT_ENTRIES[@]}" | tr '\n' ' ') "
PLAN_MISSING=""
for _c in $CASE_PLANNED; do
    case "$CASE_CLAIMED" in
        *" $_c "*) ;;
        *) PLAN_MISSING="${PLAN_MISSING:+$PLAN_MISSING }$_c" ;;
    esac
done
if [[ -z "$PLAN_MISSING" ]]; then
    pass "PLAN1 every planned case id is checked by one of the ${#SPLIT_ENTRIES[@]} entries"
else
    fail "PLAN1 planned case ids no entry checks" "[$PLAN_MISSING]"
fi
case_end

entry_finish "${BASH_SOURCE[0]}" "bin/lib/test-host-load.sh" "LS1 LS2 LS3 LS4 LS5 LS7 LS12 LS14 LS15 LS17"
