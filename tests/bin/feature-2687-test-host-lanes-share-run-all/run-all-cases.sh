#!/usr/bin/env bash
# tests/bin/feature-2687-test-host-lanes-share-run-all/run-all-cases.sh — FS8: two concurrent
# run-alls share the pool. Since #2692 the widths come from the rows the heartbeat tick writes (the
# idle probe measures no outside load). FS23: a new sample widens or narrows the run while every
# test entry still runs. The exit paths (FS12, FS13, FS16) live in feature-2687-test-host-lanes-share/.

case_begin "run-all-per-run-cap" "tests/run-all.sh"

# ── FS8 two concurrent run-alls never exceed the pool together, and both progress ─
# B arrives while A holds all 3 lanes, waits at start for a free lane, and starts only once the
# tick shrinks A to 2 and a running A test ends (running tests are never stopped). A's 12 tests
# of 2 s keep it busy for about 10 s after that, so B's first start falls inside A even on a
# loaded host; the 2 s heartbeat gives the tick a 4 s write window there.
r_reset; TEST_MAX_LANES_PER_HOST=4; TEST_LANES_LOAD_PROBE_CMD="$LS2_IDLE_PROBE"; TEST_LANES_WAIT_CAP=60; TEST_LANES_WAIT_INTERVAL=1
TEST_LANES_HEARTBEAT=2
FS8_LOG="$FX_TMP_ROOT/fs8.log"; rm -f "$FS8_LOG"
FS8A="$(fs_root 12 a "$FS8_LOG" 2)"
FS8B="$(fs_root 6 b "$FS8_LOG" 2)"
FS8A_ERR="$FX_TMP_ROOT/fs8a.err"; FS8B_ERR="$FX_TMP_ROOT/fs8b.err"
fx_exec_bg "$FS8A" "$FX_TMP_ROOT/fs8a.out" "$FS8A_ERR" --lanes 12 --all; FS8_PA="$FX_BG_PID"
fx_wait_file 20 "$FS8A/pids/a3.self"
fx_exec_bg "$FS8B" "$FX_TMP_ROOT/fs8b.out" "$FS8B_ERR" --lanes 6 --all; FS8_PB="$FX_BG_PID"
fx_wait_gone 90 "$FS8_PA" "$FS8_PB" || { fx_kill_tree "$FS8_PA"; fx_kill_tree "$FS8_PB"; }
wait "$FS8_PA"; _ra=$?
wait "$FS8_PB"; _rb=$?
assert_eq "FS8 run A exits 0" "0" "$_ra"
assert_eq "FS8 run B exits 0" "0" "$_rb"
assert_eq "FS8 all 18 tests started" "18" "$(fx_peak_starts "$FS8_LOG")"
_pk="$(log_peak "$FS8_LOG")"
[ "$_pk" -le 3 ] && pass "FS8 the two runs together stay within pool 3 (peak $_pk)" \
    || fail "FS8 combined peak $_pk exceeds the pool 3"
assert_eq "FS8 the runs overlap (the later run gets its per-run lane cap, not the leftovers)" "1" "$(log_overlap "$FS8_LOG" a b)"
_wl="$(grep -nF "[lanes] waiting for a free lane (2 runs share 3 lanes)" "$FS8B_ERR" | head -n 1)"; _wl="${_wl%%:*}"
_sl="$(grep -nE "lanes: lanes [0-9]+ (of requested|as requested)" "$FS8B_ERR" | head -n 1)"; _sl="${_sl%%:*}"
[ -n "$_wl" ] && [ -n "$_sl" ] && [ "$_wl" -lt "$_sl" ] \
    && pass "FS8 (a) run B waits at width 0 for a free lane before its start note" \
    || fail "FS8 (a) no '[lanes] waiting for a free lane (2 runs share 3 lanes)' line before B's 'lanes: lanes' note" "err=$(printf '%q' "$(cat "$FS8B_ERR")")"
grep -qF "lanes: width 3 -> 2 (per-run lane cap 2 among 2 runs, decided by per-run-cap)" "$FS8A_ERR" \
    && pass "FS8 (b) run A shrinks 3 -> 2 by the per-run lane cap once B appears" \
    || fail "FS8 (b) no 'lanes: width 3 -> 2 (per-run lane cap 2 among 2 runs, decided by per-run-cap)' line" "err=$(printf '%q' "$(cat "$FS8A_ERR")")"
read -r _amax _bin <<< "$(log_order "$FS8_LOG" a b)"
assert_eq "FS8 (c) B's first test starts before A's last test ends (B starts inside A)" "1" "$_bin"
[ "$_amax" -le 2 ] && pass "FS8 (c) while B runs, A keeps at most 2 tests inside (max $_amax)" \
    || fail "FS8 (c) A had $_amax tests inside while B ran (the shrink to 2 did not hold)" "log=$(printf '%q' "$(cat "$FS8_LOG")")"
assert_eq "FS8 no lane left" "" "$(lane_names "$FX_CACHE_DIR")"
assert_eq "FS8 no presence record left" "" "$(run_names "$FX_CACHE_DIR")"
case_ran FS8

case_end

