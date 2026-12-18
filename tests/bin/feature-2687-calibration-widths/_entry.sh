#!/usr/bin/env bash
# tests/bin/feature-2687-calibration-widths/_entry.sh — the helpers every
# tests/bin/feature-2687-calibration-widths*.sh entry shares. The suite is split into several
# entries so each stays under the test-time HARD budget; each entry sources the harness and the
# calibration fixture, runs cf_init, pins the fixture roots at top level, then sources this file.
# Needs: CF_LIB_PAR and the cf_* functions from _cal-fixture.sh.

CF_PATH_PREFIX="$(cf_cpu_shim 20)"

conf_value() { sed -n "s/^$2=//p" "$1/parallelism.conf" 2>/dev/null | head -n 1; }
conf_keys() { sed -n 's/^\([a-z_]*\)=.*/\1/p' "$1/parallelism.conf" 2>/dev/null | LC_ALL=C sort | tr '\n' ' ' | sed 's/ *$//'; }
both() { printf '%s\n%s\n' "$CF_OUT" "$CF_ERR"; }
has() { both | grep -qF -- "$1"; }
ck_has() { if has "$2"; then pass "$1"; else fail "$1" "missing [$2] rc=$CF_RC out=$(printf '%q' "$CF_OUT") err=$(printf '%q' "$CF_ERR")"; fi; }
ck_lacks() { if has "$2"; then fail "$1" "unexpected [$2] err=$(printf '%q' "$CF_ERR")"; else pass "$1"; fi; }

# widths_of <logical-cpu-count> — RUN_ALL_CALIBRATION_WIDTHS from the lib (exit 93: not implemented).
widths_of() {
    bash -c '. "$1" >/dev/null 2>&1
        declare -F run_all_calibration_widths >/dev/null 2>&1 || exit 93
        run_all_calibration_widths "$2" 2>/dev/null; printf "%s" "$RUN_ALL_CALIBRATION_WIDTHS"' _ "$CF_LIB_PAR" "$1"
}

# corpus <n-bin> <n-hooks> <secs> — a fresh suite + real area with ledger durations (SK / RK).
corpus() {
    SK="$(cf_new_suite)"; RK="$(cf_new_real)"
    [ "$1" -gt 0 ] && cf_populate "$SK" "$RK" bin/a "$1" "$3"
    [ "$2" -gt 0 ] && cf_populate "$SK" "$RK" hooks/b "$2" "$3"
    return 0
}

# corpus40 — the 40-candidate corpus (20 bin + 20 hooks, 6 s each) the explicit --widths
# scenarios run against, as SK40 / RK40. The stubs here never write the ledger (noseg), so a
# fresh copy per entry equals the one the unsplit suite reused.
corpus40() {
    corpus 20 20 6
    SK40="$SK"; RK40="$RK"
}

entry_results() {
    echo ""
    echo "─────────────────────────────────────────"
    echo "Results: $PASS passed, $FAIL failed, $SKIP skipped"
    [[ "$FAIL" -eq 0 ]] && exit 0 || exit 1
}
