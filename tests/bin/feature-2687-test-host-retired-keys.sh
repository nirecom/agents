#!/usr/bin/env bash
# tests/bin/feature-2687-test-host-retired-keys.sh — #2687: the retired max-lanes keys warn, are ignored and never reach a test.
# Tests: bin/lib/test-host-retired-keys.sh, tests/run-all.sh, bin/lib/test-host-lanes.sh
# Tags: TL2, scope:issue-specific, lanes
# Serial: fixture run-all launches hold lanes and the sampler ticks age samples against wall-clock heartbeats
# RK1 one warning per key and source; RK2 none; RK3 a nested run skips; RK4 child env; RK5-RK7 old keys
# ignored; RK8/RK9 pre-#2687 samples keep rows. The .env helper alone: feature-2687-test-host-retired-keys.js.
# TL3 gap (what this test does NOT catch):
# - a real shell profile exporting a retired key into an interactive /run-tests session
# Mitigation: export one retired key in a terminal, run bash tests/run-all.sh once and read line 1 of stderr.

set -uo pipefail

AGENTS_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# shellcheck source=../lib/harness.sh
source "$AGENTS_ROOT/tests/lib/harness.sh"
PAR_LIB="$AGENTS_ROOT/bin/lib/run-all-parallelism.sh"
LANES_LIB="$AGENTS_ROOT/bin/lib/test-host-lanes.sh"
ALLOC_LIB="$AGENTS_ROOT/bin/lib/test-host-alloc.sh"
SAMPLE_LIB="$AGENTS_ROOT/bin/lib/test-host-load-sample.sh"
RUN_TIMEOUT="$AGENTS_ROOT/bin/run-with-timeout.sh"
HELPER_JS="$AGENTS_ROOT/bin/lib/test-host-retired-keys.js"
# shellcheck source=../lib/load-sample2-fixture.sh
source "$AGENTS_ROOT/tests/lib/load-sample2-fixture.sh"

expect_eq() {
    if [[ "$2" == "$3" ]]; then pass "$1"; else fail "$1" "want=$(printf '%q' "$2") got=$(printf '%q' "$3") rc=${RC:-} err=$(printf '%q' "${ERR:-}")"; fi
}

TMPDIR_BASE="$(mktemp -d)"
readonly TMPDIR_BASE
LIVE_SLEEP=""
rk_cleanup() { [ -n "$LIVE_SLEEP" ] && kill "$LIVE_SLEEP" 2>/dev/null; declare -F fx_cleanup >/dev/null && fx_cleanup; rm -rf "$TMPDIR_BASE"; }
trap rk_cleanup EXIT

export WORKFLOW_STATE_DIR="$TMPDIR_BASE/workflow"
export WORKFLOW_PLANS_DIR="$TMPDIR_BASE/plans"
export CLAUDE_TRANSCRIPT_BASE_DIR="$TMPDIR_BASE/transcripts"
mkdir -p "$WORKFLOW_STATE_DIR" "$WORKFLOW_PLANS_DIR" "$CLAUDE_TRANSCRIPT_BASE_DIR"
unset CLAUDE_CODE_SESSION_ID
unset TEST_LANES_HELD TEST_LANES TEST_LANES_TTL TEST_LANES_HEARTBEAT TEST_LANES_WAIT_INTERVAL
unset TEST_LANES_WAIT_CAP TEST_MAX_LANES_PER_HOST
unset TEST_LANES_LOAD_PROBE_CMD RUN_ALL_LANES_LIB GIT_DIR GIT_WORK_TREE
export RUN_ALL_CACHE_DIR="$TMPDIR_BASE/default-cache"
# A nonexistent resolver skips the .env layer, so the developer's real .env never decides a limit.
export RUN_ALL_CONFIG_VAR_CMD="$TMPDIR_BASE/no-such-config-var-cmd"
# Cases that test the .env detection point this at the real helper over a fixture directory.
export RUN_ALL_RETIRED_KEYS_CMD=true
NEUTRAL_DIR="$TMPDIR_BASE/neutral"
mkdir -p "$NEUTRAL_DIR"
sleep 600 &
LIVE_SLEEP=$!
grp_done() { :; }
CASE_RAN=""
CASE_WANT=""
case_ran() { CASE_RAN="${CASE_RAN} $1"; }

