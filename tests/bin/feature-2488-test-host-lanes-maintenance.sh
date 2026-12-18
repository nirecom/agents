#!/usr/bin/env bash
# tests/bin/feature-2488-test-host-lanes-maintenance.sh
# Tests: bin/lib/test-host-lanes-class.sh, bin/lib/test-host-lanes-share.sh, tests/run-all.sh
# Tags: TL2, scope:issue-specific, lanes, maintenance-class, test-debt, per-run-cap
# Serial: lease cases run the heartbeat and the run-all fixture against wall-clock presence records
# #2488: the maintenance class — the test debt audit's run-all yields the lane pool to user runs and keeps one dedicated lane.
# TL3 gap (what this test does NOT catch):
# - a real test debt audit holding a lane for hours while a developer starts run-all on the same host
# Mitigation: start bin/audit-test-debt on this host, then run-all, and read bash bin/test-lanes-status.sh (class=maintenance row, user width).

set -uo pipefail

AGENTS_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# shellcheck source=../lib/harness.sh
source "$AGENTS_ROOT/tests/lib/harness.sh"
PAR_LIB="$AGENTS_ROOT/bin/lib/run-all-parallelism.sh"
LANES_LIB="$AGENTS_ROOT/bin/lib/test-host-lanes.sh"
CLASS_LIB="$AGENTS_ROOT/bin/lib/test-host-lanes-class.sh"
RUN_JS="$AGENTS_ROOT/bin/lib/audit-test-debt/run.js"
RUN_TIMEOUT="$AGENTS_ROOT/bin/run-with-timeout.sh"

# expect_eq <label> <want> <got> — the driver's RC and stderr ride along on a mismatch.
expect_eq() {
    if [[ "$2" == "$3" ]]; then pass "$1"; else fail "$1" "want=$(printf '%q' "$2") got=$(printf '%q' "$3") rc=${RC:-} err=$(printf '%q' "${ERR:-}")"; fi
}

TMPDIR_BASE="$(mktemp -d)"
readonly TMPDIR_BASE
LIVE_SLEEP=""
trap '[ -n "$LIVE_SLEEP" ] && kill "$LIVE_SLEEP" 2>/dev/null; chmod -R u+rwX "$TMPDIR_BASE" 2>/dev/null; rm -rf "$TMPDIR_BASE"' EXIT

export WORKFLOW_STATE_DIR="$TMPDIR_BASE/workflow"
export WORKFLOW_PLANS_DIR="$TMPDIR_BASE/plans"
export CLAUDE_TRANSCRIPT_BASE_DIR="$TMPDIR_BASE/transcripts"
mkdir -p "$WORKFLOW_STATE_DIR" "$WORKFLOW_PLANS_DIR" "$CLAUDE_TRANSCRIPT_BASE_DIR"
unset CLAUDE_CODE_SESSION_ID TEST_LANES_CLASS
export RUN_ALL_CACHE_DIR="$TMPDIR_BASE/run-all-cache"
unset TEST_LANES_HELD TEST_LANES FIND_TESTS_CORPUS_CACHE TEST_LANES_TTL TEST_LANES_HEARTBEAT \
    TEST_LANES_WAIT_INTERVAL TEST_LANES_WAIT_CAP TEST_MAX_LANES_PER_HOST \
    RUN_ALL_LANES_LIB TCC_LOGIC_DIR TESTS_DIR GIT_DIR GIT_WORK_TREE \
    TEST_LANES_LOAD_PROBE_CMD
# --- BEGIN temporary: retired TEST_MAX_JOBS_* keys warning, test jobs -> lanes migration added 2026-12-16 ---
# deletion-condition: the user confirms no .env, .env.local or shell profile on any of their hosts still sets a TEST_MAX_JOBS_* key
unset TEST_MAX_JOBS_PER_HOST TEST_MAX_JOBS_PER_RUN TEST_MAX_JOBS_MAINTENANCE
# --- END temporary: retired TEST_MAX_JOBS_* keys warning, test jobs -> lanes migration ---
# A nonexistent resolver skips the .env layer, so the developer's real .env never decides a limit.
NO_CONFIG_VAR_CMD="$TMPDIR_BASE/no-such-config-var-cmd"
export RUN_ALL_CONFIG_VAR_CMD="$NO_CONFIG_VAR_CMD"
# The retired-keys check is a no-op here, so the developer's real .env never adds a warning.
export RUN_ALL_RETIRED_KEYS_CMD=true
NEUTRAL_DIR="$TMPDIR_BASE/neutral"
mkdir -p "$NEUTRAL_DIR"
sleep 600 &
LIVE_SLEEP=$!
grp_done() { :; }

