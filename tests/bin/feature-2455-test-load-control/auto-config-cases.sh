#!/usr/bin/env bash
# tests/bin/feature-2455-test-load-control/auto-config-cases.sh — AC3, AC8 (#2687 ②).
# The max-lanes-per-host resolution order (pin, else record, else default 4) and the retired
# never-ask record. AC7 (the runner side) lives in auto-config-runner-cases.sh.
# Relies on _lanes-fixture.sh (L12_HID, L_OS_NOW, l12_conf, DOTENV_N).

AC_HINT="RUN_CALIBRATION=1 bash bin/calibrate-test-parallelism.sh"
AC_MAX='thl_max_lanes_per_host; echo "b=${THL_MAX_LANES_PER_HOST-}/${THL_MAX_LANES_PER_HOST_SOURCE-}"; echo "r=${THL_RECORD_REASON-}"; echo "v=${THL_RECALIBRATE-}${THL_RECORD_ADVICE-}"'
AC_PLAN='thl_plan 2; echo "note=${THL_NOTE-}"'
AC_LEASE='thl_init_dir; thl_run_all_lease 2 0; echo "rc=$?"; echo "note=${THL_NOTE-}"; thl_release_all'

# dotenv_multi NAME=VAL... — sets DOTENV_STUB to a resolver answering each NAME with its VAL
# (printed, never evaluated) and logging every asked name to <stub>.called.
dotenv_multi() {
    local nv body=""
    DOTENV_N=$((DOTENV_N + 1))
    DOTENV_STUB="$TMPDIR_BASE/dotenv-multi-$DOTENV_N.sh"
    for nv in "$@"; do
        body="$body$(printf '    %q) printf "%%s\\n" %q ;;' "${nv%%=*}" "${nv#*=}")"$'\n'
    done
    printf '#!/usr/bin/env bash\nprintf "%%s\\n" "$1" >> %q\ncase "$1" in\n%s    *) ;;\nesac\nexit 0\n' \
        "$DOTENV_STUB.called" "$body" > "$DOTENV_STUB"
    chmod +x "$DOTENV_STUB"
}

case_begin "max-lanes-per-host-resolution" "bin/lib/test-host-lanes.sh"

# ── AC3 resolution: a pin wins and the record is never read; else record, else 4 ──
AC3H="$TMPDIR_BASE/ac3-16"; l12_conf "$AC3H" 16
AC3L="$TMPDIR_BASE/ac3-8"; l12_conf "$AC3L" 8
AC3E="$TMPDIR_BASE/ac3-5"; l12_conf "$AC3E" 5
AC3N="$TMPDIR_BASE/ac3-none"; mkdir -p "$AC3N"
AC3O="$TMPDIR_BASE/ac3-oldos"; l12_conf "$AC3O" 16 "${L_OS_NOW%%/*}/0.0.0-ac3"
# Empty pin: the record decides, else the default with the record's reason.
lanes_drv "$AC3H" -- "$AC_MAX"
assert_eq "AC3 empty + record 16 -> 16/measured" "16/measured/" "$(kv_of "$OUT" b)/$(kv_of "$OUT" r)"
lanes_drv "$AC3N" -- "$AC_MAX"
assert_eq "AC3 empty + no record -> 4/default, record missing" "4/default/missing" "$(kv_of "$OUT" b)/$(kv_of "$OUT" r)"
lanes_drv "$AC3N" -- "$AC_PLAN"
case "$(kv_of "$OUT" note)" in
    *"calibrate with $AC_HINT"*) pass "AC3 empty + no record: the plan note keeps the calibrate hint" ;;
    *) fail "AC3 empty + no record: the plan note lacks the calibrate hint — note=$(printf '%q' "$(kv_of "$OUT" note)")" ;;
