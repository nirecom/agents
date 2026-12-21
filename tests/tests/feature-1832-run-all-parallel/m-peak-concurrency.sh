#!/usr/bin/env bash
# m-peak-concurrency.sh — the requested width is the width actually used.
# Tests: tests/run-all.sh, bin/calibrate-test-parallelism.sh, bin/lib/run-all-parallelism.sh, bin/worker-dispatch/workers/test-runner.js
# Tags: tests, bin, parallel, scope:issue-specific
# Serial: timing-sensitive parallelism measurements must not compete with other tests

# WHY: other cases prove a parallel run says the right thing but not that it RAN
# at the requested width. Dummies stamp a lock-protected transition log so the
# EXACT peak is pinned; each row also names its own upper bound.

# #2687: the per-run width is `--lanes N` when given; omitted, it is unlimited (the test count,
# narrowed by the lane pool), or the built-in 4 when the lanes library is absent. No env or .env
# layer sets it, and the automatic width never reads the measured record (the per-host cap).

[ "${TEST_FIXTURE_GROUP:-}" = "feature-1832-run-all-parallel" ] || { echo "run through the feature-1832-run-all-parallel entry" >&2; exit 1; }
set -uo pipefail
. "$(dirname "${BASH_SOURCE[0]}")/_lib.sh"

fx_init "m-peak-concurrency"

LIB_REL="bin/lib/run-all-parallelism.sh"
LIB="$FX_REPO_ROOT/$LIB_REL"
DEFAULT_MAX_LANES_PER_RUN=4
DUMMY_SLEEP=2
CAL_AT="2026-01-02T03:04:05Z"

trim() { printf '%s' "$1" | sed 's/^[[:blank:]]*//; s/[[:blank:]]*$//'; }

# lib_eval <snippet> — stdout of the snippet with the parallelism library
# sourced, or the empty string when the library has not landed yet.
lib_eval() {
    [ -f "$LIB" ] || return 0
    run_with_timeout 30 bash -c \
        'set -u; . "$0" >/dev/null 2>&1 || exit 0; eval "$1"' "$LIB" "$1" 2>/dev/null
}

# build_root <ndummies> — a fixture whose dummies stamp the transition log.
build_root() {
    local n="$1" i root
    root="$(fx_new_root)"
    i=1
    while [ "$i" -le "$n" ]; do
        fx_add_dummy "$root" "q$i" --sleep "$DUMMY_SLEEP" --peak --lines 1
        i=$((i + 1))
    done
    echo "$root"
}

# write_record <max-lanes-per-host> — a v4 record (#2687) the reader would call valid for this
# host (logical_cpu_count=0: unknown at measure time). Returns 1 when the library cannot name
# this host, so the caller can fence the row.
write_record() {
    local cap="$1" host os
    [ -f "$LIB" ] || return 1
    host="$(lib_eval 'run_all_host_id')"
    os="$(lib_eval 'run_all_os_attr')"
    [ -n "$host" ] || return 1
    {
        printf 'schema=4\n'
        printf 'logical_cpu_count=0\nmax_width_measured=%s\nwidth_limit=widths\n' "$cap"
        printf 'host_id=%s\n' "$host"
        printf 'os=%s\n' "$os"
        printf 'max_lanes_per_host=%s\n' "$cap"
        printf 'measured_at=%s\n' "$CAL_AT"
        printf 'sample_size=24\nrepeat=3\n'
    } > "$FX_CACHE_DIR/parallelism.conf"
    return 0
}

# --- BEGIN temporary: retired TEST_MAX_JOBS_* keys warning, test jobs -> lanes migration added 2026-12-16 ---
# deletion-condition: the user confirms no .env, .env.local or shell profile on any of their hosts still sets a TEST_MAX_JOBS_* key
# dotenv_stub <value> — a RUN_ALL_CONFIG_VAR_CMD that answers the retired TEST_MAX_JOBS_PER_RUN only.
dotenv_stub() {
    local f="$FX_TMP_ROOT/config-var-stub-$1.sh"
    printf '#!/bin/sh\nif [ "${1:-}" = TEST_MAX_JOBS_PER_RUN ]; then printf "%%s\\n" "%s"; fi\nexit 0\n' "$1" > "$f"
    chmod +x "$f"
    printf '%s' "$f"
}
# --- END temporary: retired TEST_MAX_JOBS_* keys warning, test jobs -> lanes migration ---

