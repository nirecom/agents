#!/usr/bin/env bash
# tests/bin/feature-2687-test-host-lanes-share/exit-paths-cases.sh — FS12, FS13, FS16, FS27:
# exit paths leave nothing, the start-time wait, the deadline-bounded mid-run wait, a second INT
# during cleanup. Since #2692 the
# widths come from the rows the heartbeat tick writes (the idle probe measures no outside load), so
# the cases that need a row run a 1 s heartbeat.

case_begin "run-all-exit-paths" "tests/run-all.sh"

# ── FS12 grow -> shrink, then INT; and a normal end: nothing of the run is left ─
r_reset; TEST_MAX_LANES_PER_HOST=12; TEST_LANES_LOAD_PROBE_CMD="$LS2_IDLE_PROBE"; TEST_LANES_WAIT_CAP=30; TEST_LANES_WAIT_INTERVAL=1; TEST_LANES_HEARTBEAT=1
FS12_LOG="$FX_TMP_ROOT/fs12.log"; rm -f "$FS12_LOG"
FS12R="$(fs_root 40 c "$FS12_LOG" 2)"
_n="$(now_epoch)"
FS12_EARLY="$LIVE_SLEEP.$((_n - 100)).1201"
mk_presence "$FX_CACHE_DIR" "$FS12_EARLY" "$LIVE_SLEEP" "$((_n - 100))" 12 1000
FS12_ERR="$FX_TMP_ROOT/fs12.err"
fx_exec_bg "$FS12R" "$FX_TMP_ROOT/fs12.out" "$FS12_ERR" --lanes 11 --all; FS12_P="$FX_BG_PID"
fx_wait_file 20 "$FS12R/pids/c1.self"
rm -rf "$FX_CACHE_DIR/runs/run.$FS12_EARLY"
# Slow start from 4: the heartbeat tick (idle probe) writes the rows, and the run reaches 11 alone.
if wait_grep 30 "$FS12_ERR" "-> 11 (per-run lane cap 11 among 1 runs"; then
    pass "FS12 the run grows by slow start to 11 once the earlier run leaves"
    _n="$(now_epoch)"
    FS12_LATE="$LIVE_SLEEP.$((_n + 100)).1202"
    mk_presence "$FX_CACHE_DIR" "$FS12_LATE" "$LIVE_SLEEP" "$((_n + 100))" 12 1000
    wait_grep 20 "$FS12_ERR" "lanes: width 11 -> 6 (per-run lane cap 6 among 2 runs, decided by per-run-cap)" \
        && pass "FS12 the run shrinks 11 -> 6 at once when a later run appears" \
        || fail "FS12 no 'lanes: width 11 -> 6 (per-run lane cap 6 among 2 runs, decided by per-run-cap)' line" "err=$(printf '%q' "$(cat "$FS12_ERR")")"
else
    fail "FS12 no '-> 11 (per-run lane cap 11 among 1 runs' line within 30s (not implemented?)" "err=$(printf '%q' "$(cat "$FS12_ERR")")"
    FS12_LATE=""
fi
grep -qF "lanes: width 4 -> " "$FS12_ERR" && pass "FS12 the first growth starts from the start width 4" \
    || fail "FS12 no 'lanes: width 4 -> ' line (the run did not start at 4)" "err=$(printf '%q' "$(cat "$FS12_ERR")")"
kill -INT "$FS12_P" 2>/dev/null
# One INT only: let its cleanup finish before bg_stop, whose 2 s grace would send a second INT.
fx_wait_gone 15 "$FS12_P"
bg_stop "$FS12_P" "$FS12R"
assert_eq "FS12 INT: no lane left" "" "$(lane_names "$FX_CACHE_DIR")"
assert_eq "FS12 INT: only the fake later record is left" "${FS12_LATE:+run.$FS12_LATE}" "$(run_names "$FX_CACHE_DIR")"
r_reset; TEST_MAX_LANES_PER_HOST=12; TEST_LANES_LOAD_PROBE_CMD="$LS2_IDLE_PROBE"; TEST_LANES_WAIT_CAP=30; TEST_LANES_WAIT_INTERVAL=1; TEST_LANES_HEARTBEAT=1
FS12N="$(fs_root 24 d "$FX_TMP_ROOT/fs12n.log" 1)"
_n="$(now_epoch)"
FS12N_EARLY="$LIVE_SLEEP.$((_n - 100)).1203"
mk_presence "$FX_CACHE_DIR" "$FS12N_EARLY" "$LIVE_SLEEP" "$((_n - 100))" 12 1000
fx_exec_bg "$FS12N" "$FX_TMP_ROOT/fs12n.out" "$FX_TMP_ROOT/fs12n.err" --lanes 11 --all; FS12N_P="$FX_BG_PID"
fx_wait_file 20 "$FS12N/pids/d1.self"
rm -rf "$FX_CACHE_DIR/runs/run.$FS12N_EARLY"
fx_wait_gone 60 "$FS12N_P" || fx_kill_tree "$FS12N_P"
wait "$FS12N_P"; _rc=$?
assert_eq "FS12 normal end: rc 0" "0" "$_rc"
assert_eq "FS12 normal end: no lane left" "" "$(lane_names "$FX_CACHE_DIR")"
assert_eq "FS12 normal end: no presence record left" "" "$(run_names "$FX_CACHE_DIR")"
grep -qE "lanes: width 4 -> ([5-9]|1[01]) " "$FX_TMP_ROOT/fs12n.err" && pass "FS12 normal end: the run grew from 4 on the way" \
    || fail "FS12 normal end: no 'lanes: width 4 -> <5..11>' growth line" "err=$(printf '%q' "$(cat "$FX_TMP_ROOT/fs12n.err")")"