# shellcheck source=feature-2687-test-host-lanes-share/_fixture.sh
. "$AGENTS_ROOT/tests/bin/feature-2687-test-host-lanes-share/_fixture.sh"

# cls_row <pool> <mcap> <class:demand>... — inside the driver: the caps of _thl_per_run_cap_cls in input
# order, from its stdout when that has one word per run, else from THL_PRC_ALLOC.
cls_row() {
    local n=$(($# - 2)) o i out=""
    local -a w
    declare -F _thl_per_run_cap_cls >/dev/null 2>&1 || { printf 'no _thl_per_run_cap_cls\n'; return 0; }
    o="$(_thl_per_run_cap_cls "$@" 2>/dev/null)"
    read -r -a w <<< "$o"
    if [ "${#w[@]}" -eq "$n" ]; then printf '%s\n' "${w[*]}"; return 0; fi
    _thl_per_run_cap_cls "$@" >/dev/null 2>&1
    for ((i = 0; i < n; i++)); do out="$out ${THL_PRC_ALLOC[i]:-?}"; done
    printf '%s\n' "${out# }"
}
# pool_own <top> — inside the driver: lanes 1..<top> held under THL_TOKEN.
pool_own() {
    local i n=0
    for ((i = 1; i <= $1; i++)); do
        [ -f "$THL_CACHE_ROOT/slots/lane.$i/owner" ] && grep -qx "token=$THL_TOKEN" "$THL_CACHE_ROOT/slots/lane.$i/owner" && n=$((n + 1))
    done
    printf '%s' "$n"
}
declare -f cls_row pool_own >> "$DRV_HELPERS"

# didx [<max-lanes-per-host>] — the dedicated lane index: max(logical CPUs, 1024) + 1, whatever a run's max lanes per host.
didx() { local c; c="$("$CPU_SHIM_DIR/nproc")"; [ "$c" -ge 1024 ] || c=1024; printf '%s' "$((c + 1))"; }

case_begin "class-cap-yields-pool" "bin/lib/test-host-lanes-class.sh"
lanes_drv "$(new_cache)" -- 'printf "fs=%s\n" "$(fs_row 11 5 6)"
printf "a=%s\n" "$(cls_row 11 11 user:5 user:6 maintenance:1000)"
printf "b=%s\n" "$(cls_row 11 11 maintenance:1000 user:5 user:6)"
printf "c=%s\n" "$(cls_row 11 11 user:11 maintenance:1000 maintenance:1000)"
printf "d=%s\n" "$(cls_row 11 11 user:3 maintenance:1000)"
printf "e=%s\n" "$(cls_row 11 11 :4 maintenance:1000)"'
FS="$(kv_of "$OUT" fs)"
expect_eq "user runs keep the cap they get without the audit; the maintenance run gets its 1 dedicated lane" "$FS 1" "$(kv_of "$OUT" a)"
expect_eq "the host total is pool + 1 (the dedicated lane)" "12" "$(row_sum "$(kv_of "$OUT" a)")"
expect_eq "a maintenance run that started first still yields to the later user runs" "1 $FS" "$(kv_of "$OUT" b)"
expect_eq "a second maintenance run gets 0 once the remainder is spent" "11 1 0" "$(kv_of "$OUT" c)"
expect_eq "the maintenance run takes the remainder of pool 11 after a user demand 3" "3 8" "$(kv_of "$OUT" d)"
expect_eq "an empty class counts as a user run" "4 7" "$(kv_of "$OUT" e)"
case_end

case_begin "class-cap-alone" "bin/lib/test-host-lanes-class.sh"
lanes_drv "$(new_cache)" -- 'printf "a=%s\nb=%s\nc=%s\nd=%s\n" "$(cls_row 11 11 maintenance:1000)" "$(cls_row 11 2 maintenance:1000)" "$(cls_row 11 20 maintenance:1000)" "$(cls_row 11 11 maintenance:3)"'
expect_eq "alone, the maintenance run gets the pool" "11" "$(kv_of "$OUT" a)"
expect_eq "alone, the maintenance cap stops it at 2" "2" "$(kv_of "$OUT" b)"
expect_eq "a maintenance cap above the pool is cut to the pool" "11" "$(kv_of "$OUT" c)"
expect_eq "alone, the maintenance run is cut to its demand" "3" "$(kv_of "$OUT" d)"
case_end

case_begin "maintenance-lease-dedicated-lane" "bin/lib/test-host-lanes-share.sh"
D12="$(didx 12)"
lanes_drv "$(new_cache)" TEST_MAX_LANES_PER_HOST=12 TEST_LANES_CLASS=maintenance -- "thl_run_all_lease 11 0; echo \"rc=\$?\"
d=\"\$THL_CACHE_ROOT/slots/lane.$D12\"
printf 'class=%s\n' \"\$(grep -c '^class=maintenance\$' \"\$THL_CACHE_ROOT/runs/run.\$THL_TOKEN/owner\")\"
printf 'ded=%s\n' \"\$(grep -cx \"token=\$THL_TOKEN\" \"\$d/owner\" 2>/dev/null)\"
printf 'kind=%s\n' \"\$(sed -n 's/^kind=//p' \"\$d/owner\" 2>/dev/null)\"
ls2_write \"\$THL_CACHE_ROOT\" 0 pool=11 -- \"\$THL_TOKEN=1 11 1 maintenance-yield\"
thl_rebalance 0
printf 'ded_after=%s\npool_own=%s\n' \"\$(grep -cx \"token=\$THL_TOKEN\" \"\$d/owner\" 2>/dev/null)\" \"\$(pool_own 11)\"
thl_release_all
printf 'ded_gone=%s\n' \"\$([ -d \"\$d\" ] && echo no || echo yes)\""
expect_eq "the maintenance lease is granted" "0" "$(kv_of "$OUT" rc)"
expect_eq "the presence record says class=maintenance" "1" "$(kv_of "$OUT" class)"
expect_eq "the dedicated lane lane.$D12 is held under the run's token" "1" "$(kv_of "$OUT" ded)"
expect_eq "the dedicated lane is a run-all lane" "run-all" "$(kv_of "$OUT" kind)"
if has_line "$ERR" "decided by maintenance-yield"; then pass "the width line names maintenance-yield"; else fail "the width line names maintenance-yield" "err=$(printf '%q' "$ERR")"; fi
expect_eq "yielding to width 1 keeps the dedicated lane" "1" "$(kv_of "$OUT" ded_after)"
# Width 1 is the dedicated lane alone: the rebalance must hand back every pool lane.
expect_eq "after the rebalance to width 1 the run holds 0 pool lanes" "0" "$(kv_of "$OUT" pool_own)"
expect_eq "thl_release_all frees the dedicated lane it held" "1 yes" "$(kv_of "$OUT" ded) $(kv_of "$OUT" ded_gone)"
case_end

case_begin "lanes-class-values" "bin/lib/test-host-lanes-share.sh"
LV_SNIP="thl_run_all_lease 11 0; echo \"rc=\$?\"
printf 'class=%s\n' \"\$(grep -c '^class=' \"\$THL_CACHE_ROOT/runs/run.\$THL_TOKEN/owner\")\"
printf 'ded=%s\n' \"\$([ -d \"\$THL_CACHE_ROOT/slots/lane.$(didx 12)\" ] && echo yes || echo no)\"
thl_release_all"
lanes_drv "$(new_cache)" TEST_MAX_LANES_PER_HOST=12 TEST_LANES_CLASS=batch -- "$LV_SNIP"
expect_eq "TEST_LANES_CLASS=batch: the lease is granted" "0" "$(kv_of "$OUT" rc)"
expect_eq "TEST_LANES_CLASS=batch writes no class line (a user run)" "0" "$(kv_of "$OUT" class)"
expect_eq "TEST_LANES_CLASS=batch takes no dedicated lane" "no" "$(kv_of "$OUT" ded)"
expect_eq "TEST_LANES_CLASS=batch gives one warning naming TEST_LANES_CLASS" "1" "$(printf '%s\n' "$ERR" | grep -c 'TEST_LANES_CLASS')"
lanes_drv "$(new_cache)" TEST_MAX_LANES_PER_HOST=12 -- "$LV_SNIP"
expect_eq "TEST_LANES_CLASS unset: no class line" "0" "$(kv_of "$OUT" class)"
expect_eq "TEST_LANES_CLASS unset: no dedicated lane" "no" "$(kv_of "$OUT" ded)"
expect_eq "TEST_LANES_CLASS unset: no warning" "0" "$(printf '%s\n' "$ERR" | grep -c 'TEST_LANES_CLASS')"
case_end

case_begin "steady-state-user-start-unchanged" "bin/lib/test-host-lanes-share.sh"
# Pool 2: a user run alone starts at 2; the audit holding only its dedicated lane must not change that.
SS_SNIP='thl_run_all_lease 2 0; echo "rc=$?"; echo "g=$THL_GRANTED"; thl_release_all'
lanes_drv "$(new_cache)" TEST_MAX_LANES_PER_HOST=3 -- "$SS_SNIP"
SS_CTRL="$(kv_of "$OUT" g)"
expect_eq "control: a user run alone at pool 2 starts at 2" "2" "$SS_CTRL"
SSC="$(new_cache)"
_n="$(now_epoch)"
SS_TOK="$LIVE_SLEEP.$((_n - 100)).2488"
mk_presence "$SSC" "$SS_TOK" "$LIVE_SLEEP" "$((_n - 100))" 3 1000
printf 'class=maintenance\n' >> "$SSC/runs/run.$SS_TOK/owner"
mk_slot "$SSC" "$(didx 3)" "$LIVE_SLEEP" "$SS_TOK"
lanes_drv "$SSC" TEST_MAX_LANES_PER_HOST=3 -- "$SS_SNIP"
expect_eq "a maintenance run on its dedicated lane only leaves the user start width as without it" "$SS_CTRL" "$(kv_of "$OUT" g)"
case_end

case_begin "transition-wait-under-cap" "bin/lib/test-host-lanes-share.sh"
lanes_drv "$(new_cache)" -- 'printf "cap=%s\nhb=%s\n" "$THL_RUN_ALL_CAP" "$THL_HEARTBEAT_DEFAULT"'
CAP="$(kv_of "$OUT" cap)"; HB="$(kv_of "$OUT" hb)"
FT="$(cd "$NEUTRAL_DIR" && node -e 'process.stdout.write(String(require(process.argv[1]).DEFAULT_FILE_TIMEOUT))' "$RUN_JS")"
if [[ $CAP =~ ^[0-9]+$ && $HB =~ ^[0-9]+$ && $FT =~ ^[0-9]+$ ]] && [ $((FT + HB)) -lt "$CAP" ]; then
    pass "file timeout $FT + heartbeat $HB stays under the run-all wait cap $CAP"
else
    fail "file timeout + heartbeat stays under the run-all wait cap" "ft=$FT hb=$HB cap=$CAP"
fi
case_end

case_begin "owner-reader-ignores-class" "bin/lib/test-host-lanes-share.sh"
ORC="$(new_cache)"
_n="$(now_epoch)"
OR_TOK="$LIVE_SLEEP.$_n.11"
mk_presence "$ORC" "$OR_TOK" "$LIVE_SLEEP" "$_n" 12 7
cp -r "$ORC/runs/run.$OR_TOK" "$ORC/runs/cls"
printf 'class=maintenance\n' >> "$ORC/runs/cls/owner"
lanes_drv "$ORC" -- "thl_init_dir; for p in run.$OR_TOK cls; do _thl_read_owner \"\$THL_CACHE_ROOT/runs/\$p\"
printf '%s=%s|%s|%s|%s|%s|%s\n' \"\${p%%.*}\" \"\$_THL_O_PID\" \"\$_THL_O_START\" \"\$_THL_O_TOKEN\" \"\$_THL_O_MLPR\" \"\$_THL_O_MLPH\" \"\$_THL_O_KIND\"; done"
OR_PLAIN="$(kv_of "$OUT" run)"
if [[ "$OR_PLAIN" == "$LIVE_SLEEP|"* ]]; then expect_eq "a class line leaves every other owner key as read" "$OR_PLAIN" "$(kv_of "$OUT" cls)"
else fail "the plain owner is read" "out=$(printf '%q' "$OUT")"; fi
case_end

case_begin "run-all-drops-lanes-class" "tests/run-all.sh"
r_reset
RL_ROOT="$(FX_WITH_LANES=1 fx_new_root)"
[ -f "$CLASS_LIB" ] && cp "$CLASS_LIB" "$RL_ROOT/bin/lib/"
RL_SEEN="$FX_TMP_ROOT/leak.seen"
printf '#!/usr/bin/env bash\n# Tests: tests/run-all.sh\n# Tags: fixture, scope:issue-specific\nprintf "%%s\\n" "${TEST_LANES_CLASS-unset}" > %q\nexit 0\n' "$RL_SEEN" > "$RL_ROOT/tests/bin/leak.sh"
( export TEST_LANES_CLASS=maintenance TEST_MAX_LANES_PER_HOST=4 TEST_LANES_LOAD_PROBE_CMD="$LS2_IDLE_PROBE" TEST_LANES_WAIT_CAP=30
  fx_exec "$RL_ROOT" 120 "$FX_TMP_ROOT/leak.out" "$FX_TMP_ROOT/leak.err" --all )
RL_RC=$?
expect_eq "run-all with TEST_LANES_CLASS=maintenance exits 0" "0" "$RL_RC"
expect_eq "the child test does not inherit TEST_LANES_CLASS" "unset" "$(cat "$RL_SEEN" 2>/dev/null)"
expect_eq "no lane is left behind" "" "$(lane_names "$FX_CACHE_DIR")"
case_end

echo "Results: $PASS passed, $FAIL failed, $SKIP skipped"
[[ "$FAIL" -eq 0 ]]