# peak_case <name> <ndummies> <want-peak> <envspec> <args> <setup>
peak_case() {
    local name="$1" n="$2" want="$3" envspec="$4" args="$5" setup="$6"
    local root out err rc=0 peak starts exec_n
    root="$(build_root "$n")"
    rm -f "$FX_CACHE_DIR/parallelism.conf"

    # `record2`: a valid measured record of 2 that the automatic width must NOT adopt.
    if [ "$setup" = "record2" ] && ! write_record 2; then
        fx_fail "M-$name. cannot build a valid v4 record: run_all_host_id unavailable from $LIB_REL"
        fx_fail "M-$name-bound. upper bound unverifiable for the same reason"
        return 0
    fi
    [ "$setup" = "nolib" ] && envspec="RUN_ALL_PARALLELISM_LIB=$FX_TMP_ROOT/absent-lib.sh"

    out="$FX_TMP_ROOT/$name.out"; err="$FX_TMP_ROOT/$name.err"
    eval "$envspec fx_exec \"\$root\" 120 \"\$out\" \"\$err\" $args" || rc=$?
    peak="$(fx_peak_of "$(fx_peak_log "$root")")"
    starts="$(fx_peak_starts "$(fx_peak_log "$root")")"
    exec_n="$(fx_contract_field "$out" EXECUTED)"

    if [ "$exec_n" = "$n" ] && [ "$starts" = "$n" ] && [ "$peak" = "$want" ]; then
        fx_pass "M-$name. $n dummies, EXECUTED=$n: observed peak $peak == requested width $want"
    else
        fx_fail "M-$name. want EXECUTED=$n with all $n dummies entered and peak exactly $want, got EXECUTED=${exec_n:-none} entered=$starts peak=$peak (exit $rc)"
    fi

    if [ "$starts" = "$n" ] && [ "$peak" -le "$want" ] 2>/dev/null; then
        fx_pass "M-$name-bound. peak $peak never exceeded the requested width $want"
    else
        fx_fail "M-$name-bound. want all $n dummies entered and peak <= $want, got entered=$starts peak=$peak"
    fi
}

# Every row runs at least 2x its width in dummies, so the width is reachable:
# an implementation that never fills the pool cannot pass by running out of work.
while IFS='|' read -r name n want envspec args setup; do
    case "$name" in ''|\#*) continue ;; esac
    peak_case "$(trim "$name")" "$(trim "$n")" "$(trim "$want")" \
        "$(trim "$envspec")" "$(trim "$args")" "$(trim "$setup")"
done <<'TABLE'
l1        | 4 | 1 |                          | --lanes 1 --all  | none
l2        | 6 | 2 |                          | --lanes 2 --all  | none
l4        | 8 | 4 |                          | --lanes 4 --all  | none
eq3       | 6 | 3 |                          | --lanes=3 --all  | none
record2   | 8 | 4 |                          | --all            | record2
defnolib4 | 8 | 4 |                          | --all            | nolib
TABLE

fx_note "the nolib row pins the built-in max lanes per run ($DEFAULT_MAX_LANES_PER_RUN) used when $LIB_REL cannot be read"
fx_note "record2 pins that an omitted --lanes ignores a measured record of 2 and runs at the default $DEFAULT_MAX_LANES_PER_RUN"

# ==========================================================================
# M-default. With --lanes omitted, a retired per-run key in the env or in .env no
# longer sets the width: both runs reach the same default peak.
# ==========================================================================
# --- BEGIN temporary: retired TEST_MAX_JOBS_* keys warning, test jobs -> lanes migration added 2026-12-16 ---
# deletion-condition: the user confirms no .env, .env.local or shell profile on any of their hosts still sets a TEST_MAX_JOBS_* key

# default_case <layer:env|dotenv> <retired-value> <ndummies> — a measured record of 5 is always
# present, so a run that adopted the record cannot pass either.
default_case() {
    local layer="$1" val="$2" n="$3" root out err rc=0 peak starts exec_n spec
    root="$(build_root "$n")"
    rm -f "$FX_CACHE_DIR/parallelism.conf"
    write_record 5 || true
    out="$FX_TMP_ROOT/default-$layer.out"; err="$FX_TMP_ROOT/default-$layer.err"
    if [ "$layer" = "env" ]; then spec="TEST_MAX_JOBS_PER_RUN=$val"
    else spec="RUN_ALL_CONFIG_VAR_CMD=$(dotenv_stub "$val")"; fi
    eval "$spec fx_exec \"\$root\" 120 \"\$out\" \"\$err\" --all" || rc=$?
    peak="$(fx_peak_of "$(fx_peak_log "$root")")"
    starts="$(fx_peak_starts "$(fx_peak_log "$root")")"
    exec_n="$(fx_contract_field "$out" EXECUTED)"

    if [ "$exec_n" = "$n" ] && [ "$starts" = "$n" ] && [ "$peak" = "$DEFAULT_MAX_LANES_PER_RUN" ]; then
        fx_pass "M-default-$layer. --lanes omitted, a retired per-run key of $val in the $layer is ignored: peak $peak"
    else
        fx_fail "M-default-$layer. want EXECUTED=$n and peak $DEFAULT_MAX_LANES_PER_RUN despite the retired per-run key of $val in the $layer, got EXECUTED=${exec_n:-none} entered=$starts peak=$peak (exit $rc)"
    fi
    if grep -q 'max jobs per run' "$err"; then
        fx_fail "M-default-$layer-notice. stderr still names a max jobs per run: $(grep -m1 'max jobs per run' "$err")"
    else
        fx_pass "M-default-$layer-notice. stderr no longer reports a per-run width from the $layer"
    fi
}

default_case dotenv 2 6
default_case env 3 6
# --- END temporary: retired TEST_MAX_JOBS_* keys warning, test jobs -> lanes migration ---

[ "$FX_ERRORS" -eq 0 ] || fx_show_tail "$FX_TMP_ROOT/l4.err" 10

fx_finish