case_ran FS12

# ── FS13 the start-time per-run-cap-0 wait ───────────────────────────────────
r_reset; TEST_MAX_LANES_PER_HOST=2; TEST_LANES_LOAD_PROBE_CMD="$LS2_IDLE_PROBE"; TEST_LANES_WAIT_CAP=30; TEST_LANES_WAIT_INTERVAL=1
# The waiting run follows its own row 0 and gets a width only at the next sample, so the
# heartbeat must be well under the wait cap.
TEST_LANES_HEARTBEAT=1
FS13R="$(fs_root 1 e "$FX_TMP_ROOT/fs13.log" 0)"
_n="$(now_epoch)"
FS13_EARLY="$LIVE_SLEEP.$((_n - 100)).1301"
mk_presence "$FX_CACHE_DIR" "$FS13_EARLY" "$LIVE_SLEEP" "$((_n - 100))" 2 1000
mk_slot "$FX_CACHE_DIR" 1 "$LIVE_SLEEP" "$FS13_EARLY"
FS13_ERR="$FX_TMP_ROOT/fs13.err"
fx_exec_bg "$FS13R" "$FX_TMP_ROOT/fs13.out" "$FS13_ERR" --all; FS13_P="$FX_BG_PID"
if wait_grep 10 "$FS13_ERR" "[lanes] waiting"; then
    pass "FS13 pool 1 held by an earlier run (headroom 0): the later run prints the waiting line"
    [ -e "$FS13R/pids/e1.self" ] && fail "FS13 a test started while the start width was 0" || pass "FS13 no test starts while waiting"
else
    fail "FS13 no '[lanes] waiting' line within 10s" "err=$(printf '%q' "$(cat "$FS13_ERR")")"
fi
rm -rf "$FX_CACHE_DIR/runs/run.$FS13_EARLY" "$FX_CACHE_DIR/slots/lane.1"
fx_wait_gone 30 "$FS13_P" || fx_kill_tree "$FS13_P"
wait "$FS13_P"; _rc=$?
assert_eq "FS13 the earlier run leaves: the waiting run proceeds and exits 0" "0" "$_rc"
assert_eq "FS13 its test ran" "1" "$(fx_peak_starts "$FX_TMP_ROOT/fs13.log")"
r_reset; TEST_MAX_LANES_PER_HOST=2; TEST_LANES_LOAD_PROBE_CMD="$LS2_IDLE_PROBE"; TEST_LANES_WAIT_CAP=3; TEST_LANES_WAIT_INTERVAL=1
_n="$(now_epoch)"
mk_presence "$FX_CACHE_DIR" "$FS13_EARLY" "$LIVE_SLEEP" "$((_n - 100))" 2 1000
mk_slot "$FX_CACHE_DIR" 1 "$LIVE_SLEEP" "$FS13_EARLY"
fx_exec "$FS13R" 60 "$FX_TMP_ROOT/fs13c.out" "$FX_TMP_ROOT/fs13c.err" --all; _rc=$?
assert_eq "FS13 the earlier run stays: exit 4 at the wait cap" "4" "$_rc"
assert_eq "FS13 exit 4 leaves only the earlier record" "run.$FS13_EARLY" "$(run_names "$FX_CACHE_DIR")"
assert_eq "FS13 exit 4 leaves only the earlier run's lane" "lane.1" "$(lane_names "$FX_CACHE_DIR")"
case_ran FS13

# ── FS16 the mid-run per-run-cap-0 wait obeys --deadline (exit 3, nothing left) ─
r_reset; TEST_MAX_LANES_PER_HOST=2; TEST_LANES_LOAD_PROBE_CMD="$LS2_IDLE_PROBE"; TEST_LANES_WAIT_CAP=30; TEST_LANES_WAIT_INTERVAL=1
# The heartbeat tick (idle probe) writes the own row 0 once the earlier record appears.
TEST_LANES_HEARTBEAT=1
FS16R="$(fs_root 2 g "$FX_TMP_ROOT/fs16.log" 3)"
FS16_ERR="$FX_TMP_ROOT/fs16.err"
fx_exec_bg "$FS16R" "$FX_TMP_ROOT/fs16.out" "$FS16_ERR" --all --deadline 8; FS16_P="$FX_BG_PID"
fx_wait_file 20 "$FS16R/pids/g1.self"
_n="$(now_epoch)"
FS16_EARLY="$LIVE_SLEEP.$((_n - 100)).1602"
mk_presence "$FX_CACHE_DIR" "$FS16_EARLY" "$LIVE_SLEEP" "$((_n - 100))" 2 1000
fx_wait_gone 30 "$FS16_P" || fx_kill_tree "$FS16_P"
wait "$FS16_P"; _rc=$?
bg_stop "$FS16_P" "$FS16R"
assert_eq "FS16 an earlier run takes pool 1 mid-run: the deadline ends the wait with exit 3" "3" "$_rc"
grep -qF "per-run lane cap 0 among 2 runs" "$FS16_ERR" && pass "FS16 the run reached the per-run-cap-0 dispatch wait" \
    || fail "FS16 no 'per-run lane cap 0 among 2 runs' line (the deadline hit elsewhere?)" "err=$(printf '%q' "$(cat "$FS16_ERR")")"
