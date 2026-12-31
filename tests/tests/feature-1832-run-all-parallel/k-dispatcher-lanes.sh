#!/usr/bin/env bash
# tests/tests/feature-1832-run-all-parallel/k-dispatcher-lanes.sh
# Tests: tests/run-all.sh, bin/calibrate-test-parallelism.sh, bin/lib/run-all-parallelism.sh, bin/worker-dispatch/workers/test-runner.js
# Tags: tests, bin, parallel, worker-dispatch, capability, security, TL1, scope:issue-specific
# Serial: timing-sensitive parallelism measurements must not compete with other tests

# WHY: the run-tests worker tunes the dispatched suite's parallelism through an
# int-typed, range-bounded `lanes` payload field -> `--lanes <n>` (omitted: no flag).
# ISOLATION: throwaway git family (temp main + linked worktree). HOME is pinned
# and runner deps are copied in: the dispatcher's child env is allowlisted.
# TL3 gap: real wall-clock speedup on a CI host (tests/bin/TL3-worker-dispatch-run-tests.sh).

[ "${TEST_FIXTURE_GROUP:-}" = "feature-1832-run-all-parallel" ] || { echo "run through the feature-1832-run-all-parallel entry" >&2; exit 1; }
set -u

command -v node >/dev/null 2>&1 || { echo "SKIP: node not found"; exit 77; }
command -v git >/dev/null 2>&1 || { echo "SKIP: git not found"; exit 77; }

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
DISPATCH_JS="$SCRIPT_CHECKOUT_ROOT/bin/worker-dispatch.js"
REAL_RUNNER="$SCRIPT_CHECKOUT_ROOT/tests/run-all.sh"
REAL_LIB="$SCRIPT_CHECKOUT_ROOT/bin/lib/run-all-parallelism.sh"

PASS=0
FAIL=0
pass() { echo "PASS: $1"; PASS=$((PASS + 1)); }
fail() { echo "FAIL: $1"; [ -n "${2:-}" ] && echo "    detail: $2"; FAIL=$((FAIL + 1)); }
assert_eq() {
    local name="$1" want="$2" got="$3"
    if [ "$want" = "$got" ]; then pass "$name"
    else fail "$name" "want=$(printf '%q' "$want") got=$(printf '%q' "$got")"; fi
}

if [ ! -f "$DISPATCH_JS" ] || [ ! -f "$REAL_RUNNER" ]; then
    fail "k-lanes/prerequisites" "dispatcher=$DISPATCH_JS runner=$REAL_RUNNER"
    echo ""; echo "Total: PASS=$PASS FAIL=$FAIL"; exit 1
fi

TMPD="$(mktemp -d 2>/dev/null || echo "${TMPDIR:-/tmp}/ra-k-$$")"
mkdir -p "$TMPD"
cleanup() { git -C "${MAIN_RAW:?}" worktree remove --force "$LINKED_RAW" >/dev/null 2>&1 || true; rm -rf "$TMPD"; }
trap cleanup EXIT

nodepath() { if command -v cygpath >/dev/null 2>&1; then cygpath -m "$1"; else echo "$1"; fi; }

# --- fixture isolation (rules/test/fixture-isolation.md) --------------------
export WORKFLOW_STATE_DIR="$TMPD/workflow-state"
export WORKFLOW_PLANS_DIR="$TMPD/plans"
mkdir -p "$WORKFLOW_STATE_DIR" "$WORKFLOW_PLANS_DIR"
unset CLAUDE_CODE_SESSION_ID
export RUN_ALL_CACHE_DIR="$TMPD/cache"
mkdir -p "$RUN_ALL_CACHE_DIR"
FIX_HOME="$TMPD/home"; mkdir -p "$FIX_HOME/.claude"
# Defined after the pins above so no bin/ exec can run before isolation (#2512).
run_with_timeout() { local s="$1"; shift; bash "$SCRIPT_CHECKOUT_ROOT/bin/run-with-timeout.sh" "$s" "$@"; }

