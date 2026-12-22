#!/usr/bin/env bash
# d-lanes-surface.sh — the --lanes / --deadline parser surface.
# Tests: tests/run-all.sh, bin/calibrate-test-parallelism.sh, bin/lib/run-all-parallelism.sh, bin/worker-dispatch/workers/test-runner.js
# Tags: tests, bin, parallel, scope:issue-specific

# WHY (CPR-WPH): --lanes N and --lanes=N must mean the same thing, and a typo is refused loudly
# (exit 2, no contract line) — a rejected run that still printed a contract could claim a verdict it never earned.

# Named table of parser cases (skills/_shared/test-design/parser-regex-tests.md): CLI spellings, unknown options, empty values, numeric limits.

# #2687: the per-run width has one source, the CLI; `auto` is retired (omitting --lanes is the unlimited default).

# NOTE for the implementer: --deadline has no documented upper bound, so only its lower/ill-formed side is pinned refused; 86400 is pinned accepted.

[ "${TEST_FIXTURE_GROUP:-}" = "feature-1832-run-all-parallel" ] || { echo "run through the feature-1832-run-all-parallel entry" >&2; exit 1; }
set -uo pipefail
. "$(dirname "${BASH_SOURCE[0]}")/_lib.sh"

fx_init "d-lanes-surface"

# --- fixture: instant, one of each verdict --------------------------------
ROOT="$(fx_new_root)"
TESTS="$(fx_tests_dir "$ROOT")"
fx_add_dummy "$ROOT" g1 --lines 1
fx_add_dummy "$ROOT" g2 --exit 77
fx_add_dummy "$ROOT" g3 --exit 3

# The fixture's own verdict, shared by every accepted row.
OK_EXEC=3
OK_RC=1

trim() { printf '%s' "$1" | sed 's/^[[:blank:]]*//; s/[[:blank:]]*$//'; }

assert_eq() {
    local name="$1" want="$2" got="$3"
    if [ "$want" = "$got" ]; then fx_pass "$name -> $got"
    else fx_fail "$name -> want=$(printf '%q' "$want") got=$(printf '%q' "$got")"; fi
}

# ran_count <out> — result lines of executed tests; 0 proves a refused run started none.
ran_count() { grep -cE '^(PASS|FAIL|SKIP): ' "$1" || true; }

# run_row <name> <envspec> <args> <verdict> — one runner invocation.
# verdict is `ok` (parsed: exit 1, exactly one contract, EXECUTED=3) or
# `refused` (exit 2 and NO contract line, so nothing can claim a result).
run_row() {
    local name="$1" envspec="$2" args="$3" verdict="$4"
    local out="$FX_TMP_ROOT/row-$name.out" err="$FX_TMP_ROOT/row-$name.err"
    local rc=0 n got
    eval "$envspec fx_exec \"\$ROOT\" 30 \"\$out\" \"\$err\" $args" || rc=$?
    n="$(fx_count_contract "$out")"
    if [ "$verdict" = "refused" ]; then
        got="exit=$rc contract=$n ran=$(ran_count "$out")"
        assert_eq "D1/$name" "exit=2 contract=0 ran=0" "$got"
    else
        got="exit=$rc contract=$n EXECUTED=$(fx_contract_field "$out" EXECUTED)"
        assert_eq "D1/$name" "exit=$OK_RC contract=1 EXECUTED=$OK_EXEC" "$got"
    fi
}

while IFS='|' read -r name envspec args verdict; do
    case "$name" in ''|\#*) continue ;; esac
    run_row "$(trim "$name")" "$(trim "$envspec")" "$(trim "$args")" "$(trim "$verdict")"
