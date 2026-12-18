#!/usr/bin/env bash
# tests/bin/feature-2687-test-host-lanes-share-rebalance/maintenance-wait-cases.sh — FS24-FS26 (#2488): the start wait
# of a maintenance class run-all when another maintenance run holds the dedicated lane and user runs hold
# the whole pool. Pool 1 (max lanes per host 2): a user run's presence record and lane 1 fill it.

# mw_didx — the dedicated lane index: max(logical CPUs, 1024) + 1 (the driver's nproc is the 1024 shim).
mw_didx() { local c; c="$("$CPU_SHIM_DIR/nproc")"; [ "$c" -ge 1024 ] || c=1024; printf '%s' "$((c + 1))"; }
MW_D="$(mw_didx)"

# mw_fill <cache> <maint:0|1> — fill the pool with a user run, plus (maint=1) a first maintenance run
# holding the dedicated lane. Runs in this shell: MW_MAINT_TOK = the first maintenance run's token.
mw_fill() {
    local c="$1" n ut
    n="$(now_epoch)"
    ut="$LIVE_SLEEP.$((n - 200)).2401"
    mk_presence "$c" "$ut" "$LIVE_SLEEP" "$((n - 200))" 2 1000
    mk_slot "$c" 1 "$LIVE_SLEEP" "$ut"
    MW_MAINT_TOK="$LIVE_SLEEP.$((n - 100)).2402"
    if [ "$2" = 1 ]; then
        mk_presence "$c" "$MW_MAINT_TOK" "$LIVE_SLEEP" "$((n - 100))" 2 1000
        printf 'class=maintenance\n' >> "$c/runs/run.$MW_MAINT_TOK/owner"
        mk_slot "$c" "$MW_D" "$LIVE_SLEEP" "$MW_MAINT_TOK"
    fi
}

MW_SNIP="t0=\$SECONDS; thl_run_all_lease 3 0; rc=\$?
printf 'rc=%s\ng=%s\nsecs=%s\n' \"\$rc\" \"\$THL_GRANTED\" \"\$((SECONDS - t0))\"
printf 'ded=%s\n' \"\$(grep -cx \"token=\$THL_TOKEN\" \"\$THL_CACHE_ROOT/slots/lane.$MW_D/owner\" 2>/dev/null)\"
thl_release_all; exit \"\$rc\""

case_begin "maintenance-wait-retries-dedicated-lane" "bin/lib/test-host-lanes-share.sh"

# ── FS24 the successor maintenance run starts once the first one releases the dedicated lane ─
MW24C="$(new_cache)"
mw_fill "$MW24C" 1
MW24_MAINT_TOK="$MW_MAINT_TOK"
lanes_drv_bg "$MW24C" "$TMPDIR_BASE/fs24.out" "$TMPDIR_BASE/fs24.err" TEST_MAX_LANES_PER_HOST=2 \
    TEST_LANES_CLASS=maintenance TEST_LANES_WAIT_CAP=12 -- "$MW_SNIP"
sleep 3
assert_eq "FS24 the successor is still waiting while the first maintenance run holds the dedicated lane" "" \
    "$(kv_of "$(cat "$TMPDIR_BASE/fs24.out" 2>/dev/null)" rc)"
rm -rf "$MW24C/slots/lane.$MW_D" "$MW24C/runs/run.$MW24_MAINT_TOK"
wait "$BG_PID"; _rc=$?
MW24_OUT="$(cat "$TMPDIR_BASE/fs24.out" 2>/dev/null)"
assert_eq "FS24 the successor maintenance run starts (rc 0) with every pool lane held by a user run" "0" "$_rc"
assert_eq "FS24 the successor holds the dedicated lane lane.$MW_D" "1" "$(kv_of "$MW24_OUT" ded)"
_g="$(kv_of "$MW24_OUT" g)"
if [[ $_g =~ ^[0-9]+$ ]] && [ "$_g" -ge 1 ]; then pass "FS24 THL_GRANTED counts the dedicated lane (>= 1)"
else fail "FS24 THL_GRANTED counts the dedicated lane (>= 1)" "g=$(printf '%q' "$_g") err=$(printf '%q' "$(cat "$TMPDIR_BASE/fs24.err" 2>/dev/null)")"; fi
_s="$(kv_of "$MW24_OUT" secs)"
if [[ $_s =~ ^[0-9]+$ ]] && [ "$_s" -lt 9 ]; then pass "FS24 the successor starts well before the wait cap 12 s (${_s}s)"
else fail "FS24 the successor starts well before the wait cap 12 s" "secs=$(printf '%q' "$_s")"; fi
assert_eq "FS24 the user run's lane 1 stays" "1" "$([ -d "$MW24C/slots/lane.1" ] && echo 1 || echo 0)"
case_ran FS24

# ── FS25 the dedicated lane stays held for the whole cap: exit 4, no hang ───
MW25C="$(new_cache)"
mw_fill "$MW25C" 1
lanes_drv "$MW25C" TEST_MAX_LANES_PER_HOST=2 TEST_LANES_CLASS=maintenance TEST_LANES_WAIT_CAP=3 -- "$MW_SNIP"
assert_eq "FS25 the dedicated lane held and the pool full for the whole cap: exit 4 (no timeout kill)" "4" "$RC"
assert_eq "FS25 the first maintenance run keeps the dedicated lane" "1" \
    "$(grep -cx "token=$MW_MAINT_TOK" "$MW25C/slots/lane.$MW_D/owner" 2>/dev/null)"
case_ran FS25

# ── FS26 a user run's wait is unchanged: exit 4 with the pool full, never the dedicated lane ─
MW26C="$(new_cache)"
mw_fill "$MW26C" 0
lanes_drv "$MW26C" TEST_MAX_LANES_PER_HOST=2 TEST_LANES_WAIT_CAP=3 -- "$MW_SNIP"
assert_eq "FS26 a user run with every pool lane held waits to the cap and exits 4" "4" "$RC"
assert_eq "FS26 the user run never takes the free dedicated lane" "no" "$([ -d "$MW26C/slots/lane.$MW_D" ] && echo yes || echo no)"
case_ran FS26

case_end

grp_done maintenance-wait-cases.sh
