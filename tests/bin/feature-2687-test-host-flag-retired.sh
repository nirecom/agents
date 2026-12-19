#!/usr/bin/env bash
# tests/bin/feature-2687-test-host-flag-retired.sh — #2687: the retired automatic-configuration switch.
# Tests: bin/lib/test-host-load.sh, bin/lib/test-host-lanes.sh, bin/lib/test-host-lanes-status.sh, bin/lib/run-all-parallelism.sh
# Tags: TL2, scope:issue-specific, lanes, load-scale-in
# Serial: sampler ticks age samples against wall-clock heartbeats and fresh presence records
# FR1 the switch from env or .env is ignored; FR2 a pin keeps the load scale-in; FR3 a legacy
# state=off sample; FR4 no resolver. Apart from the 2692 alloc group, which is time-HARD.
# TL3 gap (what this test does NOT catch):
# - a real host upgraded from the switch set to off, whose load/snapshot.2 is days old
# Mitigation: run bash bin/test-lanes-status.sh twice one heartbeat apart after the first run-all;
# line 2 moves from state=off to a measured state with every run's row kept.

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
# expect_ge1 <label> <got> — got is an integer of at least 1.
expect_ge1() {
    if [[ "$2" =~ ^[0-9]+$ ]] && [ "$2" -ge 1 ]; then pass "$1"; else fail "$1" "got=$2 err=$(printf '%q' "${ERR:-}")"; fi
}

TMPDIR_BASE="$(mktemp -d)"
readonly TMPDIR_BASE
LIVE_SLEEP=""
trap '[ -n "$LIVE_SLEEP" ] && kill "$LIVE_SLEEP" 2>/dev/null; rm -rf "$TMPDIR_BASE"' EXIT

export WORKFLOW_STATE_DIR="$TMPDIR_BASE/workflow"
export WORKFLOW_PLANS_DIR="$TMPDIR_BASE/plans"
export CLAUDE_TRANSCRIPT_BASE_DIR="$TMPDIR_BASE/transcripts"
mkdir -p "$WORKFLOW_STATE_DIR" "$WORKFLOW_PLANS_DIR" "$CLAUDE_TRANSCRIPT_BASE_DIR"
unset CLAUDE_CODE_SESSION_ID
# --- BEGIN temporary: retired AUTO_CONFIG_TEST_MAX_JOBS switch ignored, test jobs -> lanes migration added 2026-12-16 ---
# deletion-condition: the user confirms no .env, .env.local or shell profile on any of their hosts still sets AUTO_CONFIG_TEST_MAX_JOBS
unset AUTO_CONFIG_TEST_MAX_JOBS # retired-key-compat #2687
# --- END temporary: retired AUTO_CONFIG_TEST_MAX_JOBS switch ignored, test jobs -> lanes migration ---
unset TEST_LANES_HELD TEST_LANES TEST_LANES_TTL TEST_LANES_HEARTBEAT TEST_LANES_WAIT_INTERVAL
unset TEST_LANES_WAIT_CAP TEST_MAX_LANES_PER_HOST
# --- BEGIN temporary: retired TEST_MAX_JOBS_* keys warning, test jobs -> lanes migration added 2026-12-16 ---
# deletion-condition: the user confirms no .env, .env.local or shell profile on any of their hosts still sets a TEST_MAX_JOBS_* key
unset TEST_MAX_JOBS_PER_HOST TEST_MAX_JOBS_PER_RUN TEST_MAX_JOBS_MAINTENANCE
# --- END temporary: retired TEST_MAX_JOBS_* keys warning, test jobs -> lanes migration ---
unset TEST_LANES_LOAD_PROBE_CMD RUN_ALL_LANES_LIB GIT_DIR GIT_WORK_TREE
export RUN_ALL_CACHE_DIR="$TMPDIR_BASE/default-cache"
# A nonexistent resolver skips the .env layer, so the developer's real .env never decides a limit.
export RUN_ALL_CONFIG_VAR_CMD="$TMPDIR_BASE/no-such-config-var-cmd"
# The retired-key detector prints nothing, so the developer's real .env never adds a warning.
export RUN_ALL_RETIRED_KEYS_CMD=true
NEUTRAL_DIR="$TMPDIR_BASE/neutral"
mkdir -p "$NEUTRAL_DIR"
sleep 600 &
LIVE_SLEEP=$!
grp_done() { :; }
CASE_RAN=""
case_ran() { CASE_RAN="${CASE_RAN} $1"; }