# shellcheck source=feature-2692-test-host-alloc/_fixture.sh
. "$AGENTS_ROOT/tests/bin/feature-2692-test-host-alloc/_fixture.sh"
# shellcheck source=../tests/feature-1832-run-all-parallel/_lib.sh
. "$AGENTS_ROOT/tests/tests/feature-1832-run-all-parallel/_lib.sh"
fx_init "feature-2687-test-host-retired-keys"
trap rk_cleanup EXIT
# Set after fx_init, so fx_exec passes them to every fixture run-all.
RUN_ALL_CONFIG_VAR_CMD="$TMPDIR_BASE/no-such-config-var-cmd"
TEST_MAX_LANES_PER_HOST=4
RUN_ALL_RETIRED_KEYS_CMD=true

# maint <cache> <n> — mark run n's presence record as the maintenance class.
maint() { printf 'class=maintenance\n' >> "$1/runs/run.$(tok "$2")/owner"; }
# field <row> <k> — the k-th word of a row.
field() { local -a w; read -r -a w <<< "$1"; printf '%s' "${w[$(($2 - 1))]:-}"; }
HOST_SNIP='printf "host=%s/%s\n" "$THL_MAX_LANES_PER_HOST" "$THL_MAX_LANES_PER_HOST_SOURCE"'
# A fixture run-all over one dummy test.
RK_ROOT="$(FX_WITH_LANES=1 fx_new_root)"
fx_add_dummy "$RK_ROOT" "d1" --lines 1
# rk_helper <dir> — the real helper, reading only <dir>/.env and <dir>/.env.local.
rk_helper() { printf 'env AGENTS_MAIN_ROOT=%s node %s %s' "$(np "$1")" "$(np "$HELPER_JS")" "$(np "$1")"; }
# rk_envdir — an empty fixture directory for .env and .env.local.
rk_envdir() { mktemp -d "$FX_TMP_ROOT/envXXXXXX"; }
# rk_exec <root> <out> <err> [VAR=VAL ...] — one fixture run-all with extra control vars; sets RK_RC.
rk_exec() {
    local root="$1" o="$2" e="$3"; shift 3
    RK_RC=0
    ( [ "$#" -eq 0 ] || export "$@"; fx_exec "$root" 120 "$o" "$e" --all ) || RK_RC=$?
}
# rk_ran <label> <out> <n> — a warning must not stop the run: exit 0 and n tests executed.
rk_ran() {
    expect_eq "$1: the run passed and executed its tests" "rc=0 executed=$3" "rc=$RK_RC executed=$(fx_contract_field "$2" EXECUTED)"
}

case_begin "pin-new-key" "bin/lib/test-host-lanes.sh"
# ── RK6a the new host key still pins, from env and from .env ─
PC="$(new_cache)"; mk_record "$PC"
al_drv "$PC" "$(new_snaps)" "TEST_MAX_LANES_PER_HOST=2" -- "$HOST_SNIP"
expect_eq "RK6a TEST_MAX_LANES_PER_HOST=2 in the environment gives 2/env" "2/env" "$(kv_of "$OUT" host)"
DOT_NEW="$TMPDIR_BASE/dotenv-new-key.sh"
printf '%s\n' '#!/usr/bin/env bash' '[ "$1" = TEST_MAX_LANES_PER_HOST ] && printf "2\n"' 'exit 0' > "$DOT_NEW"
chmod +x "$DOT_NEW"
al_drv "$PC" "$(new_snaps)" "TEST_MAX_LANES_PER_HOST=" "RUN_ALL_CONFIG_VAR_CMD=$DOT_NEW" -- "$HOST_SNIP"
expect_eq "RK6a TEST_MAX_LANES_PER_HOST=2 in .env gives 2/dotenv" "2/dotenv" "$(kv_of "$OUT" host)"
case_ran RK6a
CASE_WANT="$CASE_WANT RK6a"
case_end