done <<'TABLE'
# --- lanes: accepted spellings ---
cli-lanes-space     |                    | --lanes 4 --all           | ok
cli-lanes-equals    |                    | --lanes=4 --all           | ok
cli-lanes-one       |                    | --lanes 1 --all           | ok
no-lanes-flag       |                    | --all                     | ok
# --- deadline: accepted spellings, CLI then environment ---
cli-deadline-space  |                    | --deadline 86400 --lanes 4 --all  | ok
cli-deadline-equals |                    | --deadline=86400 --lanes 4 --all  | ok
env-deadline        | RUN_ALL_DEADLINE=86400 | --lanes 4 --all       | ok
# --- numeric limits, both sides ---
lanes-1024-accepted |                    | --lanes 1024 --all        | ok
lanes-1025-refused  |                    | --lanes 1025 --all        | refused
lanes-eq-1025       |                    | --lanes=1025 --all        | refused
# --- ill-formed lanes values ---
lanes-zero          |                    | --lanes 0 --all           | refused
lanes-negative      |                    | --lanes -3 --all          | refused
lanes-word          |                    | --lanes abc --all         | refused
lanes-auto          |                    | --lanes auto --all        | refused
lanes-eq-auto       |                    | --lanes=auto --all        | refused
lanes-float         |                    | --lanes 2.5 --all         | refused
lanes-no-value      |                    | --lanes                   | refused
lanes-empty         |                    | --lanes '' --all          | refused
lanes-equals-empty  |                    | --lanes= --all            | refused
# --- ill-formed deadline values ---
deadline-zero       |                    | --deadline 0 --all        | refused
deadline-word       |                    | --deadline abc --all      | refused
deadline-negative   |                    | --deadline -5 --all       | refused
deadline-empty      |                    | --deadline '' --all       | refused
deadline-eq-empty   |                    | --deadline= --all         | refused
deadline-no-value   |                    | --deadline                | refused
env-deadline-word   | RUN_ALL_DEADLINE=abc | --all                   | refused
env-deadline-neg    | RUN_ALL_DEADLINE=-5  | --all                   | refused
env-deadline-empty  | RUN_ALL_DEADLINE=    | --all                   | refused
# --- unknown options ---
unknown-long        |                    | --nope --all              | refused
unknown-short       |                    | -z --all                  | refused
unknown-lanesish    |                    | --lanes-extra 4 --all     | refused
unknown-equals      |                    | --nope=1 --all            | refused
TABLE

# --- D1m: a refused --lanes value names itself and the accepted range ------
for pair in "lanes-auto:auto" "lanes-zero:0" "lanes-1025-refused:1025" "lanes-equals-empty:"; do
    tag="${pair%%:*}"; val="${pair#*:}"
    want="invalid lanes value '$val' (expected an integer 1-1024)"
    if grep -qF "$want" "$FX_TMP_ROOT/row-$tag.err"; then
        fx_pass "D1m/$tag. stderr says \"$want\""
    else
        fx_fail "D1m/$tag. want stderr \"$want\", got: $(head -n 3 "$FX_TMP_ROOT/row-$tag.err" | fx_mask | tr '\n' ' ')"
    fi
done

# --- D1o: the pre-#2687 spellings are now ordinary unknown options ---------
# --- BEGIN temporary: retired TEST_MAX_JOBS_* keys warning, test jobs -> lanes migration added 2026-12-16 ---
# deletion-condition: the user confirms no .env, .env.local or shell profile on any of their hosts still sets a TEST_MAX_JOBS_* key
while IFS='|' read -r name args; do
    case "$name" in ''|\#*) continue ;; esac
    name="$(trim "$name")"; args="$(trim "$args")"
    run_row "$name" "" "$args" refused
    if grep -qF "unknown option" "$FX_TMP_ROOT/row-$name.err"; then
        fx_pass "D1o/$name. stderr says 'unknown option'"
    else
        fx_fail "D1o/$name. want stderr 'unknown option', got: $(head -n 3 "$FX_TMP_ROOT/row-$name.err" | fx_mask | tr '\n' ' ')"
    fi
