#!/usr/bin/env bash
# tests/bin/feature-2692-test-host-alloc.sh — #2692 sample schema 2, memory cap, allocation; dispatcher of the split suite (feature-2692-test-host-alloc-*.sh).
# Tests: bin/lib/test-host-alloc.sh, bin/lib/test-host-load-sample.sh
# Tags: TL2, scope:issue-specific, lanes, load-scale-in, dup-group-keep:time-hard-limit
# Serial: sampler ticks age samples against wall-clock heartbeats (2s) and fresh presence records
# TL3 gap (what this test does NOT catch):
# - the first tick on a real Windows host with a cold WMI; real macOS vm values and ps comm
# - the real constrainedMemory inside a Linux cgroup, and a real burst start after an OS restart
# Mitigation: before WORKFLOW_USER_VERIFIED start 3 run-alls at once on this host and read the
# load and presence rows of bash bin/test-lanes-status.sh every 2 minutes (widths grow from 4,
# the sum stays within pool, external load with no tests stays within reserved cores).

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

case_begin "preconditions-alloc-lib" "bin/lib/test-host-alloc.sh"
p0_exists "bin/lib/test-host-alloc.sh" "$ALLOC_LIB"
case_end

case_begin "preconditions-sample-lib" "bin/lib/test-host-load-sample.sh"
p0_exists "bin/lib/test-host-load-sample.sh" "$SAMPLE_LIB"
case_end

# ── Case files ──────────────────────────────────────────────────────────────
# shellcheck source=feature-2692-test-host-alloc/_fixture.sh
. "$GROUP_DIR/_fixture.sh"
# shellcheck source=feature-2692-test-host-alloc/sample-cases.sh
. "$GROUP_DIR/sample-cases.sh"
# shellcheck source=feature-2692-test-host-alloc/memory-cases.sh
. "$GROUP_DIR/memory-cases.sh"
# shellcheck source=feature-2692-test-host-alloc/alloc-cases.sh
. "$GROUP_DIR/alloc-cases.sh"

# ── The split suite as a whole ──────────────────────────────────────────────
case_begin "suite-split" "bin/lib/test-host-alloc.sh"
SPLIT_ENTRIES=("$AGENTS_ROOT"/tests/bin/feature-2692-test-host-alloc*.sh)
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
CASE_PLANNED="SR1 SR2 SR3 SR4 SR5 SR6 MC1 MC2 MC3 MC4 MC5 MC6 MC7 MC8 MC9 MC10 MC11 MC12 AL1 AL2 AL3 AL4 AL5 AL6 AL7 UM1 UM2 UM3 UM4 UM5 UM6 SS1 SS2 SS3 SS4 SS5 SS6 SS7 SS8 SS9 SS10 SS11 ST1 ST2 ST3 ST4 CD1 CD2 CD3 CD4 CD5"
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

entry_finish "${BASH_SOURCE[0]}" "bin/lib/test-host-alloc.sh" "SR1 SR2 SR3 SR4 SR5 SR6 MC1 MC2 MC3 MC4 MC5 MC6 MC7 MC8 MC9 MC10 MC11 MC12 AL1 AL2 AL3 AL4 AL5 AL6 AL7"
