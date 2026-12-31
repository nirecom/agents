#!/usr/bin/env bash
# tests/tests/feature-1832-run-all-parallel/o-positional-args.sh
# Tests: tests/run-all.sh
# Tags: tests, bin, parallel, positional-args, globbing, injection, TL2, scope:issue-specific

# WHY: pins the positional branch every skill/hook uses to run a suite subset,
# including spaced paths and attacker-shaped names (word-split / glob hazards).
# FIXTURE SHAPE: runner copy at <root>/bin/run-all.sh, tests at <root>/tests.
# TL3 gap: the real suite under load and native-Windows argv splitting;
# mitigation: bin/check-verification-gate.sh at WORKFLOW_USER_VERIFIED preflight.

[ "${TEST_FIXTURE_GROUP:-}" = "feature-1832-run-all-parallel" ] || { echo "run through the feature-1832-run-all-parallel entry" >&2; exit 1; }
set -u

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
REAL_RUNNER="$SCRIPT_CHECKOUT_ROOT/tests/run-all.sh"

PASS=0
FAIL=0
SKIPPED_NAMES=""
pass() { echo "PASS: $1"; PASS=$((PASS + 1)); }
fail() { echo "FAIL: $1"; [ -n "${2:-}" ] && echo "    detail: $2"; FAIL=$((FAIL + 1)); }
fx_note() { echo "NOTE: $1"; }
assert_eq() {
    local name="$1" want="$2" got="$3"
    if [ "$want" = "$got" ]; then pass "$name"
    else fail "$name" "want=$(printf '%q' "$want") got=$(printf '%q' "$got")"; fi
}

TMPD="$(mktemp -d 2>/dev/null || echo "${TMPDIR:-/tmp}/ra-pos-$$")"
mkdir -p "$TMPD"
trap 'rm -rf "$TMPD"' EXIT
# #2687: the load sampler always runs, so every run-all child gets an idle stub probe, never the real one.
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/load-sample2-fixture.sh"
ls2_idle_probe "$TMPD/idle-probe"
export TEST_LANES_LOAD_PROBE_CMD="$LS2_IDLE_PROBE"

# --- fixture isolation (rules/test/fixture-isolation.md) --------------------
export WORKFLOW_STATE_DIR="$TMPD/workflow-state"
export WORKFLOW_PLANS_DIR="$TMPD/workflow-plans"
mkdir -p "$WORKFLOW_STATE_DIR" "$WORKFLOW_PLANS_DIR"
unset CLAUDE_CODE_SESSION_ID
export RUN_ALL_REGISTRY_LIB="$SCRIPT_CHECKOUT_ROOT/bin/lib/test-language-registry.sh"
export RUN_ALL_CACHE_DIR="$TMPD/cache"
mkdir -p "$RUN_ALL_CACHE_DIR"

# --- ambient sanitization (M-ambient), self-contained ------------------------

# The RUN_ALL_*/FEATURE_644_PHASE knobs change runner behavior, so an inherited
# value would rewrite verdicts. senv() wraps every child (must be outermost —
# run-with-timeout.sh execs argv directly). GNU `env` needs all `-u` flags before
# any pass-through assignment.
SENV_UNSET=(-u RUN_ALL_DEADLINE -u RUN_ALL_PROGRESS -u RUN_ALL_REAP -u FEATURE_644_PHASE -u TEST_MAX_LANES_PER_HOST)
AMBIENT_VARS="TEST_MAX_LANES_PER_HOST RUN_ALL_DEADLINE RUN_ALL_PROGRESS RUN_ALL_REAP FEATURE_644_PHASE"
unset TEST_MAX_LANES_PER_HOST RUN_ALL_DEADLINE RUN_ALL_PROGRESS RUN_ALL_REAP FEATURE_644_PHASE
# --- BEGIN temporary: retired TEST_MAX_JOBS_* keys warning, test jobs -> lanes migration added 2026-12-16 ---
# deletion-condition: the user confirms no .env, .env.local or shell profile on any of their hosts still sets a TEST_MAX_JOBS_* key
SENV_UNSET+=(-u TEST_MAX_JOBS_PER_HOST -u TEST_MAX_JOBS_PER_RUN -u TEST_MAX_JOBS_MAINTENANCE)
AMBIENT_VARS="$AMBIENT_VARS TEST_MAX_JOBS_PER_HOST TEST_MAX_JOBS_PER_RUN TEST_MAX_JOBS_MAINTENANCE"
unset TEST_MAX_JOBS_PER_HOST TEST_MAX_JOBS_PER_RUN TEST_MAX_JOBS_MAINTENANCE
# --- END temporary: retired TEST_MAX_JOBS_* keys warning, test jobs -> lanes migration ---
senv() {
    env "${SENV_UNSET[@]}" RUN_ALL_CONFIG_VAR_CMD=/nonexistent/get-config-var RUN_ALL_RETIRED_KEYS_CMD=true "$@"
}