# shellcheck source=feature-2692-test-host-alloc/_fixture.sh
. "$AGENTS_ROOT/tests/bin/feature-2692-test-host-alloc/_fixture.sh"

# The two ways the retired switch can still reach a host: the process env and a .env resolver.
DOT_OFF="$TMPDIR_BASE/dotenv-switch-off.sh"
DOT_NONE="$TMPDIR_BASE/dotenv-empty.sh"
# --- BEGIN temporary: retired AUTO_CONFIG_TEST_MAX_JOBS switch ignored, test jobs -> lanes migration added 2026-12-16 ---
# deletion-condition: the user confirms no .env, .env.local or shell profile on any of their hosts still sets AUTO_CONFIG_TEST_MAX_JOBS
RETIRED_ENV="AUTO_CONFIG_TEST_MAX_JOBS=off" # retired-key-compat #2687
printf '%s\n' '#!/usr/bin/env bash' 'case "$1" in AUTO_CONFIG_TEST_MAX_JOBS) printf "off\n" ;; esac' > "$DOT_OFF" # retired-key-compat #2687
# --- END temporary: retired AUTO_CONFIG_TEST_MAX_JOBS switch ignored, test jobs -> lanes migration ---
printf '%s\n' '#!/usr/bin/env bash' 'exit 0' > "$DOT_NONE"
chmod +x "$DOT_OFF" "$DOT_NONE"
BASE_SPEC="RUN_ALL_CONFIG_VAR_CMD=$DOT_NONE"

# fr_scale <spec> — a fresh sample of scale_in 2 read by thl_load_scale_in; prints the value.
fr_scale() {
    local c; c="$(new_cache)"
    al_run "$c" 1; al_lanes "$c" 1 4 1
    al_prev "$c" external_centicores=200 above=2 scale_in=2 -- "$(row 1 4 15 13 slow-start)"
    al_drv "$c" "$(new_snaps)" "$1" -- 'thl_load_scale_in; printf "scale=%s\n" "$THL_LOAD_SCALE_IN"'
    kv_of "$OUT" scale
}
# fr_tick <spec> — one snapshot-probe tick, avail 512 MB under the reserve with 4 lanes held;
# sets FR_CALLS / FR_CAP / FR_ERR.
fr_tick() {
    local c; c="$(new_cache)"
    al_run "$c" 1; al_lanes "$c" 1 4 1
    al_prev "$c" -- "$(row 1 4 15 15 slow-start)"
    al_snaps "$c" "$c/snaps" "0 $(mb 1536) $GIB16 host"
    al_drv "$c" "$c/snaps" "$SNAP_PROBE" "$1" -- 'al_tick 1'
    FR_CALLS="$(probe_calls "$c/snaps")"; FR_CAP="$(tk 1 mem_cap)"; FR_ERR="$ERR"
}
# fr_status <cache> <spec> — the status listing with no host pin (the record is read); sets
# FR_STATUS (stdout, stderr and rc together) and FR_L1 (line 1).
fr_status() {
    al_drv "$1" "$(new_snaps)" "TEST_MAX_LANES_PER_HOST=" "$2" -- 'thl_status'
    FR_STATUS="out=$OUT"$'\n'"err=$ERR"$'\n'"rc=$RC"
    FR_L1="$(printf '%s\n' "$OUT" | head -n 1)"
}