done <<'TABLE'
old-short-j         | -j 2 --all
old-short-l         | -l 2 --all
old-long-space      | --jobs 2 --all
old-long-equals     | --jobs=2 --all
TABLE
# --- END temporary: retired TEST_MAX_JOBS_* keys warning, test jobs -> lanes migration ---

# --- D2: --lanes 4 really runs four at once, observed through wall time ----
SLOW="$(fx_new_root)"
fx_add_dummy "$SLOW" s1 --sleep 2
fx_add_dummy "$SLOW" s2 --sleep 2
fx_add_dummy "$SLOW" s3 --sleep 2
fx_add_dummy "$SLOW" s4 --sleep 2
T0="$(fx_now_ms)"
fx_exec "$SLOW" 60 "$FX_TMP_ROOT/prec.out" "$FX_TMP_ROOT/prec.err" --lanes 4 --all
T1="$(fx_now_ms)"
PREC_MS=$((T1 - T0))
PREC_EXEC="$(fx_contract_field "$FX_TMP_ROOT/prec.out" EXECUTED)"
if [ "$PREC_EXEC" = "4" ] && [ "$PREC_MS" -lt 6000 ]; then
    fx_pass "D2. --lanes 4: four 2s tests finished in ${PREC_MS}ms"
else
    fx_fail "D2. want EXECUTED=4 within 6000ms at --lanes 4, got EXECUTED=$PREC_EXEC in ${PREC_MS}ms"
fi

# --- D3: the accepted spellings are not merely accepted, they agree -------
IDENT=1
cmp -s "$FX_TMP_ROOT/row-cli-lanes-space.out" "$FX_TMP_ROOT/row-cli-lanes-equals.out" || IDENT=0
BASE_EXEC="$(fx_contract_field "$FX_TMP_ROOT/row-cli-lanes-space.out" EXECUTED)"
if [ "$BASE_EXEC" = "$OK_EXEC" ] && [ "$IDENT" -eq 1 ]; then
    fx_pass "D3. --lanes 4 / --lanes=4 run the same $OK_EXEC tests with identical stdout"
else
    fx_fail "D3. want EXECUTED=$OK_EXEC and byte-identical stdout across both width-4 spellings, got EXECUTED=$BASE_EXEC identical=$IDENT"
fi

# --- D4: --lanes 1 stdout matches a hand-built golden ----------------------
GOLDEN="$FX_TMP_ROOT/golden.out"
DUMMIES="$(fx_dummy_dir "$ROOT")"
{
    printf 'g1 line 1\n'
    printf 'PASS: %s/g1.sh\n' "$DUMMIES"
    printf 'PASS %s/g1.sh::(file) target=%s/g1.sh\n' "$DUMMIES" "$DUMMIES"
    printf 'SKIP: %s/g2.sh\n' "$DUMMIES"
    printf 'SKIP %s/g2.sh::(file) target=%s/g2.sh\n' "$DUMMIES" "$DUMMIES"
    printf 'FAIL: %s/g3.sh (exit 3)\n' "$DUMMIES"
    printf 'FAIL %s/g3.sh::(file) target=%s/g3.sh\n' "$DUMMIES" "$DUMMIES"
    printf '\n'
    printf 'Results: PASS=1  FAIL=1  SKIP=1  UNRUNNABLE=0  TIMEOUT=0\n'
    printf 'RUN_CONTRACT: PASS=1 FAIL=1 SKIP=1 EXECUTED=3 UNRUNNABLE=0 TIMEOUT=0\n'
} > "$GOLDEN"

fx_exec "$ROOT" 60 "$FX_TMP_ROOT/j1.out" "$FX_TMP_ROOT/j1.err" --lanes 1 --all
J1_RC=$?
cmp -s "$GOLDEN" "$FX_TMP_ROOT/j1.out"
CMP_RC=$?
if [ "$CMP_RC" -eq 0 ] && [ "$J1_RC" -eq 1 ]; then
    fx_pass "D4. --lanes 1 stdout is byte-identical to the golden and still exits 1 on FAIL>0"