ROOT="$TMPD/fx"
RUNNER="$ROOT/bin/run-all.sh"
LOG="$TMPD/exec.log"
mkdir -p "$ROOT/bin" "$ROOT/tests"

if [ ! -f "$REAL_RUNNER" ]; then
    fail "o-pos/prereq/runner-present" "missing $REAL_RUNNER"
    echo ""
    echo "Total: PASS=$PASS FAIL=$FAIL"
    exit 1
fi
cp "$REAL_RUNNER" "$RUNNER"

# mk_test <basename> <id> — a fixture test that records its own id and exits 0.
mk_test() {
    printf '#!/usr/bin/env bash\nprintf %%s\\\\n %s >> "%s"\nexit 0\n' "$2" "$LOG" > "$ROOT/tests/$1" 2>/dev/null
}

# Captured runner output is never printed raw: one contract-shaped line escaping
# into this file's stdout would break the exactly-one rule the run-tests hook
# applies over the whole run.
mask_contract() { sed 's/^\([[:space:]]*\)RUN_CONTRACT:/\1[masked] RUN_CONTRACT:/'; }

OUT=""; RC=0
run_all() {
    : > "$LOG"
    RC=0
    OUT="$(cd "$ROOT" && senv bash "$SCRIPT_CHECKOUT_ROOT/bin/run-with-timeout.sh" 60 bash "$RUNNER" "$@" 2>&1)" || RC=$?
}
executed_of() {
    printf '%s\n' "$OUT" \
        | sed -n 's/^[[:space:]]*RUN_CONTRACT: PASS=[0-9]* FAIL=[0-9]* SKIP=[0-9]* EXECUTED=\([0-9]*\).*/\1/p' \
        | head -1
}
order_of() { tr '\n' ' ' < "$LOG" 2>/dev/null | sed 's/[[:space:]]*$//'; }
diag() { printf '%s\n' "$OUT" | mask_contract | tail -5; }

mk_test t1.sh t1
mk_test t2.sh t2
mk_test t3.sh t3

# ===========================================================================
# 1. Normal cases — one file, one glob, several patterns
# ===========================================================================
case_single_file() {
    run_all "tests/t1.sh"
    assert_eq "o-pos/single/executed-is-1" "1" "$(executed_of)"
    assert_eq "o-pos/single/only-that-file-ran" "t1" "$(order_of)"
    assert_eq "o-pos/single/exit-zero" "0" "$RC"
}

case_glob_pattern() {
    run_all --lanes 1 "tests/t*.sh"
    # Expansion is sorted; one lane makes the fixtures' log order follow it.
    assert_eq "o-pos/glob/executed-is-3" "3" "$(executed_of)"
    assert_eq "o-pos/glob/exact-set-and-order" "t1 t2 t3" "$(order_of)"
}

case_multiple_patterns() {
    run_all --lanes 1 "tests/t3.sh" "tests/t1.sh"
    assert_eq "o-pos/multi/executed-is-2" "2" "$(executed_of)"
    # Argument order wins over lexical order: the runner walks "$@" in order.
    assert_eq "o-pos/multi/runs-in-argument-order" "t3 t1" "$(order_of)"
}