case_begin "retired-switch-ignored" "bin/lib/test-host-load.sh"
# ── FR1 the switch set to off, from env and from .env: every path runs, output unchanged ─
expect_eq "FR1 control, no switch: a fresh scale_in 2 reads 2" "2" "$(fr_scale "$BASE_SPEC")"
fr_tick "$BASE_SPEC"
BASE_ERR="$FR_ERR"
expect_ge1 "FR1 control, no switch: the tick calls the probe" "$FR_CALLS"
expect_eq "FR1 control, no switch: memory 512 MB short gives mem_cap 3" "3" "$FR_CAP"
FR_STATUS_CACHE="$(new_cache)"
mk_record "$FR_STATUS_CACHE"
fr_status "$FR_STATUS_CACHE" "$BASE_SPEC"
BASE_STATUS="$FR_STATUS"
expect_eq "FR1 control, no switch: status line 1 is the record, with no mode= token" \
    "max_lanes_per_host=16 source=measured runs=0" "$FR_L1"
for _via in env dotenv; do
    case "$_via" in
        env) _spec="$RETIRED_ENV" ;;
        dotenv) _spec="RUN_ALL_CONFIG_VAR_CMD=$DOT_OFF" ;;
    esac
    expect_eq "FR1 ($_via) (i) a fresh scale_in 2 still reads 2" "2" "$(fr_scale "$_spec")"
    fr_tick "$_spec"
    expect_ge1 "FR1 ($_via) (ii) the tick still calls the probe" "$FR_CALLS"
    expect_eq "FR1 ($_via) (iii) memory 512 MB short still gives mem_cap 3" "3" "$FR_CAP"
    expect_eq "FR1 ($_via) (iv) tick stderr is byte-identical to no switch" "$BASE_ERR" "$FR_ERR"
    fr_status "$FR_STATUS_CACHE" "$_spec"
    expect_eq "FR1 ($_via) (iv) status stdout, stderr and rc are byte-identical to no switch" "$BASE_STATUS" "$FR_STATUS"
    case " $FR_L1" in
        *" mode="*) fail "FR1 ($_via) (iv) status line 1 carries no mode= token" "line=$(printf '%q' "$FR_L1")" ;;
        *) pass "FR1 ($_via) (iv) status line 1 carries no mode= token" ;;
    esac
done
case_ran FR1
case_end

case_begin "pin-keeps-load-scale-in" "bin/lib/test-host-lanes.sh"
# ── FR2 a host pin 16 under external load 5 cores: the pool drops below pin - 1 ─
FR2C="$(new_cache)"
al_run "$FR2C" 1; al_lanes "$FR2C" 1 4 1
al_prev "$FR2C" external_centicores=500 above=1 -- "$(row 1 4 15 15 slow-start)"
al_snaps "$FR2C" "$FR2C/snaps" "500"
al_drv "$FR2C" "$FR2C/snaps" "$SNAP_PROBE" -- 'al_tick 1; printf "host=%s/%s\n" "$THL_MAX_LANES_PER_HOST" "$THL_MAX_LANES_PER_HOST_SOURCE"'
expect_eq "FR2 the pin is the source: 16 from env" "16/env" "$(kv_of "$OUT" host)"
expect_eq "FR2 scale_in 5 from the external load" "5" "$(tk 1 scale_in)"
expect_eq "FR2 pool 15 - 5 = 10, below pin - 1" "10" "$(tk 1 pool)"
expect_eq "FR2 the run's lane cap follows the pool, not the pin" "4 10 10 slow-start" "$(trow 1 1)"
case_ran FR2
case_end