else
    fx_fail "D4. --lanes 1 stdout differs from the golden (cmp rc=$CMP_RC, exit $J1_RC)"
    diff "$GOLDEN" "$FX_TMP_ROOT/j1.out" 2>/dev/null | head -n 10 | fx_mask | sed 's/^/    | /'
fi

# --- D5: RUN_ALL_PROGRESS=off silences the parent's stderr ----------------
# NOT asserted as "stderr is empty": `set -m` may emit shell job control notices, and
# those are harmless — what matters is that no line reaches a downstream parser.
RUN_ALL_PROGRESS=off fx_exec "$ROOT" 60 "$FX_TMP_ROOT/quiet.out" "$FX_TMP_ROOT/quiet.err" --lanes 4 --all
Q_EXEC="$(fx_contract_field "$FX_TMP_ROOT/quiet.out" EXECUTED)"
N_PROGRESS="$(grep -c '^\[run-all\] ' "$FX_TMP_ROOT/quiet.err" || true)"
N_SHAPES="$(grep -cE "$FX_CONTRACT_RE"'|^FAIL:[[:blank:]]+.+[[:blank:]]\(exit -?[0-9]+\)[[:blank:]]*$|^Results:[[:blank:]]*.+$' "$FX_TMP_ROOT/quiet.err" || true)"
if [ "$Q_EXEC" = "3" ] && [ "$N_PROGRESS" = "0" ] && [ "$N_SHAPES" = "0" ]; then
    fx_pass "D5. RUN_ALL_PROGRESS=off: 3 tests ran, stderr has no '[run-all] ' line and no parser-shaped line"
else
    fx_fail "D5. want EXECUTED=3 with 0 progress lines and 0 parser-shaped stderr lines, got EXECUTED=$Q_EXEC progress=$N_PROGRESS shapes=$N_SHAPES"
fi

# --- D6: the positive side — progress ON, on stderr, for ORDINARY test entries ---

# D5 only proves OFF silences things; a runner that never emits progress would also pass it. The
# default (unset RUN_ALL_PROGRESS) is measured here: stderr-only, never parser-shaped, stdout unchanged.

PROG_OUT="$FX_TMP_ROOT/prog.out"
PROG_ERR="$FX_TMP_ROOT/prog.err"
fx_exec "$ROOT" 60 "$PROG_OUT" "$PROG_ERR" --lanes 4 --all
P_EXEC="$(fx_contract_field "$PROG_OUT" EXECUTED)"
P_ERR_N="$(grep -c '^\[run-all\] ' "$PROG_ERR" || true)"
P_OUT_N="$(grep -c '^\[run-all\] ' "$PROG_OUT" || true)"
P_SHAPES="$(grep -cE "$FX_CONTRACT_RE"'|^FAIL:[[:blank:]]+.+[[:blank:]]\(exit -?[0-9]+\)[[:blank:]]*$|^Results:[[:blank:]]*.+$' "$PROG_ERR" || true)"

if [ "$P_EXEC" = "3" ] && [ "$P_ERR_N" -ge 1 ] && [ "$P_OUT_N" = "0" ]; then
    fx_pass "D6a. progress on by default: EXECUTED=3 with $P_ERR_N '[run-all] ' line(s) on stderr and 0 on stdout"
else
    fx_fail "D6a. want EXECUTED=3 with at least 1 '[run-all] ' stderr line and 0 on stdout, got EXECUTED=$P_EXEC stderr=$P_ERR_N stdout=$P_OUT_N"
fi

if [ "$P_EXEC" = "3" ] && [ "$P_SHAPES" = "0" ]; then
    fx_pass "D6b. EXECUTED=3 and no progress line is parser-shaped (no contract, no 'FAIL: ... (exit N)', no 'Results:')"
else
    fx_fail "D6b. want EXECUTED=3 with 0 parser-shaped stderr lines under progress, got EXECUTED=$P_EXEC shapes=$P_SHAPES"
