#!/usr/bin/env bash
# g3-calibration-not-triggered.sh — a normal run never calibrates, in any cache state.
# Tests: tests/run-all.sh, bin/calibrate-test-parallelism.sh, bin/lib/run-all-parallelism.sh
# Tags: tests, bin, parallel, calibrator, sentinel, no-auto-calibration, TL2, scope:issue-specific
# Serial: timing-sensitive parallelism measurements must not compete with other tests
# WHY (CPR-WPH): g-calibrator.sh only greps the calibrator's literal filename, which passes for
# any indirect invocation; four layered sentinels (L1 measure-cmd seam, L2 BASH_ENV script-path
# log, L3 PATH shim, L4 cache byte-diff) prove it behaviourally instead, over absent/corrupt/
# host/v1/os-version-stale, v4, v3, legacy-v2, never-ask-file, host-pin and RUN_CALIBRATION=1. Temp fixtures isolate the cache
# dir and TESTS_DIR; the closing case re-checks the real ~/.claude/run-all. TL3 gap: a real CI
# wrapper outside tests/run-all.sh, mitigated by bin/check-verification-gate.sh.

[ "${TEST_FIXTURE_GROUP:-}" = "feature-1832-run-all-parallel" ] || { echo "run through the feature-1832-run-all-parallel entry" >&2; exit 1; }
set -u

# isolation (#2512): pin state and plans dirs once for this file
_ISOLATION_TMP_ROOT="$(mktemp -d)"; readonly _ISOLATION_TMP_ROOT
mkdir -p "$_ISOLATION_TMP_ROOT/workflow-state" "$_ISOLATION_TMP_ROOT/plans"
export WORKFLOW_STATE_DIR="$_ISOLATION_TMP_ROOT/workflow-state" WORKFLOW_PLANS_DIR="$_ISOLATION_TMP_ROOT/plans"

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
RUNNER="$SCRIPT_CHECKOUT_ROOT/tests/run-all.sh"
CAL_REL="bin/calibrate-test-parallelism.sh"
CAL="$SCRIPT_CHECKOUT_ROOT/$CAL_REL"
LIB_REL="bin/lib/run-all-parallelism.sh"
LIB="$SCRIPT_CHECKOUT_ROOT/$LIB_REL"
# shellcheck source=../../lib/harness.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"   # for the case markers; the reporters below replace its own