# --- git family fixture -----------------------------------------------------
MAIN_RAW="$TMPD/mainrepo"
LINKED_RAW="$TMPD/linked-wt"
mkdir -p "$MAIN_RAW"
git -C "${MAIN_RAW:?}" init -q -b main
git -C "${MAIN_RAW:?}" config user.email "test@example.com"
git -C "${MAIN_RAW:?}" config user.name "Test"
git -C "${MAIN_RAW:?}" config core.hooksPath /dev/null
echo init > "$MAIN_RAW/README.md"
# #2473: the worker refuses a target without a tests section, so the family commits one (dummies sit in tests/ -> flat).
printf '%s\n' '{"tests":{"dir":"tests","categorization":"flat","testHarness":"off","caseMarker":"off"}}' > "$MAIN_RAW/.agents.json"
git -C "${MAIN_RAW:?}" add README.md .agents.json >/dev/null 2>&1
git -C "${MAIN_RAW:?}" commit -q --no-verify -m initial >/dev/null 2>&1
git -C "${MAIN_RAW:?}" worktree add -q -b feature/lanes-probe "$LINKED_RAW" >/dev/null 2>&1
if [ ! -d "$LINKED_RAW" ]; then
    fail "k-lanes/fixture/linked-worktree" "git worktree add failed"
    echo ""; echo "Total: PASS=$PASS FAIL=$FAIL"; exit 1
fi
MAIN="$(nodepath "$MAIN_RAW")"
LINKED="$(nodepath "$LINKED_RAW")"
PLANS="$(nodepath "$WORKFLOW_PLANS_DIR")"

# --- the runner under the linked worktree -----------------------------------
# A faithful `cp` of the real runner, reached through a one-line wrapper that
# records the argv the worker chose. The real tests/run-all.sh is never edited,
# and the wrapper adds no behaviour of its own beyond the log line.
# #2473: only the agents repo itself (runAllSelf) runs its own worktree's runner, so the
# dispatcher is a copy inside MAIN: the family is then the script checkout's own repo.
cp -r "$SCRIPT_CHECKOUT_ROOT/bin" "$SCRIPT_CHECKOUT_ROOT/hooks" "$MAIN_RAW/"; DISPATCH_JS="$MAIN_RAW/bin/worker-dispatch.js"
ARGV_LOG="$TMPD/argv.log"; RUN_LOG="$TMPD/run.log"
: > "$ARGV_LOG"
: > "$RUN_LOG"
mkdir -p "$LINKED_RAW/tests" "$LINKED_RAW/bin/lib"
cp "$REAL_RUNNER" "$LINKED_RAW/tests/.real-run-all.sh"
[ -f "$REAL_LIB" ] && cp "$REAL_LIB" "$LINKED_RAW/bin/lib/run-all-parallelism.sh"
# shellcheck source=../../lib/test-language-registry-fixture.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/test-language-registry-fixture.sh"
install_test_language_registry "$LINKED_RAW" "$SCRIPT_CHECKOUT_ROOT"
{
    printf '#!/usr/bin/env bash\n'
    printf 'printf "%%s\\n" "$*" >> %s\n' "\"$ARGV_LOG\""
    printf 'exec bash %s "$@"\n' "\"$LINKED_RAW/tests/.real-run-all.sh\""
} > "$LINKED_RAW/tests/run-all.sh"

# Four equal-cost dummies that bracket their own execution in a shared log.
# Serial execution can only ever produce S1 E1 S2 E2 ...; two S lines in a row is
# proof that two of them were alive at the same moment.
for n in 1 2 3 4; do
    {
        printf '#!/usr/bin/env bash\n'
        printf '# Tests: tests/run-all.sh\n'
        printf '# Tags: fixture, scope:issue-specific\n'
        printf 'printf "S%%s\\n" %s >> %s\n' "$n" "\"$RUN_LOG\""
        printf 'sleep 1\n'
        printf 'printf "E%%s\\n" %s >> %s\n' "$n" "\"$RUN_LOG\""
        printf 'exit 0\n'
    } > "$LINKED_RAW/tests/d$n.sh"
done
TEST_ARGS='"tests/d1.sh","tests/d2.sh","tests/d3.sh","tests/d4.sh"'

