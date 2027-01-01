#!/usr/bin/env bash
# tests/tests/run-all-child-env.sh — runner-only env vars must not reach the child tests (#3346).
# Tests: tests/run-all.sh
# Tags: tests, run-all, tl2, scope:common

# TL3 gap: the real scheduled audit launching the batch (bin/audit-test-debt setting
# RUN_ALL_DUR_DIR itself) is not run; here the caller's environment stands in for it.

set -uo pipefail

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
RUN_ALL="$SCRIPT_CHECKOUT_ROOT/tests/run-all.sh"
# shellcheck source=tests/lib/harness.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"
# shellcheck source=tests/lib/load-sample2-fixture.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/load-sample2-fixture.sh"

TMP_ROOT="$(make_tmp)"; readonly TMP_ROOT
trap 'rm -rf "${TMP_ROOT:?}"' EXIT
harness_isolate "$TMP_ROOT"

export TESTS_DIR="$TMP_ROOT/suite"
unset CLAUDE_CODE_SESSION_ID TEST_LANES_HELD RUN_ALL_PIN_BASE RUN_ALL_TEST_DEBT_LEDGER
ls2_idle_probe "$TMP_ROOT/idle-probe"
export TEST_LANES_LOAD_PROBE_CMD="$LS2_IDLE_PROBE"
export RUN_ALL_CONFIG_VAR_CMD="$TMP_ROOT/no-such-config-var"

MARKER=CHILD_ENV_PROBE_DUR_DIR_ABSENT
PROBE_KEY=child-env-probe.sh
PROBE="$TESTS_DIR/$PROBE_KEY"
mkdir -p "$TESTS_DIR"
cat > "$PROBE" <<PROBE_BODY
#!/usr/bin/env bash
[ -z "\${RUN_ALL_DUR_DIR+x}" ] || exit 1
echo $MARKER
PROBE_BODY

# run_probe <case-dir> <env-arg>... — the real runner on the probe, under the given env(1) arguments.
run_probe() {
    local dir="$1"
    shift
    mkdir -p "$dir"
    RUNNER_RC=0
    run_with_timeout 60 env "$@" RUN_ALL_CACHE_DIR="$dir/cache" bash "$RUN_ALL" --lanes 1 "$PROBE" \
        >"$dir/stdout" 2>"$dir/stderr" || RUNNER_RC=$?
}

# has_probe_row <file>... — some existing ledger file holds a row whose key field (the 5th of
# `<rid>|<secs>|<verdict>|<termination>|<key>`) is exactly the probe's key.
has_probe_row() {
    local f
    for f in "$@"; do
        [ -f "$f" ] && awk -F'|' -v k="$PROBE_KEY" '!/^#/ && $5 == k { hit = 1 } END { exit !hit }' "$f" && return 0
    done
    return 1
}

# has_any_row <file>... — some existing ledger file holds a row of any key; `#` lines are headers.
has_any_row() {
    local f
    for f in "$@"; do
        [ -f "$f" ] && awk 'NF && !/^#/ { hit = 1 } END { exit !hit }' "$f" && return 0
    done
    return 1
}

check_runner() {
    local dir="$1"
    if [ "$RUNNER_RC" -eq 0 ]; then pass "runner exits 0"; else fail "runner exits 0" "rc=$RUNNER_RC"; fi
    if grep -qxF -- "$MARKER" "$dir/stdout"; then
        pass "child does not see RUN_ALL_DUR_DIR"
    else
        fail "child does not see RUN_ALL_DUR_DIR" "marker $MARKER is absent from runner stdout"
    fi
}

# dump_on_failure <case-dir> <fail-count-before>
dump_on_failure() {
    [ "$FAIL" -gt "$2" ] || return 0
    echo "--- runner rc=$RUNNER_RC; stdout ---"
    cat "$1/stdout"
    echo "--- runner stderr ---"
    cat "$1/stderr"
    echo "--- end of runner output ---"
}

case_begin "caller-sets-dur-dir" "tests/run-all.sh"
CASE_DIR="$TMP_ROOT/set"
FAIL_BEFORE=$FAIL
run_probe "$CASE_DIR" RUN_ALL_DUR_DIR="$CASE_DIR/dur"
check_runner "$CASE_DIR"
if has_probe_row "$CASE_DIR"/dur/dur.3.*.log; then
    pass "runner records the probe in the caller's RUN_ALL_DUR_DIR"
else
    fail "runner records the probe in the caller's RUN_ALL_DUR_DIR" "no row for $PROBE_KEY"
fi
if has_any_row "$CASE_DIR"/cache/durations/dur.*.log; then
    fail "default ledger stays untouched" "measurement row under cache/durations"
else
    pass "default ledger stays untouched"
fi
dump_on_failure "$CASE_DIR" "$FAIL_BEFORE"
case_end

case_begin "caller-unsets-dur-dir" "tests/run-all.sh"
CASE_DIR="$TMP_ROOT/unset"
FAIL_BEFORE=$FAIL
run_probe "$CASE_DIR" -u RUN_ALL_DUR_DIR
check_runner "$CASE_DIR"
if has_probe_row "$CASE_DIR"/cache/durations/dur.3.*.log; then
    pass "runner records the probe in <cache>/durations"
else
    fail "runner records the probe in <cache>/durations" "no row for $PROBE_KEY"
fi
dump_on_failure "$CASE_DIR" "$FAIL_BEFORE"
case_end

echo "Total: PASS=$PASS FAIL=$FAIL SKIP=$SKIP"
[ "$FAIL" -eq 0 ]