# --- BEGIN temporary: retired TEST_MAX_JOBS_* keys warning, test jobs -> lanes migration added 2026-12-16 ---
# deletion-condition: the user confirms no .env, .env.local or shell profile on any of their hosts still sets a TEST_MAX_JOBS_* key
K1=TEST_MAX_JOBS_PER_HOST
K2=TEST_MAX_JOBS_PER_RUN
K3=TEST_MAX_JOBS_MAINTENANCE
CASE_WANT="$CASE_WANT RK1 RK2 RK3 RK4 RK5 RK6 RK7 RK8"
# wmsg <key> <source> — the one warning line the plan fixes for that key.
wmsg() {
    local tail=""
    [ "$1" = "$K1" ] && tail="rename it to TEST_MAX_LANES_PER_HOST"
    [ "$1" = "$K2" ] && tail="pass --lanes N to tests/run-all.sh instead"
    [ "$1" = "$K3" ] && tail="the test debt audit now shares the lane pool"
    printf '[lanes] %s in %s is retired and ignored; %s' "$1" "$2" "$tail"
}
# rk_expect <label> <source> <out> <err> — exactly one warning line per key, word for word, and no value.
rk_expect() {
    local k n
    rk_ran "$1" "$3" 1
    for k in "$K1" "$K2" "$K3"; do
        n="$(grep -cxF -- "$(wmsg "$k" "$2")" "$4")"
        expect_eq "$1: one exact warning line for $k ($2)" "1" "$n"
        n="$(grep -cF -- "[lanes] $k in " "$4")"
        expect_eq "$1: no other warning line names $k" "1" "$n"
    done
    if grep -qE '739[123]' "$3" "$4"; then fail "$1: no value reaches stdout or stderr" "$(grep -hE '739[123]' "$3" "$4" | head -n 3)"; else pass "$1: no value reaches stdout or stderr"; fi
}
# rk_run <name> [VAR=VAL ...] — one TEST_LANES=off fixture run-all over RK_ROOT; sets RO / RE.
rk_run() {
    local name="$1"; shift
    RO="$FX_TMP_ROOT/rk-$name.out"; RE="$FX_TMP_ROOT/rk-$name.err"
    rk_exec "$RK_ROOT" "$RO" "$RE" TEST_LANES=off "$@"
}

case_begin "warn-each-source" "bin/lib/test-host-retired-keys.sh"
# ── RK1 the four ways a retired key reaches a run, each key with each way ─
D="$(rk_envdir)"; printf '%s=7391\n%s=7392\n%s=7393\n' "$K1" "$K2" "$K3" > "$D/.env"
rk_run dotenv-values "RUN_ALL_RETIRED_KEYS_CMD=$(rk_helper "$D")"
rk_expect "RK1 .env with values" ".env" "$RO" "$RE"
D="$(rk_envdir)"; printf '%s=\n%s=\n%s=\n' "$K1" "$K2" "$K3" > "$D/.env"
rk_run dotenv-empty "RUN_ALL_RETIRED_KEYS_CMD=$(rk_helper "$D")"
rk_expect "RK1 .env with empty values" ".env" "$RO" "$RE"
D="$(rk_envdir)"; printf '%s=7391\n%s=7392\n%s=7393\n' "$K1" "$K2" "$K3" > "$D/.env.local"
rk_run dotenv-local "RUN_ALL_RETIRED_KEYS_CMD=$(rk_helper "$D")"
rk_expect "RK1 .env.local only" ".env" "$RO" "$RE"
rk_run env-values "$K1=7391" "$K2=7392" "$K3=7393"
rk_expect "RK1 the environment with values" "the environment" "$RO" "$RE"
rk_run env-empty "$K1=" "$K2=" "$K3="
rk_expect "RK1 the environment with empty values" "the environment" "$RO" "$RE"
D="$(rk_envdir)"; printf '%s=7391\n%s=7392\n%s=7393\n' "$K1" "$K2" "$K3" > "$D/.env"
rk_run both "RUN_ALL_RETIRED_KEYS_CMD=$(rk_helper "$D")" "$K1=7391" "$K2=7392" "$K3=7393"
rk_expect "RK1 both .env and the environment" ".env and the environment" "$RO" "$RE"
case_ran RK1
case_end