case_begin "run-all-rebalance-on-sample" "tests/run-all.sh"

# ── FS23 a new sample re-evaluates the width while every test entry still runs
# A pre-written pool-1 sample without an own row starts the run at width 1; heartbeat 30 and a
# held load/.claim keep the run's own tick off the samples this case writes. Tests h1-h3 sleep
# 10 s, h4 1 s. Both reap paths of reap_wait run (RUN_ALL_REAP=waitn and fifo).
fs23_pass() {
    local m="$1" log="$FX_TMP_ROOT/fs23-$1.log" err="$FX_TMP_ROOT/fs23-$1.err" root p tok at grown=0 rc in4
    r_reset; TEST_MAX_LANES_PER_HOST=12; TEST_LANES_LOAD_PROBE_CMD="$LS2_IDLE_PROBE"; TEST_LANES_WAIT_CAP=30; TEST_LANES_WAIT_INTERVAL=1; TEST_LANES_HEARTBEAT=30
    RUN_ALL_REAP="$m"; rm -f "$log"
    root="$(fs_root 3 h "$log" 10)"; fs_dummy "$root" h4 h "$log" 1
    ls2_write "$FX_CACHE_DIR" 0 pool=1
    hold_claim "$FX_CACHE_DIR"
    fx_exec_bg "$root" "$FX_TMP_ROOT/fs23-$m.out" "$err" --lanes 4 --all; p="$FX_BG_PID"
    if fx_wait_file 20 "$root/pids/h1.self"; then
        grep -qF "reap: $m" "$err" && grep -qF "lanes: lanes 1 of requested 4" "$err" && pass "FS23 [$m] setup: reap $m, the run starts at width 1" \
            || fail "FS23 [$m] setup: not reap $m at width 1" "err=$(printf '%q' "$(cat "$err")")"
        sleep 1
        grep -qF "lanes: width" "$err" && fail "FS23 [$m] control: a width line appeared without a new sample" "err=$(printf '%q' "$(cat "$err")")" \
            || pass "FS23 [$m] control: without a new sample no width line appears before a test entry ends"
        [ -e "$root/pids/h2.self" ] && fail "FS23 [$m] control: a second test started without a new sample" \
            || pass "FS23 [$m] control: without a new sample no second test starts"
        tok="$(run_names "$FX_CACHE_DIR")"; tok="${tok#run.}"
        ls2_write "$FX_CACHE_DIR" 0 pool=3 -- "$tok=3 15 3 per-run-cap"; at="$(ls2_key "$FX_CACHE_DIR" measured_at)"
        if wait_grep 6 "$err" "[run-all] lanes: width 1 -> 3"; then
            pass "FS23 [$m] a new sample with row 3 widens the run 1 -> 3 while its first test still runs"
            grown=1
            fx_wait_file 5 "$root/pids/h3.self"
            while [ "$(now_epoch)" -le "$at" ]; do sleep 0.2; done
            ls2_write "$FX_CACHE_DIR" 0 pool=1 -- "$tok=1 15 1 per-run-cap"
            wait_grep 5 "$err" "[run-all] lanes: width 3 -> 1" \
                && pass "FS23 [$m] a later sample with row 1 narrows the run 3 -> 1 while 3 tests run" \
                || fail "FS23 [$m] no '[run-all] lanes: width 3 -> 1' line within 5s of the row-1 sample (not implemented yet)" "err=$(printf '%q' "$(cat "$err")")"
        else
            fail "FS23 [$m] no '[run-all] lanes: width 1 -> 3' line within 6s of a new sample while every test entry runs (not implemented yet)" "err=$(printf '%q' "$(cat "$err")")"
        fi
    else
        fail "FS23 [$m] setup: the first test never started" "err=$(printf '%q' "$(cat "$err")")"
    fi
    if [ "$grown" = 1 ]; then
        fx_wait_gone 40 "$p" || fx_kill_tree "$p"
        wait "$p"; rc=$?
        assert_eq "FS23 [$m] no running test is stopped: the run exits 0" "0" "$rc"
        assert_eq "FS23 [$m] all 4 tests ran to their end" "4" "$(grep -c '^-h ' "$log" 2>/dev/null)"
        assert_eq "FS23 [$m] the 2nd and 3rd tests start before the first one ends" "3" \
            "$(awk '$1 == "-h" { exit } $1 == "+h" { n++ } END { print n + 0 }' "$log")"
        # Width 1 after the shrink: the 4th test starts only once all 3 earlier tests have ended.
        in4="$(awk '$1 == "+h" { s++; if (s == 4) { print n; f = 1; exit } n++ } $1 == "-h" { n-- } END { if (!f) print "none" }' "$log")"
        assert_eq "FS23 [$m] the 4th test starts with 0 tests in flight (width 1)" "0" "$in4"
    else
        kill -INT "$p" 2>/dev/null
    fi
    bg_stop "$p" "$root"
    assert_eq "FS23 [$m] no lane left" "" "$(lane_names "$FX_CACHE_DIR")"
}
fs23_pass waitn
fs23_pass fifo
unset RUN_ALL_REAP
case_ran FS23

r_reset
case_end

grp_done run-all-cases.sh