PASS=0
FAIL=0
pass() { echo "PASS: $1"; PASS=$((PASS + 1)); }
fail() { echo "FAIL: $1"; [ -n "${2:-}" ] && echo "    detail: $2"; FAIL=$((FAIL + 1)); }
assert_eq() {
    local name="$1" want="$2" got="$3"
    if [ "$want" = "$got" ]; then pass "$name"
    else fail "$name" "want=$(printf '%q' "$want") got=$(printf '%q' "$got")"; fi
}
run_with_timeout() { local s="$1"; shift; bash "$SCRIPT_CHECKOUT_ROOT/bin/run-with-timeout.sh" "$s" "$@"; }
trim() { local s="$1"; s="${s#"${s%%[![:space:]]*}"}"; printf '%s' "${s%"${s##*[![:space:]]}"}"; }

TMPD="$(mktemp -d 2>/dev/null || echo "${TMPDIR:-/tmp}/ra-nocal-$$")"
mkdir -p "$TMPD"
trap 'rm -rf "$TMPD"' EXIT

# --- fixture isolation (rules/test/fixture-isolation.md) --------------------
export WORKFLOW_STATE_DIR="$TMPD/workflow-state"
export WORKFLOW_PLANS_DIR="$TMPD/workflow-plans"
mkdir -p "$WORKFLOW_STATE_DIR" "$WORKFLOW_PLANS_DIR"
unset CLAUDE_CODE_SESSION_ID
CACHE_DIR="$TMPD/cache"; mkdir -p "$CACHE_DIR"
CACHE_FILE="$CACHE_DIR/parallelism.conf"
GOLDEN="$TMPD/golden.conf"
# #2687: the load sampler always runs; every run gets an idle stub probe, never the real one.
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/load-sample2-fixture.sh"
ls2_idle_probe "$TMPD/idle-probe"

REAL_RUN_ALL="${HOME:-/nonexistent}/.claude/run-all"
REAL_PRE=0; [ -e "$REAL_RUN_ALL" ] && REAL_PRE=1

FX="$TMPD/fx"; mkdir -p "$FX"
for i in 1 2 3 4 5; do printf '#!/usr/bin/env bash\nexit 0\n' > "$FX/t$i.sh"; done

BOGUS_HOST="zz-not-this-host|zz-arch|zz-name"
MEASURED_AT="2026-01-02T03:04:05Z"

# --- sentinel installation --------------------------------------------------
CAL_LOG="$TMPD/calibration-invocations.log"; SCRIPT_LOG="$TMPD/bash-scripts.log"

# L1 — the approved measurement seam. Prints a plausible elapsed-ms so that a
# calibrator that DID start would proceed and be recorded rather than hang.
SENT_MEASURE="$TMPD/sentinel-measure.sh"
cat > "$SENT_MEASURE" <<SENT
#!/usr/bin/env bash
printf 'L1-measure %s\n' "\$*" >> "$CAL_LOG"
printf '1000\n'
SENT

# L3 — a PATH shim carrying the calibrator's own name.
SHIM_DIR="$TMPD/shim"; mkdir -p "$SHIM_DIR"
SENT_SHIM="$SHIM_DIR/calibrate-test-parallelism.sh"
cat > "$SENT_SHIM" <<SENT
#!/usr/bin/env bash
printf 'L3-path-shim %s\n' "\$*" >> "$CAL_LOG"
SENT

# L2 — sourced by every non-interactive bash, so it sees the script path even
# when the caller built that path at runtime.
PROBE="$TMPD/bash-env-probe.sh"
cat > "$PROBE" <<PROBE_EOF
printf '%s\n' "\${0:-}" >> "$SCRIPT_LOG" 2>/dev/null
true
PROBE_EOF

# #2687: the logical CPU count caps max lanes per host; pin it on the same PATH dir (16 > 6).
printf '#!/usr/bin/env bash\necho 16\n' > "$SHIM_DIR/nproc"
printf '#!/usr/bin/env bash\necho 16\n' > "$SHIM_DIR/getconf"

chmod +x "$SENT_MEASURE" "$SENT_SHIM" "$SHIM_DIR/nproc" "$SHIM_DIR/getconf" 2>/dev/null || true

# --- drivers ----------------------------------------------------------------
R_OUT=""; R_ERR=""; R_RC=0
# run_runner <cal-env-mode> [host-pin|-] — a normal run with all sentinels armed;
# `-` (default) leaves TEST_MAX_LANES_PER_HOST unset, so the record is read (#2687).
run_runner() {
    local mode="$1" pin="${2:--}"
    local envs unsets
    envs=("RUN_ALL_CACHE_DIR=$CACHE_DIR" "TESTS_DIR=$FX"
          "RUN_ALL_CALIBRATION_MEASURE_CMD=$SENT_MEASURE"
          "BASH_ENV=$PROBE" "PATH=$SHIM_DIR:$PATH" "TEST_LANES_LOAD_PROBE_CMD=$LS2_IDLE_PROBE")
    [ "$pin" = "-" ] || envs+=("TEST_MAX_LANES_PER_HOST=$pin")
    [ "$mode" = "forced" ] && envs+=("RUN_CALIBRATION=1")
    R_RC=0
    : > "$TMPD/stderr.txt"
    envs+=("RUN_ALL_CONFIG_VAR_CMD=$TMPD/absent-get-config-var" "RUN_ALL_RETIRED_KEYS_CMD=true")
    unsets=(-u TEST_LANES -u TEST_LANES_HELD -u TEST_MAX_LANES_PER_HOST)
    # --- BEGIN temporary: retired TEST_MAX_JOBS_* keys warning, test jobs -> lanes migration added 2026-12-16 ---
    # deletion-condition: the user confirms no .env, .env.local or shell profile on any of their hosts still sets a TEST_MAX_JOBS_* key
    unsets+=(-u TEST_MAX_JOBS_PER_RUN -u TEST_MAX_JOBS_PER_HOST -u AUTO_CONFIG_TEST_MAX_JOBS)
    # --- END temporary: retired TEST_MAX_JOBS_* keys warning, test jobs -> lanes migration ---
    R_OUT="$(run_with_timeout 90 env "${unsets[@]}" "${envs[@]}" bash "$RUNNER" "$FX/t1.sh" \
        2>"$TMPD/stderr.txt")" || R_RC=$?
    R_ERR="$(cat "$TMPD/stderr.txt")"
}

# #2079: the runner no longer reads the record; the rejection token rides the `lanes:` line.
lanes_line() { printf '%s\n' "$R_ERR" | grep -E '^\[run-all\] lanes: ' | head -1; }
reason_token() {
    local line t
    line="$(lanes_line)"
    for t in missing malformed host-mismatch schema-mismatch bad-os bad-max-lanes-per-host \
             unknown-key duplicate-key; do
        case " $line " in *[!a-z-]"$t"[!a-z-]*) printf '%s' "$t"; return 0 ;; esac
    done
    printf '(no-notice)'
}

contract_count() {
    printf '%s\n' "$1" | grep -cE '^[[:space:]]*RUN_CONTRACT: PASS=[0-9]+ FAIL=[0-9]+ SKIP=[0-9]+ EXECUTED=[0-9]+' || true
}

# calibrator_traces — every sentinel hit, collapsed to one comparable count.
calibrator_traces() {
    local direct indirect
    direct="$(grep -c . "$CAL_LOG" 2>/dev/null || true)"; direct="${direct:-0}"
    indirect="$(grep -ci 'calibrat' "$SCRIPT_LOG" 2>/dev/null || true)"; indirect="${indirect:-0}"
    printf '%s' "$((direct + indirect))"
}

arm_sentinels() { : > "$CAL_LOG"; : > "$SCRIPT_LOG"; }

# gen_cache <host_id> <os> — a v4 record (#2687) with max_lanes_per_host=6, measured at the
# pinned logical CPU count 16 below a user-set ladder top (no recalibrate advice applies).
gen_cache() {
    printf 'schema=4\nhost_id=%s\nos=%s\nmax_lanes_per_host=6\nmeasured_at=%s\nsample_size=24\nrepeat=3\n' \
        "$1" "$2" "$MEASURED_AT"
    printf 'logical_cpu_count=16\nmax_width_measured=8\nwidth_limit=widths\n'
}
# --- BEGIN temporary: parallelism record schema 3 -> 4, test jobs -> lanes migration added 2026-12-16 ---
# deletion-condition: every host using this repository has a schema-4 parallelism record
# gen_cache_v3 <host_id> <os> — the pre-rename v3 record, still accepted without advice (C3-1).
gen_cache_v3() {
    printf 'schema=3\nhost_id=%s\nos=%s\nmax_jobs_per_host=6\nmeasured_at=%s\nsample_size=24\nrepeat=3\n' \
        "$1" "$2" "$MEASURED_AT"
    printf 'logical_cpu_count=16\nmax_width_measured=8\nwidth_limit=jobs-list\n'
}
# gen_cache_v2 <host_id> <os> — the legacy 7-key record, still accepted (#2687).
gen_cache_v2() {
    printf 'schema=2\nhost_id=%s\nos=%s\nmax_jobs_per_host=6\nmeasured_at=%s\nsample_size=24\nrepeat=3\n' \
        "$1" "$2" "$MEASURED_AT"
}
# gen_cache_v1 <host_id> — the stage-1 schema, which the v2 reader must reject.
gen_cache_v1() {
    printf 'schema=1\nhost_id=%s\ncount_bucket=1\njobs=6\nmeasured_at=%s\nsample_size=24\nrepeat=3\n' \
        "$1" "$MEASURED_AT"
}
# --- END temporary: parallelism record schema 3 -> 4, test jobs -> lanes migration ---

REAL_HOST=""; REAL_OS=""; OTHER_OS=""
lib_eval() {
    [ -f "$LIB" ] || return 1
    run_with_timeout 30 bash -c \
        'set -u; . "$0" >/dev/null 2>&1 || exit 1; eval "$1"' "$LIB" "$1" 2>/dev/null
}
# resolve_host — this host's id and OS attribute, plus a same-family attr with another version.
resolve_host() {
    REAL_HOST="$(lib_eval 'run_all_host_id')" || return 1
    REAL_OS="$(lib_eval 'run_all_os_attr')" || return 1
    case "$REAL_OS" in */*) ;; *) return 1 ;; esac
    OTHER_OS="${REAL_OS%%/*}/0.0.1-g3"
    [ -n "$REAL_HOST" ]
}

# ===========================================================================
# 1. Static augment — the literal-filename grep is kept, but only as a cheap
#    extra; the behavioural matrix below is what actually pins the invariant.
# ===========================================================================
case_static_augment() {
    local hits
    hits="$(grep -cE '(bash|sh|exec|source|^[[:space:]]*\.)[[:space:]]+[^[:space:]]*calibrate-test-parallelism\.sh' \
        "$RUNNER" 2>/dev/null || true)"
    assert_eq "g3-cal/static/runner-has-no-literal-invocation" "0" "$hits"
}

# ===========================================================================
# 2. Behavioural matrix — no cache state makes a normal run calibrate
# ===========================================================================
NEVER_ASK_FILE="$CACHE_DIR/calibration-never-ask.conf"
case_no_auto_calibration() {
    local name state want pin mode row had inv na_sig
    while IFS='|' read -r name state want pin; do
        name="$(trim "$name")"
        [ -z "$name" ] && continue
        case "$name" in \#*) continue ;; esac
        state="$(trim "$state")"; want="$(trim "$want")"; pin="$(trim "$pin")"

        for mode in neutral forced; do
            row="g3-cal/no-auto/$name/$mode"
            rm -f "$CACHE_FILE" "$NEVER_ASK_FILE"
            case "$state" in
                absent)  : ;;
                corrupt) printf 'this is not a key value file\nstill not one\n' > "$CACHE_FILE" ;;
                host)    gen_cache "$BOGUS_HOST" "Windows/10.0.26300" > "$CACHE_FILE" ;;
                v1|osdiff|v4|v3|legacy|neverask)
                    if ! resolve_host; then
                        for inv in sentinel-never-fired reason source run-exit-zero \
                                   one-contract cache-not-self-healed; do
                            fail "$row/$inv" "implementation missing: run_all_host_id/run_all_os_attr in $LIB_REL"
                        done
                        continue
                    fi
                    case "$state" in
                        v1)       gen_cache_v1 "$REAL_HOST" > "$CACHE_FILE" ;;
                        osdiff)   gen_cache "$REAL_HOST" "$OTHER_OS" > "$CACHE_FILE" ;;
                        v4)       gen_cache "$REAL_HOST" "$REAL_OS" > "$CACHE_FILE" ;;
                        v3)       gen_cache_v3 "$REAL_HOST" "$REAL_OS" > "$CACHE_FILE" ;;
                        legacy)   gen_cache_v2 "$REAL_HOST" "$REAL_OS" > "$CACHE_FILE" ;;
                        # #2687: a never-ask record left on disk is neither read nor deleted.
                        neverask) printf 'schema=1\nhost_id=%s\nrecorded_at=%s\n' "$REAL_HOST" "$MEASURED_AT" > "$NEVER_ASK_FILE" ;;
                    esac ;;
                *) fail "$row/sentinel-never-fired" "unknown fixture state: $state"; continue ;;
            esac
            had=0
            if [ -e "$CACHE_FILE" ]; then cp "$CACHE_FILE" "$GOLDEN"; had=1; fi
            na_sig="absent"; [ -e "$NEVER_ASK_FILE" ] && na_sig="$(cksum < "$NEVER_ASK_FILE")"

            arm_sentinels
            run_runner "$mode" "$pin"

            assert_eq "$row/sentinel-never-fired" "0" "$(calibrator_traces)"
            if [ "$want" = "measured" ]; then
                assert_eq "$row/reason" "(no-notice)" "$(reason_token)"
                case "$(lanes_line)" in
                    *"max lanes per host 6, source measured"*) pass "$row/source" ;;
                    *) fail "$row/source" "want 'max lanes per host 6, source measured', got [$(lanes_line)]" ;;
                esac
            elif [ "$want" = "pinned" ]; then
                # A host pin wins: the record is not read, and no calibration hint (#2687).
                case "$(lanes_line)" in
                    *"RUN_CALIBRATION=1"*) fail "$row/reason" "a host pin must not hint calibration: [$(lanes_line)]" ;;
                    *) pass "$row/reason" ;;
                esac
                case "$(lanes_line)" in
                    *"max lanes per host $pin, source env"*) pass "$row/source" ;;
                    *) fail "$row/source" "want 'max lanes per host $pin, source env' under a host pin, got [$(lanes_line)]" ;;
                esac
            elif [ "$want" = "missing-hint" ]; then
                assert_eq "$row/reason" "missing" "$(reason_token)"
                case "$(lanes_line)" in
                    *"calibrate with RUN_CALIBRATION=1"*) pass "$row/source" ;;
                    *) fail "$row/source" "a stale never-ask file must not suppress the hint: [$(lanes_line)]" ;;
                esac
                if [ "$na_sig" = "$( [ -e "$NEVER_ASK_FILE" ] && cksum < "$NEVER_ASK_FILE" || echo absent)" ]; then
                    pass "$row/never-ask-file-untouched"
                else fail "$row/never-ask-file-untouched" "the run rewrote or deleted calibration-never-ask.conf"; fi
            elif [ "$want" = "advice" ]; then
                # A same-family record from another OS version is still used, and only advises.
                case "$(lanes_line)" in
                    *"measured on $OTHER_OS, now $REAL_OS; re-run RUN_CALIBRATION=1 bash $CAL_REL"*) pass "$row/reason" ;;
                    *) fail "$row/reason" "want the re-calibration advice on the lanes: line, got [$(lanes_line)]" ;;
                esac
                case "$(lanes_line)" in
                    *"max lanes per host 6, source measured"*) pass "$row/source" ;;
                    *) fail "$row/source" "want 'max lanes per host 6, source measured' on the lanes: line" ;;
                esac
            else
                assert_eq "$row/reason" "$want" "$(reason_token)"
                case "$(lanes_line)" in
                    *"max lanes per host 4, source default"*) pass "$row/source" ;;
                    *) fail "$row/source" "want the lanes: line to fall back to 'max lanes per host 4, source default'" ;;
                esac
            fi
            assert_eq "$row/run-exit-zero" "0" "$R_RC"
            assert_eq "$row/one-contract" "1" "$(contract_count "$R_OUT")"

            if [ "$had" -eq 1 ]; then
                if cmp -s "$GOLDEN" "$CACHE_FILE"; then pass "$row/cache-not-self-healed"
                else fail "$row/cache-not-self-healed" "the run rewrote a cache it only had to reject"; fi
            elif [ -e "$CACHE_FILE" ]; then
                fail "$row/cache-not-self-healed" "the run created a cache; only the calibrator may write one"
            else pass "$row/cache-not-self-healed"; fi
        done
    done <<'TABLE'
# name             | cache state | want reason token / outcome | host pin (- = unset)
no-cache           | absent      | missing                     | -
corrupt-cache      | corrupt     | malformed                   | -
stale-host         | host        | host-mismatch               | -
v1-schema          | v1          | schema-mismatch             | -
os-version         | osdiff      | advice                      | -
v4-record          | v4          | measured                    | -
# --- BEGIN temporary: parallelism record schema 3 -> 4, test jobs -> lanes migration added 2026-12-16 ---
# deletion-condition: every host using this repository has a schema-4 parallelism record
v3-record          | v3          | measured                    | -
# --- END temporary: parallelism record schema 3 -> 4, test jobs -> lanes migration ---
legacy-v2-record   | legacy      | measured                    | -
host-pin           | v4          | pinned                      | 5
host-pin-nc        | absent      | pinned                      | 5
never-ask-ignored  | neverask    | missing-hint                | -
TABLE
}

# ===========================================================================
# 3. Decoy proves the BASH_ENV probe is live (an empty log alone is not proof).
# ===========================================================================
case_probe_is_live() {
    local decoy
    decoy="$TMPD/wrapper-for-calibrate-test-parallelism.sh"
    printf '#!/usr/bin/env bash\nexit 0\n' > "$decoy"
    arm_sentinels
    run_with_timeout 30 env "BASH_ENV=$PROBE" bash "$decoy" >/dev/null 2>&1 || true
    if [ "$(calibrator_traces)" -ge 1 ]; then pass "g3-cal/probe/sentinel-detects-indirect-run"
    else fail "g3-cal/probe/sentinel-detects-indirect-run" \
        "the BASH_ENV probe recorded nothing for a calibrator-named script — every empty-log row above is vacuous"; fi
    arm_sentinels
}

# ===========================================================================
# 4. The calibrator's explicit-run gate, asserted behaviourally
# ===========================================================================
# Each row gets its OWN cache dir. Sharing phase 2's would assert "a real prior run left no
# residue" — phase 2 legitimately grows durations/ — instead of "the gate writes nothing".
case_explicit_run_gate() {
    local name value rc entries envs gate_dir gate_n=0
    while IFS='|' read -r name value; do
        name="$(trim "$name")"
        [ -z "$name" ] && continue
        case "$name" in \#*) continue ;; esac
        value="$(trim "$value")"
        if [ ! -f "$CAL" ]; then
            fail "g3-cal/gate/$name/exits-77" "implementation missing: $CAL_REL"
            fail "g3-cal/gate/$name/writes-nothing" "implementation missing: $CAL_REL"
            fail "g3-cal/gate/$name/never-measures" "implementation missing: $CAL_REL"
            continue
        fi
        gate_n=$((gate_n + 1))
        gate_dir="$TMPD/gate-cache-$gate_n"
        rm -rf "$gate_dir"
        mkdir -p "$gate_dir"
        if [ -n "$(ls -A "$gate_dir" 2>/dev/null)" ]; then
            fail "g3-cal/gate/$name/fresh-cache-dir" "the per-row cache dir was not empty before the run"
        else
            pass "g3-cal/gate/$name/fresh-cache-dir"
        fi
        arm_sentinels
        envs=("RUN_ALL_CACHE_DIR=$gate_dir" "TESTS_DIR=$FX"
              "RUN_ALL_CALIBRATION_MEASURE_CMD=$SENT_MEASURE")
        [ "$value" != "<UNSET>" ] && envs+=("RUN_CALIBRATION=$value")
        rc=0
        run_with_timeout 60 env "${envs[@]}" bash "$CAL" \
            --sample 4 --widths "1 2" --repeat 3 --warmup 0 >/dev/null 2>&1 || rc=$?
        assert_eq "g3-cal/gate/$name/exits-77" "77" "$rc"
        entries="$(ls -A "$gate_dir" 2>/dev/null | tr '\n' ' ')"
        assert_eq "g3-cal/gate/$name/writes-nothing" "" "$entries"
        assert_eq "g3-cal/gate/$name/never-measures" "0" "$(calibrator_traces)"
    done <<'TABLE'
# name            | RUN_CALIBRATION value
unset             | <UNSET>
empty             |
zero              | 0
TABLE
}

# --- 5. The developer's real cache dir was never touched --------------------
case_real_home_untouched() {
    local now=0; [ -e "$REAL_RUN_ALL" ] && now=1
    assert_eq "g3-cal/isolation/real-home-run-all-untouched" "$REAL_PRE" "$now"
}

case_begin "runner-never-names-the-calibrator" "tests/run-all.sh"
case_static_augment
case_end
case_begin "no-cache-state-triggers-calibration" "tests/run-all.sh"
case_no_auto_calibration
case_end
case_begin "bash-env-sentinel-is-live" "tests/run-all.sh"
case_probe_is_live
case_end
case_begin "calibrator-opt-in-gate" "bin/calibrate-test-parallelism.sh"
case_explicit_run_gate
case_end
case_begin "real-cache-dir-untouched" "bin/lib/run-all-parallelism.sh"
case_real_home_untouched
case_end

echo ""
echo "Total: PASS=$PASS FAIL=$FAIL"
exit $((FAIL > 0 ? 1 : 0))