case_begin "no-key-no-warning" "bin/lib/test-host-retired-keys.sh"
# ── RK2 no retired key in .env nor in the environment: no warning line at all ─
D="$(rk_envdir)"; printf 'TEST_MAX_LANES_PER_HOST=4\n' > "$D/.env"
rk_run none "RUN_ALL_RETIRED_KEYS_CMD=$(rk_helper "$D")"
expect_eq "RK2 the run prints no retired-key line" "0" "$(grep -c 'is retired and ignored' "$RE")"
rk_ran "RK2 control" "$RO" 1
case_ran RK2
case_end

case_begin "nested-run-skips-check" "tests/run-all.sh"
# ── RK3 a run inside a lease holder (TEST_LANES_HELD) neither checks nor warns ─
RK3_STUB="$TMPDIR_BASE/count-stub.sh"
printf '%s\n' '#!/usr/bin/env bash' 'printf "x\n" >> "$1"' "printf '%s\\n' '$K2'" > "$RK3_STUB"
RK3_COUNT="$TMPDIR_BASE/count-held"
rk_run held "TEST_LANES_HELD=1" "RUN_ALL_RETIRED_KEYS_CMD=bash $(np "$RK3_STUB") $(np "$RK3_COUNT")" "$K1=7391"
rk_ran "RK3 nested" "$RO" 1
expect_eq "RK3 the nested run never starts the helper" "0" "$(grep -c '' "$RK3_COUNT" 2>/dev/null || printf 0)"
expect_eq "RK3 the nested run prints no retired-key line" "0" "$(grep -c 'is retired and ignored' "$RE")"
RK3_COUNT="$TMPDIR_BASE/count-outer"
rk_run outer "RUN_ALL_RETIRED_KEYS_CMD=bash $(np "$RK3_STUB") $(np "$RK3_COUNT")" "$K2=7392"
rk_ran "RK3 outer" "$RO" 1
expect_eq "RK3 control: the outer run starts the helper once" "1" "$(grep -c '' "$RK3_COUNT" 2>/dev/null || printf 0)"
expect_eq "RK3 control: the key from both places is one line" "1" "$(grep -cxF -- "$(wmsg "$K2" ".env and the environment")" "$RE")"
case_ran RK3
case_end

case_begin "child-env-scrubbed" "tests/run-all.sh"
# ── RK4 the outer run's retired keys never reach a test it launches ─
RK4_ROOT="$(FX_WITH_LANES=1 fx_new_root)"
RK4_SEEN="$FX_TMP_ROOT/rk4-seen"
printf '%s\n' '#!/usr/bin/env bash' '# Tests: tests/run-all.sh' '# Tags: fixture, parallel, scope:issue-specific' \
    "printf '%s|%s|%s\\n' \"\${$K1+set}\" \"\${$K2+set}\" \"\${$K3+set}\" > $(printf '%q' "$RK4_SEEN")" 'exit 0' \
    > "$(fx_dummy_dir "$RK4_ROOT")/childenv.sh"
chmod +x "$(fx_dummy_dir "$RK4_ROOT")/childenv.sh"
rk_exec "$RK4_ROOT" "$FX_TMP_ROOT/rk4.out" "$FX_TMP_ROOT/rk4.err" TEST_LANES=off "$K1=7391" "$K2=7392" "$K3=7393"
rk_ran "RK4" "$FX_TMP_ROOT/rk4.out" 1
if [ -f "$RK4_SEEN" ]; then pass "RK4 control: the child test ran"; else fail "RK4 control: the child test ran" "$(tail -n 5 "$FX_TMP_ROOT/rk4.err")"; fi
expect_eq "RK4 the child sees none of the three keys" "||" "$(cat "$RK4_SEEN" 2>/dev/null)"
case_ran RK4
case_end