# fr_legacy <cache> — runs 1 (4 lanes) and 2 (2 lanes), each using up its width, under a fresh
# sample written by the switch set to off (state=off, no measurement).
fr_legacy() {
    al_run "$1" 1; al_lanes "$1" 1 4 1; al_run "$1" 2; al_lanes "$1" 2 2 5
    al_prev "$1" state=off host_counter= -- "$(row 1 4 15 8 slow-start)" "$(row 2 2 15 7 slow-start)"
}
# The snippet: tick 1, the wall of load/snapshot.2 it left, then tick 2.
FR3_SNIPPET='al_tick 1; sed -n "s/^wall_ms=/snap1.wall=/p" "$THL_CACHE_ROOT/load/snapshot.2"; al_tick 2'
# fr3_expect <label> <floor-ms> — both rows kept on tick 1, snapshot.2 renewed, growth on tick 2.
fr3_expect() {
    case "$(tk 1 state)" in
        off|"") fail "FR3 $1 tick 1 writes a state other than off" "state=$(tk 1 state) err=$(printf '%q' "$ERR")" ;;
        *) pass "FR3 $1 tick 1 writes a state other than off" ;;
    esac
    expect_eq "FR3 $1 tick 1 keeps run 1's width and ssthresh" "4 15 8 slow-start" "$(trow 1 1)"
    expect_eq "FR3 $1 tick 1 keeps run 2's width and ssthresh" "2 15 7 slow-start" "$(trow 1 2)"
    local w; w="$(kv_of "$OUT" snap1.wall)"
    if [[ "$w" =~ ^[0-9]+$ ]] && [ "$w" -ge "$2" ]; then pass "FR3 $1 tick 1 renews load/snapshot.2"; else fail "FR3 $1 tick 1 renews load/snapshot.2" "wall=$w floor=$2"; fi
    expect_eq "FR3 $1 tick 2 measures: state ok" "ok" "$(tk 2 state)"
    expect_eq "FR3 $1 tick 2 grows run 1 to its share 8" "8 15 8 per-run-cap" "$(trow 2 1)"
    expect_eq "FR3 $1 tick 2 doubles run 2 to 4" "4 15 7 slow-start" "$(trow 2 2)"
}

case_begin "legacy-off-sample" "bin/lib/test-host-load.sh"
# ── FR3 a fresh state=off sample left by the switch: one tick holds the rows, then growth ─
FR3_FLOOR=$((($(now_epoch) - 5) * 1000))
# (a) no load/snapshot.2 at all (the switch was off since the host first ran).
FR3A="$(new_cache)"
fr_legacy "$FR3A"
AL_NO_SEED=1 al_drv "$FR3A" "$(new_snaps)" -- "$FR3_SNIPPET"
fr3_expect "(a) no snapshot.2:" "$FR3_FLOOR"
# (b) a load/snapshot.2 one hour old (taken before the switch was set to off).
FR3B="$(new_cache)"
fr_legacy "$FR3B"
mkdir -p "$FR3B/load"
RUN_ALL_CACHE_DIR="$FR3B" LS2_IDLE_BACKDATE_MS=3600000 bash "$LS2_IDLE_PROBE" > "$FR3B/load/snapshot.2"
al_drv "$FR3B" "$(new_snaps)" -- "$FR3_SNIPPET"
fr3_expect "(b) snapshot.2 one hour old:" "$FR3_FLOOR"
case_ran FR3
case_end

case_begin "no-switch-resolver" "bin/lib/run-all-parallelism.sh"
# ── FR4 the libs define no resolver of the switch ───────────────────────────
FR4_FNS="$(bash -c '. "$1" 2>/dev/null; . "$2" 2>/dev/null; declare -F run_all_auto_config _thl_load_on' _ "$PAR_LIB" "$LANES_LIB" 2>/dev/null)" # retired-key-compat #2687
FR4_CTRL="$(bash -c '. "$1" 2>/dev/null; . "$2" 2>/dev/null; declare -F thl_max_lanes_per_host' _ "$PAR_LIB" "$LANES_LIB" 2>/dev/null)"
expect_eq "FR4 control: the lanes lib loads (thl_max_lanes_per_host)" "thl_max_lanes_per_host" "$FR4_CTRL"
expect_eq "FR4 no switch resolver is defined" "" "$FR4_FNS"
case_ran FR4
case_end

case_begin "suite-integrity" "bin/lib/test-host-load.sh"
CASE_MISSING=""
for _c in FR1 FR2 FR3 FR4; do
    case " $CASE_RAN " in *" $_c "*) ;; *) CASE_MISSING="${CASE_MISSING:+$CASE_MISSING }$_c" ;; esac
done
expect_eq "CASE1 every planned case id ran" "" "$CASE_MISSING"
case_end

echo "Results: $PASS passed, $FAIL failed, $SKIP skipped"
[[ "$FAIL" -eq 0 ]]