fi

P_NAMED=0
for id in g1 g2 g3; do
    grep -q "^\[run-all\] .*$id\.sh" "$PROG_ERR" && P_NAMED=$((P_NAMED + 1))
done
if [ "$P_EXEC" = "3" ] && [ "$P_NAMED" = "3" ]; then
    fx_pass "D6c. all 3 ordinary test entries that ran are named by a '[run-all] ' progress line"
else
    fx_fail "D6c. want each of the 3 executed ordinary test entries named by a progress line, got EXECUTED=$P_EXEC named=$P_NAMED of 3"
fi

cmp -s "$FX_TMP_ROOT/quiet.out" "$PROG_OUT"
P_SAME=$?
if [ "$P_EXEC" = "3" ] && [ "$P_SAME" -eq 0 ]; then
    fx_pass "D6d. EXECUTED=3 and turning progress on leaves stdout byte-identical to RUN_ALL_PROGRESS=off"
else
    fx_fail "D6d. want EXECUTED=3 with stdout identical to the RUN_ALL_PROGRESS=off run, got EXECUTED=$P_EXEC cmp=$P_SAME"
fi

ON_OUT="$FX_TMP_ROOT/progon.out"
ON_ERR="$FX_TMP_ROOT/progon.err"
RUN_ALL_PROGRESS=on fx_exec "$ROOT" 60 "$ON_OUT" "$ON_ERR" --lanes 4 --all
ON_EXEC="$(fx_contract_field "$ON_OUT" EXECUTED)"
ON_ERR_N="$(grep -c '^\[run-all\] ' "$ON_ERR" || true)"
if [ "$ON_EXEC" = "3" ] && [ "$ON_ERR_N" = "$P_ERR_N" ] && cmp -s "$PROG_OUT" "$ON_OUT"; then
    fx_pass "D6e. EXECUTED=3: explicit RUN_ALL_PROGRESS=on is the default ($ON_ERR_N progress lines, identical stdout)"
else
    fx_fail "D6e. want the explicit 'on' spelling to equal the default, got EXECUTED=$ON_EXEC progress=$ON_ERR_N vs default $P_ERR_N"
fi

# --- D7 (#2687): the width comes from --lanes ------------------------------
# Observed through the progress line's `(lanes=<n>`, which caps at the test count, so
# the fixture holds 6 tests: every width under test (2..5) stays visible.
WIDE="$(fx_new_root)"
for i in 1 2 3 4 5 6; do fx_add_dummy "$WIDE" "w$i" --lines 1; done

# width_row <name> <args> <want-lanes>
width_row() {
    local name="$1" args="$2" want="$3" rc=0 l ex
    local out="$FX_TMP_ROOT/prec-$name.out" err="$FX_TMP_ROOT/prec-$name.err"
    eval "fx_exec \"\$WIDE\" 30 \"\$out\" \"\$err\" $args" || rc=$?
    l="$(grep -oE '\(lanes=[0-9]+' "$err" | head -n 1 | tr -dc '0-9')"
    ex="$(fx_contract_field "$out" EXECUTED)"
    assert_eq "D7/$name" "EXECUTED=6 lanes=$want" "EXECUTED=$ex lanes=${l:-none}"
}

while IFS='|' read -r name args want; do
    case "$name" in ''|\#*) continue ;; esac
    width_row "$(trim "$name")" "$(trim "$args")" "$(trim "$want")"
done <<'TABLE'
lanes-space-3       | --lanes 3 --all     | 3
lanes-equals-3      | --lanes=3 --all     | 3
lanes-2             | --lanes 2 --all     | 2
lanes-5             | --lanes 5 --all     | 5
TABLE

