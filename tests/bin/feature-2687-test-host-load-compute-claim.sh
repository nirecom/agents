#!/usr/bin/env bash
# tests/bin/feature-2687-test-host-load-compute-claim.sh
# Tests: bin/lib/test-host-load.sh, bin/lib/test-host-load-probe.sh
# Tags: TL2, scope:issue-specific, lanes, load-scale-in, external-load
# Serial: claim cases race two sampler ticks against wall-clock heartbeats; probe-timeout cases wait out a heartbeat-clamped probe timeout (2-5s) and stub probes sleep up to 8s
# Part of the #2687 load suite (dispatcher: feature-2687-test-host-load.sh): load computation, roots,
# snapshot seam, node probe, and the sample claim with its re-read (LS8-LS13, LS16, SNAP, IN, PB, CL1-CL19).
# TL3 gap (what this test does NOT catch):
# - real Windows PowerShell counters (Win32_PerfRawData_PerfOS_Processor) under real external load
# - real contention between several run-alls ticking the sampler on one host
# Mitigation: WORKFLOW_USER_VERIFIED preflight on this host with an external CPU burner running and concurrent run-alls.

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

# shellcheck source=feature-2687-test-host-load/_fixture.sh
. "$GROUP_DIR/_fixture.sh"
# shellcheck source=feature-2687-test-host-load/compute-cases.sh
. "$GROUP_DIR/compute-cases.sh"
# shellcheck source=feature-2687-test-host-load/internal-cases.sh
. "$GROUP_DIR/internal-cases.sh"
# shellcheck source=feature-2687-test-host-load/probe-cases.sh
. "$GROUP_DIR/probe-cases.sh"
# shellcheck source=feature-2687-test-host-load/claim-cases.sh
. "$GROUP_DIR/claim-cases.sh"
# shellcheck source=feature-2687-test-host-load/claim-heartbeat-cases.sh
. "$GROUP_DIR/claim-heartbeat-cases.sh"
# shellcheck source=feature-2687-test-host-load/claim-reread-cases.sh
. "$GROUP_DIR/claim-reread-cases.sh"

entry_finish "${BASH_SOURCE[0]}" "bin/lib/test-host-load.sh" "LS8 LS9 LS10 LS11 LS13 LS16 SNAP1 SNAP2 IN1 IN2 IN3 IN4 IN5 PB1 PB2 PB3 PB4 PB5 PB6 PB7 PB8 PB9 PB10 PB11 PB12 CL1 CL2 CL3 CL4 CL5 CL6 CL7 CL8 CL9 CL10 CL11 CL12 CL13 CL14 CL15 CL16 CL17 CL18 CL19"
