#!/usr/bin/env bash
# tests/bin/feature-2488-test-host-alloc-maintenance.sh
# Tests: bin/lib/test-host-alloc.sh, bin/lib/test-host-lanes-status.sh
# Tags: TL2, scope:issue-specific, lanes, maintenance-class, test-debt, load-scale-in
# Serial: sampler ticks age samples against wall-clock heartbeats and fresh presence records
# #2488: the rows the load claim holder writes for a maintenance class run (the test debt audit), its
# dedicated lane outside the held / free counts, and the class shown by the status listing.
# TL3 gap (what this test does NOT catch):
# - a real test debt audit and a real user run-all sharing this host's lanes over several heartbeats
# Mitigation: start bin/audit-test-debt, then run-all, and read bash bin/test-lanes-status.sh every 2 minutes.

set -uo pipefail

AGENTS_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# shellcheck source=../lib/harness.sh
source "$AGENTS_ROOT/tests/lib/harness.sh"
PAR_LIB="$AGENTS_ROOT/bin/lib/run-all-parallelism.sh"
LANES_LIB="$AGENTS_ROOT/bin/lib/test-host-lanes.sh"
ALLOC_LIB="$AGENTS_ROOT/bin/lib/test-host-alloc.sh"
SAMPLE_LIB="$AGENTS_ROOT/bin/lib/test-host-load-sample.sh"
RUN_TIMEOUT="$AGENTS_ROOT/bin/run-with-timeout.sh"
# shellcheck source=../lib/load-sample2-fixture.sh
source "$AGENTS_ROOT/tests/lib/load-sample2-fixture.sh"

# expect_eq <label> <want> <got> — the driver's RC and stderr ride along on a mismatch.
expect_eq() {
    if [[ "$2" == "$3" ]]; then pass "$1"; else fail "$1" "want=$(printf '%q' "$2") got=$(printf '%q' "$3") rc=${RC:-} err=$(printf '%q' "${ERR:-}")"; fi
}

TMPDIR_BASE="$(mktemp -d)"
readonly TMPDIR_BASE
LIVE_SLEEP=""
trap '[ -n "$LIVE_SLEEP" ] && kill "$LIVE_SLEEP" 2>/dev/null; rm -rf "$TMPDIR_BASE"' EXIT

export WORKFLOW_STATE_DIR="$TMPDIR_BASE/workflow"
export WORKFLOW_PLANS_DIR="$TMPDIR_BASE/plans"
export CLAUDE_TRANSCRIPT_BASE_DIR="$TMPDIR_BASE/transcripts"
mkdir -p "$WORKFLOW_STATE_DIR" "$WORKFLOW_PLANS_DIR" "$CLAUDE_TRANSCRIPT_BASE_DIR"
unset CLAUDE_CODE_SESSION_ID TEST_LANES_CLASS TEST_MAX_JOBS_MAINTENANCE
unset TEST_LANES_HELD TEST_LANES TEST_LANES_TTL TEST_LANES_HEARTBEAT TEST_LANES_WAIT_INTERVAL
unset TEST_LANES_WAIT_CAP TEST_MAX_JOBS_PER_HOST TEST_MAX_JOBS_PER_RUN
unset TEST_LANES_LOAD_PROBE_CMD RUN_ALL_LANES_LIB GIT_DIR GIT_WORK_TREE
export RUN_ALL_CACHE_DIR="$TMPDIR_BASE/default-cache"
# A nonexistent resolver skips the .env layer, so the developer's real .env never decides a limit.
export RUN_ALL_CONFIG_VAR_CMD="$TMPDIR_BASE/no-such-config-var-cmd"
NEUTRAL_DIR="$TMPDIR_BASE/neutral"
mkdir -p "$NEUTRAL_DIR"
sleep 600 &
LIVE_SLEEP=$!
grp_done() { :; }

# shellcheck source=feature-2692-test-host-alloc/_fixture.sh
. "$AGENTS_ROOT/tests/bin/feature-2692-test-host-alloc/_fixture.sh"