esac
# A pin above, below or equal to the record: the pin, with no record reason and no advice.
lanes_drv "$AC3L" TEST_MAX_LANES_PER_HOST=12 -- "$AC_MAX"
assert_eq "AC3 env pin 12 > record 8 -> 12/env" "12/env/|" "$(kv_of "$OUT" b)/$(kv_of "$OUT" r)|$(kv_of "$OUT" v)"
lanes_drv "$AC3H" TEST_MAX_LANES_PER_HOST=12 -- "$AC_MAX"
assert_eq "AC3 env pin 12 < record 16 -> 12/env" "12/env/|" "$(kv_of "$OUT" b)/$(kv_of "$OUT" r)|$(kv_of "$OUT" v)"
lanes_drv "$AC3E" TEST_MAX_LANES_PER_HOST=5 -- "$AC_MAX"
assert_eq "AC3 env pin 5 = record 5 -> 5/env (the pin, not measured)" "5/env/|" "$(kv_of "$OUT" b)/$(kv_of "$OUT" r)|$(kv_of "$OUT" v)"
lanes_drv "$AC3N" TEST_MAX_LANES_PER_HOST=16 -- "$AC_MAX"
assert_eq "AC3 env pin 16 + no record -> 16/env, no record reason" "16/env/" "$(kv_of "$OUT" b)/$(kv_of "$OUT" r)"
lanes_drv "$AC3N" TEST_MAX_LANES_PER_HOST=4 -- "$AC_MAX"
assert_eq "AC3 env pin 4 = default 4 -> 4/env" "4/env/" "$(kv_of "$OUT" b)/$(kv_of "$OUT" r)"
dotenv_multi TEST_MAX_LANES_PER_HOST=12
lanes_drv "$AC3L" "RUN_ALL_CONFIG_VAR_CMD=$DOTENV_STUB" -- "$AC_MAX"
assert_eq "AC3 .env pin 12 > record 8 -> 12/dotenv" "12/dotenv/|" "$(kv_of "$OUT" b)/$(kv_of "$OUT" r)|$(kv_of "$OUT" v)"
lanes_drv "$AC3H" "RUN_ALL_CONFIG_VAR_CMD=$DOTENV_STUB" -- "$AC_MAX"
assert_eq "AC3 .env pin 12 < record 16 -> 12/dotenv" "12/dotenv" "$(kv_of "$OUT" b)"
lanes_drv "$AC3N" "RUN_ALL_CONFIG_VAR_CMD=$DOTENV_STUB" -- "$AC_MAX"
assert_eq "AC3 .env pin 12 + no record -> 12/dotenv" "12/dotenv/" "$(kv_of "$OUT" b)/$(kv_of "$OUT" r)"
lanes_drv "$AC3H" TEST_MAX_LANES_PER_HOST=3 "RUN_ALL_CONFIG_VAR_CMD=$DOTENV_STUB" -- "$AC_MAX"
assert_eq "AC3 env pin 3 beats .env pin 12 and the record" "3/env" "$(kv_of "$OUT" b)"
lanes_drv "$AC3H" TEST_MAX_LANES_PER_HOST=20 "RUN_ALL_CONFIG_VAR_CMD=$DOTENV_STUB" -- "$AC_MAX"
assert_eq "AC3 env pin 20 beats .env pin 12 and the record" "20/env" "$(kv_of "$OUT" b)"
# An OS-mismatched record under a pin is never read, so it advises nothing.
lanes_drv "$AC3O" TEST_MAX_LANES_PER_HOST=6 -- "$AC_LEASE"
case "$(kv_of "$OUT" note)" in
    "lanes 2 of requested 2 (max lanes per host 6, source env"*"measured on"*|*re-run*|*calibrat*|"")
        fail "AC3 pin 6 + OS-mismatched record: the note advises or is empty — note=$(printf '%q' "$(kv_of "$OUT" note)")" ;;
    "lanes 2 of requested 2 (max lanes per host 6, source env"*) pass "AC3 pin 6 + OS-mismatched record: no advice (never read)" ;;
    *) fail "AC3 pin 6 + OS-mismatched record: unexpected note — note=$(printf '%q' "$(kv_of "$OUT" note)")" ;;
esac
lanes_drv "$AC3O" -- "$AC_LEASE"
case "$(kv_of "$OUT" note)" in
    *"measured on"*"re-run"*) pass "AC3 empty + OS-mismatched record: the advice appears (positive control)" ;;
    *) fail "AC3 empty + OS-mismatched record: no advice — note=$(printf '%q' "$(kv_of "$OUT" note)")" ;;