case_begin "old-per-run-key-ignored" "tests/run-all.sh"
# ── RK5 the old per-run key leaves the start width and the unlimited notice alone ─
RK5_CPU="$FX_TMP_ROOT/rk5-cpu"; mkdir -p "$RK5_CPU"
printf '#!/bin/sh\nprintf "%%s\\n" 1024\n' > "$RK5_CPU/nproc"; chmod +x "$RK5_CPU/nproc"
RK5_ROOT="$(FX_WITH_LANES=1 fx_new_root)"
for i in 1 2 3 4 5 6; do fx_add_dummy "$RK5_ROOT" "u$i" --lines 1; done
# rk5 <name> [VAR=VAL] — sets R5L (the start width) and R5N (1 when the unlimited notice is there).
rk5() {
    local o="$FX_TMP_ROOT/rk5-$1.out" e="$FX_TMP_ROOT/rk5-$1.err"; shift
    FX_PATH_PREFIX="$RK5_CPU" rk_exec "$RK5_ROOT" "$o" "$e" TEST_MAX_LANES_PER_HOST=8 "$@"
    rk_ran "RK5 ${o##*/}" "$o" 6
    R5L="$(grep -oE '\(lanes=[0-9]+' "$e" | head -n 1 | tr -dc '0-9')"
    R5N="$(grep -cF 'max lanes per run: unlimited (default)' "$e")"
}
rk5 control; RK5_BASE="$R5L"
expect_eq "RK5 control: no --lanes says unlimited per run" "1" "$R5N"
if [ -n "$RK5_BASE" ]; then pass "RK5 control: the run prints its start width"; else fail "RK5 control: the run prints its start width" "no (lanes= in stderr"; fi
rk5 old-key "$K2=2"
expect_eq "RK5 $K2=2 keeps the unlimited notice" "1" "$R5N"
expect_eq "RK5 $K2=2 keeps the start width of the run without it" "${RK5_BASE:-none}" "${R5L:-none}"
case_ran RK5
case_end

case_begin "old-host-key-ignored" "bin/lib/test-host-lanes.sh"
# ── RK6 the old host key, from env or .env, never pins: the record decides ─
PC="$(new_cache)"; mk_record "$PC"
al_drv "$PC" "$(new_snaps)" "TEST_MAX_LANES_PER_HOST=" "$K1=2" -- "$HOST_SNIP"
expect_eq "RK6 $K1=2 in the environment is unused: 16/measured" "16/measured" "$(kv_of "$OUT" host)"
DOT_OLD="$TMPDIR_BASE/dotenv-old-key.sh"
printf '%s\n' '#!/usr/bin/env bash' "[ \"\$1\" = $K1 ] && printf '2\\n'" 'exit 0' > "$DOT_OLD"
chmod +x "$DOT_OLD"
al_drv "$PC" "$(new_snaps)" "TEST_MAX_LANES_PER_HOST=" "RUN_ALL_CONFIG_VAR_CMD=$DOT_OLD" -- "$HOST_SNIP"
expect_eq "RK6 $K1=2 in .env is unused: 16/measured" "16/measured" "$(kv_of "$OUT" host)"
case_ran RK6
case_end

