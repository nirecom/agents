#!/usr/bin/env bash
# tests/bin/feature-2692-test-host-alloc-slow-start.sh
# Tests: bin/lib/test-host-alloc.sh
# Tags: TL2, scope:issue-specific, lanes, load-scale-in
# Serial: sampler ticks age samples against wall-clock heartbeats (2s) and fresh presence records
# Part of the #2692 suite (dispatcher: feature-2692-test-host-alloc.sh): unmeasurable samples,
# slow start, stale samples and the cap drop (UM, SS, ST, CD).
# TL3 gap (what this test does NOT catch):
# - the first tick on a real Windows host with a cold WMI, and a real burst start after an OS restart
# Mitigation: before WORKFLOW_USER_VERIFIED start 3 run-alls at once on this host and read the
# load and presence rows of bash bin/test-lanes-status.sh every 2 minutes.

set -uo pipefail

AGENTS_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# shellcheck source=../lib/harness.sh
source "$AGENTS_ROOT/tests/lib/harness.sh"
GROUP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/feature-2692-test-host-alloc"

TMPDIR_BASE="$(mktemp -d)"
readonly TMPDIR_BASE
trap 'rm -rf "$TMPDIR_BASE"' EXIT

# Fixture isolation (rules/test/fixture-isolation.md).
export WORKFLOW_STATE_DIR="$TMPDIR_BASE/workflow"
export WORKFLOW_PLANS_DIR="$TMPDIR_BASE/plans"
export CLAUDE_TRANSCRIPT_BASE_DIR="$TMPDIR_BASE/transcripts"
mkdir -p "$WORKFLOW_STATE_DIR" "$WORKFLOW_PLANS_DIR" "$CLAUDE_TRANSCRIPT_BASE_DIR"
unset CLAUDE_CODE_SESSION_ID

# shellcheck source=feature-2692-test-host-alloc/_entry.sh
. "$GROUP_DIR/_entry.sh"

# shellcheck source=feature-2692-test-host-alloc/_fixture.sh
. "$GROUP_DIR/_fixture.sh"
# shellcheck source=feature-2692-test-host-alloc/unmeasured-cases.sh
. "$GROUP_DIR/unmeasured-cases.sh"
# shellcheck source=feature-2692-test-host-alloc/slow-start-cases.sh
. "$GROUP_DIR/slow-start-cases.sh"
# shellcheck source=feature-2692-test-host-alloc/stale-cases.sh
. "$GROUP_DIR/stale-cases.sh"
# shellcheck source=feature-2692-test-host-alloc/cap-drop-cases.sh
. "$GROUP_DIR/cap-drop-cases.sh"

entry_finish "${BASH_SOURCE[0]}" "bin/lib/test-host-alloc.sh" "UM1 UM2 UM3 UM4 UM5 UM6 SS1 SS2 SS3 SS4 SS5 SS6 SS7 SS8 SS9 SS10 SS11 ST1 ST2 ST3 ST4 CD1 CD2 CD3 CD4 CD5"