# OBSERVED, NOT DESIRED: overlapping patterns are not de-duplicated — a file named
# by two patterns runs twice. Pinned so the rewrite can't change it by accident.
case_overlapping_patterns() {
    run_all --lanes 1 "tests/t1.sh" "tests/t*.sh"
    assert_eq "o-pos/overlap/duplicate-not-deduped-executed-is-4" "4" "$(executed_of)"
    assert_eq "o-pos/overlap/duplicate-runs-twice" "t1 t1 t2 t3" "$(order_of)"
}

# ===========================================================================
# 2. Error / edge cases — patterns that match nothing
# ===========================================================================

# An unmatched pattern selects nothing (EXECUTED=0), so the run exits 77 (#2501: zero
# selected is a skip) — a typo no longer looks like a green run, nor like a failure.
case_unmatched_pattern() {
    run_all "tests/nomatch-zzz-*.sh"
    assert_eq "o-pos/unmatched/executed-is-0" "0" "$(executed_of)"
    assert_eq "o-pos/unmatched/exit-is-77-zero-selected" "77" "$RC"
    assert_eq "o-pos/unmatched/nothing-ran" "" "$(order_of)"

    # A matched pattern beside an unmatched one still runs: the miss is skipped,
    # not fatal to the rest of the invocation.
    run_all "tests/t2.sh" "tests/nomatch-zzz-*.sh"
    assert_eq "o-pos/unmatched/sibling-still-runs-executed-is-1" "1" "$(executed_of)"
    assert_eq "o-pos/unmatched/sibling-is-the-matched-one" "t2" "$(order_of)"
}

# ===========================================================================
# 3. File/path edge case — a path containing a space
# ===========================================================================

# RED BY DESIGN (tests/run-all.sh:51): unquoted `for f in $pattern` splits
# "tests/with space.sh" into two tokens and the file never runs.
case_path_with_spaces() {
    mk_test "with space.sh" sp
    run_all "tests/with space.sh"
    assert_eq "o-pos/space/executed-is-1" "1" "$(executed_of)"
    assert_eq "o-pos/space/ran-the-spaced-file" "sp" "$(order_of)"
    [ "$(order_of)" = "sp" ] || fx_note "space case diagnostic: $(diag | tr '\n' ' ')"
}

# ===========================================================================
# 4. Shell-metacharacter filenames
# ===========================================================================

# NTFS refuses : ? * | < > " outright, so creatability is probed; rejected
# names are skipped and reported by name.
try_mk() {
    local base="$1" id="$2"
    mk_test "$base" "$id" 2>/dev/null || true
    [ -f "$ROOT/tests/$base" ]
}

meta_case() {
    local label="$1" base="$2" id="$3"
    if ! try_mk "$base" "$id"; then
        SKIPPED_NAMES="$SKIPPED_NAMES $label"
        fx_note "o-pos/meta/$label — filesystem refused the filename, case skipped"
        return
    fi
    run_all "tests/$base"
    assert_eq "o-pos/meta/$label/executed-is-1" "1" "$(executed_of)"
    assert_eq "o-pos/meta/$label/ran-exactly-once" "$id" "$(order_of)"
    rm -f "$ROOT/tests/$base"
}

case_metacharacters() {
    meta_case "semicolon" 'semi;colon.sh' m1
    meta_case "ampersand" 'amp&ersand.sh' m2
    meta_case "pipe" 'pipe|char.sh' m3
    meta_case "star" 'star*x.sh' m4
    meta_case "question" 'quest?x.sh' m5
    meta_case "dollar" 'dollar$var.sh' m6
    meta_case "backtick" 'back`tick.sh' m7
    meta_case "single-quote" "quote'single.sh" m8
    meta_case "double-quote" 'quote"double.sh' m9
    meta_case "newline" "$(printf 'new\nline.sh')" m10
    if [ -n "$SKIPPED_NAMES" ]; then
        fx_note "o-pos/meta/skipped-by-filesystem:$SKIPPED_NAMES"
    else
        fx_note "o-pos/meta/skipped-by-filesystem: (none)"
    fi
}

# ===========================================================================
# 5. Input injection — a filename shaped like a command substitution
# ===========================================================================

# The security claim is the sentinel, not the count: word splitting/globbing must
# not re-run command substitution on an already-expanded value.

# The sentinel is a bare name (filenames can't contain '/'); the sweep below
# looks everywhere under the fixture for it.
sentinel_hits() { find "$TMPD" -name "$1" 2>/dev/null; }