# maint <cache> <n> — mark run n's presence record as the maintenance class.
maint() { printf 'class=maintenance\n' >> "$1/runs/run.$(tok "$2")/owner"; }
# didx — the dedicated lane index: max(logical CPUs, 1024) + 1, whatever a run's max jobs per host.
didx() { local c; c="$("$CPU16/nproc")"; [ "$c" -ge 1024 ] || c=1024; printf '%s' "$((c + 1))"; }
# field <row> <k> — the k-th word of a row.
field() { local -a w; read -r -a w <<< "$1"; printf '%s' "${w[$(($2 - 1))]:-}"; }
SW_SNIP='_THL_LEASE_WANT=15; _THL_LEASE_TOP=15; for t in $SW_TOKS; do THL_TOKEN="$t"; _thl_start_width; printf "sw.%s=%s\n" "$t" "$_THL_START_W"; done'
# The index is read from stdout, else from the first numeric variable whose name says maint.
IDX_SNIP='printf "mjph=%s\n" "$THL_MAX_JOBS_PER_HOST"; declare -F _thl_maint_lane_index >/dev/null 2>&1 || { echo "idx=missing"; exit 0; }; o="$(_thl_maint_lane_index 2>/dev/null)"; if [[ ! $o =~ ^[0-9]+$ ]]; then _thl_maint_lane_index >/dev/null 2>&1; for v in $(compgen -v); do case "$v" in *MAINT*|*maint*) [[ ${!v} =~ ^[0-9]+$ ]] && { o="${!v}"; break; } ;; esac; done; fi; printf "idx=%s\n" "$o"'

case_begin "alloc-maintenance-cap" "bin/lib/test-host-alloc.sh"
MC="$(new_cache)"
al_run "$MC" 1; maint "$MC" 1
al_drv "$MC" "$(new_snaps)" TEST_MAX_JOBS_MAINTENANCE=2 -- 'al_tick 1'
expect_eq "a maintenance run alone stops at TEST_MAX_JOBS_MAINTENANCE=2, decided by maintenance-cap" "2 15 2 maintenance-cap" "$(trow 1 1)"
case_end

case_begin "alloc-maintenance-yield" "bin/lib/test-host-alloc.sh"
UC="$(new_cache)"
al_run "$UC" 2
al_drv "$UC" "$(new_snaps)" -- 'al_tick 1'
USER_ALONE="$(trow 1 2)"
YC="$(new_cache)"
al_run "$YC" 1; maint "$YC" 1; al_run "$YC" 2
al_drv "$YC" "$(new_snaps)" -- 'al_tick 1'
YIELD_ROW="$(trow 1 1)"
expect_eq "the earlier maintenance run yields to the user run: its dedicated lane only" "1 15 1 maintenance-yield" "$YIELD_ROW"
expect_eq "the user run's row is the row it gets alone" "$USER_ALONE" "$(trow 1 2)"
case_end

case_begin "alloc-maintenance-cap-invalid" "bin/lib/test-host-alloc.sh"
for _v in 0 -1 x; do
    IC="$(new_cache)"
    al_run "$IC" 1; maint "$IC" 1
    al_drv "$IC" "$(new_snaps)" "TEST_MAX_JOBS_MAINTENANCE=$_v" -- 'al_tick 1'
    expect_eq "TEST_MAX_JOBS_MAINTENANCE=$_v falls back to the pool" "15" "$(field "$(trow 1 1)" 3)"
    _wn="$(printf '%s\n' "$ERR" | grep -c 'TEST_MAX_JOBS_MAINTENANCE')"
    if [ "$_wn" -ge 1 ]; then pass "TEST_MAX_JOBS_MAINTENANCE=$_v gives a warning naming it"; else fail "TEST_MAX_JOBS_MAINTENANCE=$_v gives a warning naming it" "err=$(printf '%q' "$ERR")"; fi
done
case_end

case_begin "start-width-matches-row" "bin/lib/test-host-alloc.sh"
SC="$(new_cache)"
al_run "$SC" 1; maint "$SC" 1; al_run "$SC" 2
al_drv "$SC" "$(new_snaps)" "SW_TOKS=$(tok 1) $(tok 2)" -- "$SW_SNIP"
expect_eq "the maintenance run's start width without a row equals its row width" "$(field "$YIELD_ROW" 1)" "$(kv_of "$OUT" "sw.$(tok 1)")"
expect_eq "the user run's start width without a row equals its row width" "$(field "$USER_ALONE" 1)" "$(kv_of "$OUT" "sw.$(tok 2)")"
case_end