esac
# An invalid pin: one fixed notice, then the automatic value.
lanes_drv "$AC3H" TEST_MAX_LANES_PER_HOST=abc -- "$AC_MAX"
assert_eq "AC3 invalid env pin + record 16 -> 16/measured" "16/measured" "$(kv_of "$OUT" b)"
case "$ERR" in *"TEST_MAX_LANES_PER_HOST is not an integer"*) pass "AC3 invalid env pin: the fixed notice" ;; *) fail "AC3 invalid env pin: no notice — err=$(printf '%q' "$ERR")" ;; esac
lanes_drv "$AC3N" TEST_MAX_LANES_PER_HOST=0 -- "$AC_MAX"
assert_eq "AC3 invalid env pin + no record -> 4/default, record missing" "4/default/missing" "$(kv_of "$OUT" b)/$(kv_of "$OUT" r)"
run_status "$AC3H" TEST_MAX_LANES_PER_HOST=12
assert_tokens "AC3 pin: status line 1 has no record and no mode" "max_lanes_per_host=12 source=env" "$(first_line "$OUT")" record mode
run_status "$AC3H"
assert_tokens "AC3 empty: status line 1 has no mode" "max_lanes_per_host=16 source=measured" "$(first_line "$OUT")" mode
case_ran AC3

# ── AC8 a calibration-never-ask.conf left on disk is ignored, never deleted ──
AC8C="$TMPDIR_BASE/ac8-cache"; mkdir -p "$AC8C"
printf 'schema=1\nhost_id=%s\nrecorded_at=2026-01-01T00:00:00Z\n' "$L12_HID" > "$AC8C/calibration-never-ask.conf"
lanes_drv "$AC8C" -- "$AC_PLAN"
assert_eq "AC8 the default plan note keeps the calibrate hint despite a never-ask file" \
    "lanes 2 of requested 2 (max lanes per host 4, source default, record missing; calibrate with $AC_HINT; starts at up to 4 and grows per run-all lane allocation sample (slow start); re-evaluated at each entry-script end; running test entries are never stopped, so a run may hold more than its per-run lane cap until they finish)" \
    "$(kv_of "$OUT" note)"
lanes_drv "$AC8C" -- 'declare -F run_all_never_ask_active run_all_never_ask_write run_all_never_ask_file >/dev/null; echo "st=$?"'
assert_eq "AC8 the never-ask functions are gone from the lib" "1" "$(kv_of "$OUT" st)"
[ -f "$AC8C/calibration-never-ask.conf" ] && pass "AC8 the never-ask file is left on disk (not deleted)" || fail "AC8 the never-ask file was deleted"
case_ran AC8

case_end

case_begin "never-ask-calibrator-print" "bin/calibrate-test-parallelism.sh"

# ── AC8 calibrate --print still advises with a never-ask file present ───────
AC8P="$TMPDIR_BASE/ac8-print"; mkdir -p "$AC8P" "$TMPDIR_BASE/ac8-home" "$TMPDIR_BASE/ac8-tmp"
AC8_OLD="${L_OS_NOW%%/*}"; AC8_OLD="${AC8_OLD:-Unknown}/0.0.0-ac8"
l12_conf "$AC8P" 3 "$AC8_OLD"
cp "$AC8C/calibration-never-ask.conf" "$AC8P/"
_rc=0
"$RUN_TIMEOUT" 60 env -u RUN_ALL_PARALLELISM_LIB -u TEST_MAX_LANES_PER_HOST -u RUN_CALIBRATION \
    "HOME=$TMPDIR_BASE/ac8-home" "TMPDIR=$TMPDIR_BASE/ac8-tmp" "RUN_ALL_CACHE_DIR=$AC8P" \
    "RUN_ALL_CONFIG_VAR_CMD=$NO_CONFIG_VAR_CMD" "PATH=$CPU_SHIM_DIR:$PATH" \
    bash "$CALIBRATOR" --print >"$TMPDIR_BASE/ac8.out" 2>"$TMPDIR_BASE/ac8.err" || _rc=$?
assert_eq "AC8 --print exits 0" "0" "$_rc"
grep -qF -- "os=$AC8_OLD" "$TMPDIR_BASE/ac8.out" && pass "AC8 --print reports the record's os" || fail "AC8 --print stdout=$(printf '%q' "$(cat "$TMPDIR_BASE/ac8.out")")"
grep -qxF -- "calibrate: measured on $AC8_OLD, now $L_OS_NOW; re-run $AC_HINT" "$TMPDIR_BASE/ac8.err" \
    && pass "AC8 --print carries the full re-run advice despite a never-ask file" \
    || fail "AC8 --print lacks the advice — stderr=$(printf '%q' "$(cat "$TMPDIR_BASE/ac8.err")")"
case_ran AC8

case_end

grp_done auto-config-cases.sh