grep -qF "deadline of 8s exceeded" "$FS16_ERR" && pass "FS16 stderr names the exceeded deadline" \
    || fail "FS16 no 'deadline of 8s exceeded' line" "err=$(printf '%q' "$(cat "$FS16_ERR")")"
[ -e "$FS16R/pids/g2.self" ] && fail "FS16 the second test started while the per-run lane cap was 0" \
    || pass "FS16 no test starts during the bounded wait"
assert_eq "FS16 exit 3 leaves only the earlier record" "run.$FS16_EARLY" "$(run_names "$FX_CACHE_DIR")"
assert_eq "FS16 exit 3 leaves no lane" "" "$(lane_names "$FX_CACHE_DIR")"
case_ran FS16

# ── FS27 a second INT while cleanup is still running: nothing of the run is left ─
# The test's TERM trap marks that cleanup_all has begun; a PATH sleep stub then stretches its
# grace sleep to 5 s, so the second INT lands inside cleanup on every run, not by timing luck.
r_reset; TEST_MAX_LANES_PER_HOST=12; TEST_LANES_LOAD_PROBE_CMD="$LS2_IDLE_PROBE"
FS27R="$(FX_WITH_LANES=1 fx_new_root)"
FS27_TERM="$FS27R/cleanup-term"; FS27_SLOW="$FS27R/cleanup-slow"; FS27_STUB="$FX_TMP_ROOT/fs27-stub"
mkdir -p "$FS27_STUB"
printf '#!%s\nif [ -e %q ]; then : > %q; exec %q 5; fi\nexec %q "$@"\n' "$(type -P bash)" \
    "$FS27_TERM" "$FS27_SLOW" "$(type -P sleep)" "$(type -P sleep)" > "$FS27_STUB/sleep"
chmod +x "$FS27_STUB/sleep"
{
    printf '#!/usr/bin/env bash\n# Tests: tests/run-all.sh\n# Tags: fixture, scope:issue-specific\n'
    printf 'echo "$$" > %q\n' "$FS27R/pids/k1.self"
    printf 'trap %q TERM\n' ": > $(printf '%q' "$FS27_TERM"); exit 143"
    printf 'sleep 30 &\necho "$!" > %q\nwait "$!"\n' "$FS27R/pids/k1.sleep"
} > "$FS27R/tests/bin/k1.sh"
chmod +x "$FS27R/tests/bin/k1.sh" 2>/dev/null || true
FS27_PREFIX="$FX_PATH_PREFIX"; FX_PATH_PREFIX="$FS27_STUB:$FS27_PREFIX"
fx_exec_bg "$FS27R" "$FX_TMP_ROOT/fs27.out" "$FX_TMP_ROOT/fs27.err" --lanes 2 --all; FS27_P="$FX_BG_PID"
FX_PATH_PREFIX="$FS27_PREFIX"
fx_wait_file 20 "$FS27R/pids/k1.sleep"
[[ -n "$(lane_names "$FX_CACHE_DIR")" && -n "$(run_names "$FX_CACHE_DIR")" ]] \
    && pass "FS27 the run holds a lane and its presence record before the first INT" \
    || fail "FS27 no lane or presence record while the test runs" "lanes=[$(lane_names "$FX_CACHE_DIR")] runs=[$(run_names "$FX_CACHE_DIR")]"
kill -INT "$FS27_P" 2>/dev/null
if fx_wait_file 10 "$FS27_SLOW" && fx_pid_alive "$FS27_P"; then
    pass "FS27 cleanup is in progress (the test got TERM, the grace sleep runs) when the second INT is sent"
else
    fail "FS27 cleanup never reached its grace sleep within 10s" "err=$(printf '%q' "$(cat "$FX_TMP_ROOT/fs27.err")")"
fi
kill -INT "$FS27_P" 2>/dev/null
fx_wait_gone 20 "$FS27_P" || fx_kill_tree "$FS27_P"
wait "$FS27_P"; _rc=$?
bg_stop "$FS27_P" "$FS27R"
assert_eq "FS27 second INT inside cleanup: exit 130" "130" "$_rc"
assert_eq "FS27 second INT inside cleanup: no lane left" "" "$(lane_names "$FX_CACHE_DIR")"
assert_eq "FS27 second INT inside cleanup: no presence record left" "" "$(run_names "$FX_CACHE_DIR")"
case_ran FS27

r_reset
case_end

grp_done exit-paths-cases.sh