case_begin "alloc-held-skips-dedicated-lane" "bin/lib/test-host-alloc.sh"
HC="$(new_cache)"
al_run "$HC" 1; maint "$HC" 1; al_run "$HC" 2
al_lanes "$HC" 2 2 1
mk_slot "$HC" "$(didx)" "$LIVE_SLEEP" "$(tok 1)"
al_drv "$HC" "$(new_snaps)" -- '_thl_alloc_held 15; printf "n=%s\nfree=%s\ntoks=%s\n" "$_THL_AH_N" "$_THL_AH_FREE" "$_THL_AH_TOKS"'
expect_eq "the dedicated lane is not a held lane" "2" "$(kv_of "$OUT" n)"
expect_eq "the dedicated lane is not a free lane of 1..15" "13" "$(kv_of "$OUT" free)"
case " $(kv_of "$OUT" toks) " in
    *" $(tok 1) "*) fail "the maintenance token is not among the held tokens" "toks=$(kv_of "$OUT" toks)" ;;
    *) pass "the maintenance token is not among the held tokens" ;;
esac
case_end

case_begin "alloc-second-maintenance-no-dedicated" "bin/lib/test-host-alloc.sh"
# Run 1 holds the dedicated lane; run 2, also maintenance, started on one pool lane only.
DC="$(new_cache)"
al_run "$DC" 1; maint "$DC" 1; al_run "$DC" 2; maint "$DC" 2
al_lanes "$DC" 2 1 1
mk_slot "$DC" "$(didx)" "$LIVE_SLEEP" "$(tok 1)"
al_drv "$DC" "$(new_snaps)" "TEST_MAX_JOBS_MAINTENANCE=1" -- 'al_tick 1'
expect_eq "the second maintenance run's width is the 1 pool lane it holds, not 1 + a dedicated lane" "1" "$(field "$(trow 1 2)" 1)"
case_end

case_begin "dedicated-lane-index" "bin/lib/test-host-alloc.sh"
for _h in 16 8; do
    al_drv "$(new_cache)" "$(new_snaps)" "TEST_MAX_JOBS_PER_HOST=$_h" -- "$IDX_SNIP"
    _ix="$(kv_of "$OUT" idx)"; _mj="$(kv_of "$OUT" mjph)"
    expect_eq "max jobs per host $_h: the index is max(logical CPUs, 1024) + 1, the same for every cap" "$(didx)" "$_ix"
    if [[ $_ix =~ ^[0-9]+$ && $_mj =~ ^[0-9]+$ ]] && [ "$_ix" -gt "$_mj" ]; then
        pass "max jobs per host $_h: the index is outside the run-all and find-tests lanes 1..$_mj"
    else
        fail "max jobs per host $_h: the index is outside the run-all and find-tests lanes" "idx=$_ix mjph=$_mj"
    fi
done
case_end

case_begin "status-shows-class" "bin/lib/test-host-lanes-status.sh"
TC="$(new_cache)"
al_run "$TC" 1; maint "$TC" 1; al_run "$TC" 2
al_drv "$TC" "$(new_snaps)" -- 'thl_status'
expect_eq "the listing has both presence rows" "2" "$(printf '%s\n' "$OUT" | grep -c '^run\.')"
expect_eq "exactly one presence row says class=maintenance" "1" "$(printf '%s\n' "$OUT" | grep '^run\.' | grep -c 'class=maintenance')"
case_end

# #2687: the automatic-configuration switch is gone, so status line 1 names no mode.
case_begin "status-line-no-mode" "bin/lib/test-host-lanes-status.sh"
NC="$(new_cache)"
al_run "$NC" 1
al_drv "$NC" "$(new_snaps)" -- 'thl_status'
_l1="$(printf '%s\n' "$OUT" | head -n 1)"
case "$_l1" in
    "max_jobs_per_host=16 source=env"|"max_jobs_per_host=16 source=env "*) pass "status line 1 starts with the pin and its source" ;;
    *) fail "status line 1 starts with the pin and its source" "line=$(printf '%q' "$_l1")" ;;
esac
case " $_l1" in
    *" mode="*) fail "status line 1 carries no mode= token" "line=$(printf '%q' "$_l1")" ;;
    *) pass "status line 1 carries no mode= token" ;;
esac
case_end

echo "Results: $PASS passed, $FAIL failed, $SKIP skipped"
[[ "$FAIL" -eq 0 ]]