inject_case() {
    local label="$1" base="$2" sentinel="$3" id="$4" hits
    if ! try_mk "$base" "$id"; then
        SKIPPED_NAMES="$SKIPPED_NAMES $label"
        fx_note "o-pos/inject/$label — filesystem refused the filename, case skipped"
        return
    fi
    run_all "tests/$base"
    hits="$(sentinel_hits "$sentinel" | tr '\n' ' ')"
    if [ -n "$hits" ]; then
        fail "o-pos/inject/$label/no-sentinel-side-effect" \
            "the filename was executed as a command; sentinel created at: $hits"
        find "$TMPD" -name "$sentinel" -exec rm -f {} + 2>/dev/null
    else
        pass "o-pos/inject/$label/no-sentinel-side-effect"
    fi
    # RED BY DESIGN where the shaped name contains spaces: the file exists and
    # must run exactly once, which the unquoted `for f in $pattern` prevents.
    assert_eq "o-pos/inject/$label/executed-is-1" "1" "$(executed_of)"
    rm -f "$ROOT/tests/$base"
}

case_injection() {
    inject_case "cmdsubst" '$(touch INJ_SENTINEL_A).sh' INJ_SENTINEL_A inj1
    inject_case "backtick" '`touch INJ_SENTINEL_B`.sh' INJ_SENTINEL_B inj2
}

# ===========================================================================
# 6. The sanitization above is itself asserted, not assumed
# ===========================================================================
case_ambient_sanitized() {
    local probe="$TMPD/ambient-probe.sh" got want v
    {
        printf '#!/usr/bin/env bash\n'
        printf 'for v in %s; do printf "%%s=%%s " "$v" "${!v-<unset>}"; done\n' "$AMBIENT_VARS"
    } > "$probe"
    want=""; for v in $AMBIENT_VARS; do want="$want$v=<unset> "; done
    got="$(TEST_MAX_LANES_PER_HOST=hostile RUN_ALL_DEADLINE=1 RUN_ALL_PROGRESS=hostile \
        RUN_ALL_REAP=hostile FEATURE_644_PHASE=9 senv bash "$probe" 2>/dev/null)"
    assert_eq "o-pos/ambient/senv-strips-every-hostile-value" "$want" "$got"
    # The behavioural half: the glob verdict must not move under a hostile
    # ambient environment. Asserted against the literal expectation, so an
    # invocation that silently ran nothing cannot satisfy it.
    export TEST_MAX_LANES_PER_HOST=hostile RUN_ALL_DEADLINE=1 RUN_ALL_PROGRESS=hostile
    export RUN_ALL_REAP=hostile FEATURE_644_PHASE=9
    run_all --lanes 1 "tests/t*.sh"
    unset TEST_MAX_LANES_PER_HOST RUN_ALL_DEADLINE RUN_ALL_PROGRESS RUN_ALL_REAP FEATURE_644_PHASE
    assert_eq "o-pos/ambient/glob-verdict-unchanged-under-hostile-ambient" \
        "3/t1 t2 t3" "$(executed_of)/$(order_of)"
}

case_ambient_sanitized
case_single_file
case_glob_pattern
case_multiple_patterns
case_overlapping_patterns
case_unmatched_pattern
case_path_with_spaces
case_metacharacters
case_injection

# Last line of defence: no sentinel anywhere under the fixture, and none in the
# two directories an injected `touch` could plausibly have reached.
LEFTOVERS="$( { sentinel_hits INJ_SENTINEL_A; sentinel_hits INJ_SENTINEL_B; \
    ls -d "$SCRIPT_CHECKOUT_ROOT"/INJ_SENTINEL_* 2>/dev/null; } | tr '\n' ' ')"
if [ -z "${LEFTOVERS// /}" ]; then
    pass "o-pos/inject/no-sentinel-anywhere-at-exit"
else
    fail "o-pos/inject/no-sentinel-anywhere-at-exit" "leftovers: $LEFTOVERS"
fi

echo ""
echo "Total: PASS=$PASS FAIL=$FAIL"
exit $((FAIL > 0 ? 1 : 0))