# --- drivers ----------------------------------------------------------------
DOUT=""
DRC=0
DISPATCH_N=0
# dispatch <label> <payload-json> — a payload is one-shot, so each call writes a new file.
dispatch() {
    local json="$2" pfile
    DISPATCH_N=$((DISPATCH_N + 1))
    pfile="$WORKFLOW_STATE_DIR/k-lanes.control/worker-test-runner-$DISPATCH_N.json"
    mkdir -p "$WORKFLOW_STATE_DIR/k-lanes.control"
    printf '%s' "$json" > "$pfile"
    : > "$ARGV_LOG"
    : > "$RUN_LOG"
    DRC=0
    DOUT="$(run_with_timeout 120 env "HOME=$FIX_HOME" "WORKFLOW_PLANS_DIR=$PLANS" \
        node "$DISPATCH_JS" test-runner "$MAIN" "$(nodepath "$pfile")" 2>&1)" || DRC=$?
}
# Number of adjacent "two starts in a row" pairs in the shared log.
overlaps() { awk '{c=substr($0,1,1); if (c=="S" && p=="S") n++; p=c} END {print n+0}' "$RUN_LOG"; }
started()  { grep -c '^S' "$RUN_LOG" 2>/dev/null || true; }
argv_line() { head -1 "$ARGV_LOG" 2>/dev/null || true; }
yaml_field() { printf '%s\n' "$DOUT" | sed -n "s/^$1: //p" | head -1; }
# assert_rejected_before_run <case-prefix> — the common invariants of a refused payload.
assert_rejected_before_run() {
    assert_eq "$1/status-runner-error" "runner-error" "$(yaml_field status)"
    assert_eq "$1/exit-code-minus-one" "-1" "$(yaml_field exit_code)"
    assert_eq "$1/dispatcher-exit-zero" "0" "$DRC"
    assert_eq "$1/runner-never-started" "0" "$(wc -l < "$ARGV_LOG" | tr -d ' ')"
    assert_eq "$1/no-test-executed" "0" "$(started)"
}

# ===========================================================================
# 1. lanes:1 — an explicit request for serial execution must be obeyed
# ===========================================================================
case_lanes_one() {
    dispatch "l1" "{\"cwd\":\"$LINKED\",\"test_args\":[$TEST_ARGS],\"timeout_seconds\":60,\"lanes\":1}"
    # Without this row "no overlap" would pass on a run where nothing executed.
    assert_eq "k-lanes/l1/all-four-ran" "4" "$(started)"
    assert_eq "k-lanes/l1/no-overlap" "0" "$(overlaps)"
    case " $(argv_line) " in
        *" --lanes 1 "*) pass "k-lanes/l1/argv-carries-lanes-1" ;;
        *) fail "k-lanes/l1/argv-carries-lanes-1" "the worker did not pass '--lanes 1' to tests/run-all.sh" ;;
    esac
}

# ===========================================================================
# 2. lanes:4 — the same corpus must actually overlap
# ===========================================================================
case_lanes_four() {
    dispatch "l4" "{\"cwd\":\"$LINKED\",\"test_args\":[$TEST_ARGS],\"timeout_seconds\":60,\"lanes\":4}"
    assert_eq "k-lanes/l4/all-four-ran" "4" "$(started)"
    if [ "$(overlaps)" -ge 1 ]; then pass "k-lanes/l4/overlap-observed"
    else fail "k-lanes/l4/overlap-observed" \
        "lanes:4 produced a strictly serial S/E sequence — nothing ran concurrently"; fi
    case " $(argv_line) " in
        *" --lanes 4 "*) pass "k-lanes/l4/argv-carries-lanes-4" ;;
        *) fail "k-lanes/l4/argv-carries-lanes-4" "the worker did not pass '--lanes 4' to tests/run-all.sh" ;;
    esac
}