case_begin "old-maintenance-key-ignored" "bin/lib/test-host-lanes.sh"
# ── RK7 a lone maintenance run grows to the pool with or without the old maintenance key ─
# rk7 [VAR=VAL] — the lone maintenance run's tick-1 row after a slow-start row of width 4.
rk7() {
    local c; c="$(new_cache)"
    al_run "$c" 1; maint "$c" 1; al_lanes "$c" 1 4 1
    al_prev "$c" -- "$(row 1 4 15 15 slow-start)"
    al_drv "$c" "$(new_snaps)" "$@" -- 'al_tick 1'
    trow 1 1
}
RK7_BASE="$(rk7)"
RK7_OLD="$(rk7 "$K3=1")"
expect_eq "RK7 $K3=1 gives the row of the run without it" "$RK7_BASE" "$RK7_OLD"
_w="$(field "$RK7_OLD" 1)"
if [[ "$_w" =~ ^[0-9]+$ ]] && [ "$_w" -gt 1 ]; then pass "RK7 the maintenance run is wider than 1"; else fail "RK7 the maintenance run is wider than 1" "row=$RK7_OLD"; fi
if [ "$(field "$RK7_OLD" 4)" = maintenance-cap ]; then fail "RK7 no row is decided by a maintenance cap" "row=$RK7_OLD"; else pass "RK7 no row is decided by a maintenance cap"; fi
case_ran RK7
case_end

case_begin "sample-maintenance-cap-row" "bin/lib/test-host-lanes.sh"
# ── RK8 a sample with a maintenance-cap row (written before #2687) keeps every run's row ─
# rk8 <decided_by of run 1> — runs 1 (maintenance, 4 lanes) and 2 (2 lanes); sets R8_1 / R8_2 / R8_S.
rk8() {
    local c; c="$(new_cache)"
    al_run "$c" 1; maint "$c" 1; al_lanes "$c" 1 4 1; al_run "$c" 2; al_lanes "$c" 2 2 5
    al_prev "$c" -- "$(row 1 4 15 8 "$1")" "$(row 2 2 15 7 slow-start)"
    al_drv "$c" "$(new_snaps)" -- 'al_tick 1'
    R8_1="$(trow 1 1)"; R8_2="$(trow 1 2)"; R8_S="$(tk 1 state)"
}
rk8 slow-start; RK8_CTRL_2="$R8_2"
rk8 maintenance-cap
if [ -n "$R8_1" ]; then pass "RK8 run 1 keeps a row"; else fail "RK8 run 1 keeps a row" "err=$(printf '%q' "$ERR")"; fi
expect_eq "RK8 run 2's row is the row it gets beside a slow-start run 1" "$RK8_CTRL_2" "$R8_2"
expect_eq "RK8 the tick measures (state ok)" "ok" "$R8_S"
case_ran RK8
case_end
# --- END temporary: retired TEST_MAX_JOBS_* keys warning, test jobs -> lanes migration ---

# --- BEGIN temporary: load sample state=off -> always-on sampler migration added 2026-12-16 ---
# deletion-condition: no host using this repository has a load sample written by a checkout older than #2687
CASE_WANT="$CASE_WANT RK9"
case_begin "sample-state-off" "bin/lib/test-host-lanes.sh"
# ── RK9 a fresh state=off sample keeps both runs' rows on the first tick ─
SC="$(new_cache)"
al_run "$SC" 1; al_lanes "$SC" 1 4 1; al_run "$SC" 2; al_lanes "$SC" 2 2 5
al_prev "$SC" state=off host_counter= -- "$(row 1 4 15 8 slow-start)" "$(row 2 2 15 7 slow-start)"
AL_NO_SEED=1 al_drv "$SC" "$(new_snaps)" -- 'al_tick 1'
expect_eq "RK9 tick 1 keeps run 1's row" "4 15 8 slow-start" "$(trow 1 1)"
expect_eq "RK9 tick 1 keeps run 2's row" "2 15 7 slow-start" "$(trow 1 2)"
case_ran RK9
case_end
# --- END temporary: load sample state=off -> always-on sampler migration ---

case_begin "suite-integrity" "tests/run-all.sh"
CASE_MISSING=""
for _c in $CASE_WANT; do
    case " $CASE_RAN " in *" $_c "*) ;; *) CASE_MISSING="${CASE_MISSING:+$CASE_MISSING }$_c" ;; esac
done
expect_eq "CASE1 every planned case id ran" "" "$CASE_MISSING"
case_end

echo "Results: $PASS passed, $FAIL failed, $SKIP skipped"
[[ "$FAIL" -eq 0 ]]