# --- D8 (#2687): --print-plan reports the width as lanes= ------------------
PLAN_OUT="$FX_TMP_ROOT/plan.out"
PLAN_ERR="$FX_TMP_ROOT/plan.err"
PLAN_RC=0
fx_exec "$WIDE" 30 "$PLAN_OUT" "$PLAN_ERR" --lanes 3 --print-plan --all || PLAN_RC=$?
if grep -qx 'lanes=3' "$PLAN_OUT"; then
    fx_pass "D8. --print-plan --lanes 3 prints 'lanes=3' (exit $PLAN_RC)"
else
    fx_fail "D8. want a 'lanes=3' line in the --print-plan output, got: $(head -n 5 "$PLAN_OUT" | fx_mask | tr '\n' ' ')"
fi

# --- AC6 (#2687): no --lanes = unlimited per run ---------------------------
# Unlimited is checked through the notice line; the progress `(lanes=` shows the
# start width, which #2692's slow start caps at 4 (the 6 tests and a pool of 7 would allow more),
# while the lane-pool rows (max lanes per host - 1 = 3) stay below that start width.
# The host pin wins over the measured record 8 (the record is not read); nproc answers 1024
# so the logical-CPU ceiling never trims the pin.
AC6_CPU="$FX_TMP_ROOT/ac6-cpu"; mkdir -p "$AC6_CPU"
printf '#!/bin/sh\nprintf "%%s\\n" 1024\n' > "$AC6_CPU/nproc"; chmod +x "$AC6_CPU/nproc"
AC6_ROOT="$(FX_WITH_LANES=1 fx_new_root)"
for i in 1 2 3 4 5 6; do fx_add_dummy "$AC6_ROOT" "u$i" --lines 1; done
AC6_LIB="$FX_REPO_ROOT/bin/lib/run-all-parallelism.sh"
ac6_lib() { env "PATH=$AC6_CPU:$PATH" bash -c '. "$1" >/dev/null 2>&1 || exit 0; "$2"' _ "$AC6_LIB" "$1" 2>/dev/null; }
AC6_HID="$(ac6_lib run_all_host_id)"; AC6_OS="$(ac6_lib run_all_os_attr)"
printf 'schema=4\nhost_id=%s\nos=%s\nmax_lanes_per_host=8\nmeasured_at=2026-01-01T00:00:00Z\nsample_size=24\nrepeat=3\nlogical_cpu_count=1024\nmax_width_measured=16\nwidth_limit=candidates\n' \
    "$AC6_HID" "$AC6_OS" > "$FX_CACHE_DIR/parallelism.conf"

# ac6_row <name> <host-pin> <want-lanes>
ac6_row() {
    local name="$1" pin="$2" want="$3" rc=0 l ex
    local out="$FX_TMP_ROOT/ac6-$name.out" err="$FX_TMP_ROOT/ac6-$name.err"
    TEST_MAX_LANES_PER_HOST="$pin" FX_PATH_PREFIX="$AC6_CPU" fx_exec "$AC6_ROOT" 60 "$out" "$err" --all || rc=$?
    l="$(grep -oE '\(lanes=[0-9]+' "$err" | head -n 1 | tr -dc '0-9')"
    ex="$(fx_contract_field "$out" EXECUTED)"
    assert_eq "AC6/$name" "EXECUTED=6 lanes=$want" "EXECUTED=$ex lanes=${l:-none}"
    if grep -qF 'max lanes per run: unlimited (default)' "$err"; then
        fx_pass "AC6/$name/notice. stderr says 'max lanes per run: unlimited (default)'"
    else
        fx_fail "AC6/$name/notice. want stderr 'max lanes per run: unlimited (default)'"
    fi
}
while IFS='|' read -r name pin want; do
    case "$name" in ''|\#*) continue ;; esac
    ac6_row "$(trim "$name")" "$(trim "$pin")" "$(trim "$want")"
done <<'TABLE'
# name            | host pin | want lanes
no-lanes-flag   | 8        | 4
lane-pool-bound | 4        | 3
TABLE
rm -f "$FX_CACHE_DIR/parallelism.conf"

fx_finish