# ===========================================================================
# 3. lanes omitted — no --lanes flag, a deadline below the worker's budget, and
#    an otherwise unchanged output contract
# ===========================================================================
case_lanes_omitted() {
    local line
    dispatch "omitted" "{\"cwd\":\"$LINKED\",\"test_args\":[$TEST_ARGS],\"timeout_seconds\":60}"
    line=" $(argv_line) "
    assert_eq "k-lanes/omitted/dispatcher-exit-zero" "0" "$DRC"
    assert_eq "k-lanes/omitted/status-pass" "pass" "$(yaml_field status)"
    assert_eq "k-lanes/omitted/exit-code-zero" "0" "$(yaml_field exit_code)"
    assert_eq "k-lanes/omitted/all-four-ran" "4" "$(started)"
    if printf '%s\n' "$DOUT" | grep -qE '^RUN_CONTRACT: PASS=4 FAIL=0 SKIP=0 EXECUTED=4 UNRUNNABLE=0 TIMEOUT=0$'; then
        pass "k-lanes/omitted/contract-rendered"
    else fail "k-lanes/omitted/contract-rendered" \
        "the worker did not render 'RUN_CONTRACT: PASS=4 FAIL=0 SKIP=0 EXECUTED=4 UNRUNNABLE=0 TIMEOUT=0'"; fi
    # An absent `lanes` is a deferral, not a number: the worker adds no --lanes and
    # the suite resolves its own width (no lanes lib copied here, so the built-in 4).
    case "$line" in
        *" --lanes"*) fail "k-lanes/omitted/argv-omits-explicit-lanes" \
                          "an absent lanes field must not be turned into a concrete --lanes <n>" ;;
        *) pass "k-lanes/omitted/argv-omits-explicit-lanes" ;;
    esac
    if [ "$(overlaps)" -ge 1 ]; then pass "k-lanes/omitted/still-runs-in-parallel"
    else fail "k-lanes/omitted/still-runs-in-parallel" \
        "with no lanes field the suite must still resolve a parallel width"; fi
    # max(30, 60 - 5): the suite must give up before the worker's own budget does.
    case "$line" in
        *" --deadline 55 "*) pass "k-lanes/omitted/argv-carries-deadline" ;;
        *) fail "k-lanes/omitted/argv-carries-deadline" \
               "expected '--deadline 55' from timeout_seconds=60" ;;
    esac
}

# ===========================================================================
# 4. Out-of-domain lanes values are rejected by capability.js, and the rejection
#    happens BEFORE anything is executed.
# ===========================================================================
case_rejections() {
    local name json
    while IFS='|' read -r name json; do
        [ -z "$name" ] && continue
        case "$name" in \#*) continue ;; esac
        name="$(echo "$name" | xargs)"
        dispatch "reject-$name" "{\"cwd\":\"$LINKED\",\"test_args\":[$TEST_ARGS],\"timeout_seconds\":60,$json}"
        assert_rejected_before_run "k-lanes/reject/$name"
        # Which wall rejects moves once `lanes` is declared (structure accepts the
        # key, capability rejects the value), so the assertion is on the two
        # invariants that do not move: a wall said no, and it named the field.
        if printf '%s\n' "$DOUT" | grep -qE "^summary: .*(capability|payload):" \
            && printf '%s\n' "$DOUT" | grep -q 'lanes'; then
            pass "k-lanes/reject/$name/rejection-names-the-lanes-field"
        else fail "k-lanes/reject/$name/rejection-names-the-lanes-field" \
            "the rejection summary must come from a validation wall and name 'lanes'"; fi
    done <<TABLE
lanes-zero   | "lanes":0
lanes-string | "lanes":"4"
lanes-huge   | "lanes":99999
lanes-float  | "lanes":2.5
TABLE
}

# --- BEGIN temporary: retired TEST_MAX_JOBS_* keys warning, test jobs -> lanes migration added 2026-12-16 ---
# deletion-condition: the user confirms no .env, .env.local or shell profile on any of their hosts still sets a TEST_MAX_JOBS_* key
# ===========================================================================
# 5. The retired `jobs` field is an unknown field, not an alias of `lanes`
# ===========================================================================
case_retired_field() {
    dispatch "retired" "{\"cwd\":\"$LINKED\",\"test_args\":[$TEST_ARGS],\"timeout_seconds\":60,\"jobs\":1}"
    assert_rejected_before_run "k-lanes/retired-field"
    # The summary is a YAML single-quoted scalar, so the message's quotes arrive doubled.
    if printf '%s\n' "$DOUT" | grep -qE "^summary: .*unknown field ''jobs''"; then
        pass "k-lanes/retired-field/names-unknown-field"
    else fail "k-lanes/retired-field/names-unknown-field" \
        "a payload carrying the retired 'jobs' field must be refused with \"unknown field 'jobs'\" in the summary"; fi
}
# --- END temporary: retired TEST_MAX_JOBS_* keys warning, test jobs -> lanes migration ---

case_lanes_one
case_lanes_four
case_lanes_omitted
case_rejections
case_retired_field

echo ""
echo "Total: PASS=$PASS FAIL=$FAIL"
exit $((FAIL > 0 ? 1 : 0))
