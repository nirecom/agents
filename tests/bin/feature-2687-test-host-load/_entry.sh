#!/usr/bin/env bash
# tests/bin/feature-2687-test-host-load/_entry.sh — the preamble every
# tests/bin/feature-2687-test-host-load*.sh entry shares. The suite is split into several
# entries so each stays under the test-time HARD budget and run-all runs them in parallel;
# each entry pins the fixture roots at top level, then sources this file, its case files and
# calls entry_finish. This file owns the EXIT trap (live sleeps + TMPDIR_BASE).
# Needs: AGENTS_ROOT, GROUP_DIR, TMPDIR_BASE (readonly) set by the entry.

: "${AGENTS_ROOT:?}" "${GROUP_DIR:?}" "${TMPDIR_BASE:?}"

PAR_LIB="$AGENTS_ROOT/bin/lib/run-all-parallelism.sh"
LANES_LIB="$AGENTS_ROOT/bin/lib/test-host-lanes.sh"
LOAD_LIB="$AGENTS_ROOT/bin/lib/test-host-load.sh"
PROBE_LIB="$AGENTS_ROOT/bin/lib/test-host-load-probe.sh"
SAMPLE_LIB="$AGENTS_ROOT/bin/lib/test-host-load-sample.sh"
ALLOC_LIB="$AGENTS_ROOT/bin/lib/test-host-alloc.sh"
RUN_TIMEOUT="$AGENTS_ROOT/bin/run-with-timeout.sh"

assert_eq() {
    local name="$1" want="$2" got="$3"
    if [[ "$want" == "$got" ]]; then
        pass "$name"
    else
        fail "$name" "want=$(printf '%q' "$want") got=$(printf '%q' "$got") rc=${RC:-} err=$(printf '%q' "${ERR:-}")"
    fi
}

LIVE_SLEEP=""
LIVE_SLEEP2=""
LIVE_SLEEP3=""
trap '[ -n "$LIVE_SLEEP" ] && kill "$LIVE_SLEEP" 2>/dev/null; [ -n "$LIVE_SLEEP2" ] && kill "$LIVE_SLEEP2" 2>/dev/null; [ -n "$LIVE_SLEEP3" ] && kill "$LIVE_SLEEP3" 2>/dev/null; rm -rf "$TMPDIR_BASE"' EXIT

unset TEST_LANES_HELD TEST_LANES TEST_LANES_TTL TEST_LANES_HEARTBEAT TEST_LANES_WAIT_INTERVAL \
    TEST_LANES_WAIT_CAP TEST_MAX_LANES_PER_HOST \
    TEST_LANES_LOAD_PROBE_CMD RUN_ALL_LANES_LIB GIT_DIR GIT_WORK_TREE
# --- BEGIN temporary: retired TEST_MAX_JOBS_* keys warning, test jobs -> lanes migration added 2026-12-16 ---
# deletion-condition: the user confirms no .env, .env.local or shell profile on any of their hosts still sets a TEST_MAX_JOBS_* key
unset TEST_MAX_JOBS_PER_HOST TEST_MAX_JOBS_PER_RUN TEST_MAX_JOBS_MAINTENANCE
# --- END temporary: retired TEST_MAX_JOBS_* keys warning, test jobs -> lanes migration ---
# A nonexistent resolver skips the .env layer, so the developer's real .env never decides a limit.
export RUN_ALL_CONFIG_VAR_CMD="$TMPDIR_BASE/no-such-config-var-cmd"
# The retired-key detector prints nothing, so the developer's real .env never adds a warning.
export RUN_ALL_RETIRED_KEYS_CMD=true
NEUTRAL_DIR="$TMPDIR_BASE/neutral"
mkdir -p "$NEUTRAL_DIR"

# Live pids that own the fixture lanes and presence records; one that has exited.
sleep 600 &
LIVE_SLEEP=$!
sleep 600 &
LIVE_SLEEP2=$!
# LIVE_SLEEP3 owns only an other-env lane (LS13): it must never become a root.
sleep 600 &
LIVE_SLEEP3=$!
bash -c 'exit 0' &
DEAD_PID=$!
wait "$DEAD_PID" 2>/dev/null

# ── Completion ledger (GRP pattern, as in feature-2455-test-load-control/_entry.sh) ─
GRP_DONE=""
grp_done() { GRP_DONE="${GRP_DONE}$1"$'\n'; }
CASE_RAN=""
case_ran() { CASE_RAN="${CASE_RAN} $1"; }

p0_exists() {
    if [[ -f "$2" ]]; then pass "P0 $1 exists"; else fail "P0 $1 missing (not implemented yet)"; fi
}

# grp_only_in_first <list-a> <list-b> — the lines of a missing from b, space-joined.
grp_only_in_first() {
    comm -23 <(printf '%s\n' "$1" | grep -v '^$' | sort) <(printf '%s\n' "$2" | grep -v '^$' | sort) \
        | tr '\n' ' ' | sed 's/ *$//'
}
# grp_sourced <entry-file>... — the group files those entries source, one per line.
grp_sourced() {
    sed -n 's|^\. "\$GROUP_DIR/\(.*\.sh\)"$|\1|p' "$@" | sort -u
}

# entry_finish <entry-file> <target> <case ids> — GRP2 (every file this entry sourced reached
# its completion marker) and CASE1 (every id planned for this entry ran), then the results.
entry_finish() {
    local entry="${1:?}" target="${2:?}" ids="${3:?}" sourced unfinished unexpected missing="" c
    case_begin "suite-integrity" "$target"
    sourced="$(grp_sourced "$entry")"
    unfinished="$(grp_only_in_first "$sourced" "$GRP_DONE")"
    unexpected="$(grp_only_in_first "$GRP_DONE" "$sourced")"
    if [[ -n "$sourced" && -z "$unfinished" && -z "$unexpected" ]]; then
        pass "GRP2 every sourced case file ran through to its completion marker"
    else
        fail "GRP2 case file completion mismatch" "sourced-but-unfinished: [${unfinished:-none}] marked-but-not-sourced: [${unexpected:-none}]"
    fi
    for c in $ids; do
        case " $CASE_RAN " in
            *" $c "*) ;;
            *) missing="${missing:+$missing }$c" ;;
        esac
    done
    if [[ -z "$missing" ]]; then
        pass "CASE1 every planned case id ran"
    else
        fail "CASE1 planned case ids that never ran" "[$missing]"
    fi
    case_end

    echo ""
    echo "─────────────────────────────────────────"
    echo "Results: $PASS passed, $FAIL failed, $SKIP skipped"
    [[ "$FAIL" -eq 0 ]] && exit 0 || exit 1
}

grp_done _entry.sh
