# shellcheck shell=bash
# tests/bin/feature-3093-window/unit.sh
# Tests: bin/lib/run-all-durations-window.sh
# Tags: run-tests, baseline, timeout, budget, ledger, window, unit, scope:issue-specific, pwsh-not-required, TL2
# The entrypoint's case markers name each case's source (window, timeout settle, durations lookup).
# run_all_dur_window over hand-written ledger segments, the unchanged run_all_dur_lookup over the same
# segments, and rtb_timeout_settle_into after the real rtb_timeout_load_ledger (feature-3047 driver).
# Sourced by the entrypoint after the feature-3047 _lib.sh; one function per case.

[ "${TEST_FIXTURE_GROUP:-}" = "feature-3093-window" ] || { echo "run through the feature-3093-window entry" >&2; exit 1; }

W3_RID="RRRRRRRRRRRRRRRR"
W3_TOK="HHHHHHHHHHHHHHHH"
W3_PAR_LIB="$SCRIPT_CHECKOUT_ROOT/bin/lib/run-all-parallelism.sh"
W3_DUR_LIB="$SCRIPT_CHECKOUT_ROOT/bin/lib/run-all-durations.sh"
W3_WIN_LIB="$SCRIPT_CHECKOUT_ROOT/bin/lib/run-all-durations-window.sh"
W3_T=$'\t'

w3_ck() { if [ "$2" = "$3" ]; then pass "$1"; else fail "$1: want=[$2] got=[$3]"; fi; }

# w3_row <key> <secs> <verdict> <term> — one v3 ledger row of the fixture repo.
w3_row() { printf '%s|%s|%s|%s|tests/bin/%s.sh\n' "$W3_RID" "$2" "$3" "$4" "$1"; }

# w3_fixture <dir> — two segments (seg1 older); W3_IDS maps ids 1..7 to keys a b c d e m z.
w3_fixture() {
  local d="$1" s1 s2
  W3_LEDGER="$d" W3_EMPTY="$d-empty" W3_IDS="$d.ids"
  mkdir -p "$d" "$W3_EMPTY"
  s1="$d/dur.3.$W3_TOK.20260101T000001-1.log" s2="$d/dur.3.$W3_TOK.20260101T000002-1.log"
  { printf '#os x/y\n'; w3_row a 500 FAIL completed; } >"$s1"
  {
    printf '#os x/y\n'
    w3_row a 100 FAIL completed; w3_row a 200 FAIL completed; w3_row a 300 FAIL completed
    w3_row b 900 FAIL completed; w3_row b 10 FAIL completed; w3_row b 20 PASS completed; w3_row b 30 FAIL completed
    w3_row c 439 FAIL completed; w3_row c 400 - timeout; w3_row c 300 - unrunnable; w3_row c 99 FAIL completed
    w3_row c 410 '?' '?'
    w3_row d 500 FAIL completed; w3_row d 600 - timeout; w3_row d 610 - timeout; w3_row d 620 - timeout
    printf 'garbage line\n'
    printf '%s|abc|FAIL|completed|tests/bin/e.sh\n' "$W3_RID"
    printf '%s|12345|FAIL|completed|tests/bin/e.sh\n' "$W3_RID"
    printf 'short|70|FAIL|completed|tests/bin/e.sh\n'
    w3_row e 50 FAIL completed
    printf '%s|80|FAIL|completed\n' "$W3_RID"
    w3_row m 439 FAIL completed; w3_row m 99 FAIL completed
  } >"$s2"
  printf '1\ttests/bin/a.sh\n2\ttests/bin/b.sh\n3\ttests/bin/c.sh\n4\ttests/bin/d.sh\n5\ttests/bin/e.sh\n6\ttests/bin/m.sh\n7\ttests/bin/z.sh\n' >"$W3_IDS"
}

# w3_child <lib> <code> [args...] — <code> runs in a child bash holding parallelism + <lib>, with the
# fixture's repo id and host token memoised; sets W3_OUT (stdout+stderr) and W3_RC.
w3_child() {
  local lib="$1" code="$2"; shift 2
  W3_RC=0
  W3_OUT="$(cd "$TMPROOT" && run_with_timeout 60 bash -c '. "$1" || exit 98; . "$2" || { echo "SOURCE_FAILED $2"; exit 98; }
RUN_ALL_DUR_REPO_ID="$3" RUN_ALL_DUR_HOST_TOKEN="$4"; code="$5"; shift 5; eval "$code"' w3 \
    "$W3_PAR_LIB" "$lib" "$W3_RID" "$W3_TOK" "$code" "$@" 2>&1)" || W3_RC=$?
}

# w3_window <dir> <N> — run_all_dur_window over <dir> for W3_IDS.
w3_window() {
  w3_child "$W3_WIN_LIB" 'RUN_ALL_DUR_DIR="$1"; run_all_dur_window "$1" "$2" "$3"' "$1" "$2" "$W3_IDS"
}

# w3_has_line <label> <line> — W3_OUT holds exactly <line> as one line.
w3_has_line() {
  if printf '%s\n' "$W3_OUT" | grep -qxF -- "$2"; then pass "$1"; else fail "$1: no line [$2]; rc=$W3_RC out=[$W3_OUT]"; fi
}

# w3_unmeasured <label> <id> — no line reports a measurement for <id> (absent, or n=0 with no max).
w3_unmeasured() {
  local bad
  bad="$(printf '%s\n' "$W3_OUT" | awk -F'\t' -v id="$2" '$1 == id && !($2 == "0" && ($3 == "" || $3 == "0"))')"
  if [ "$W3_RC" -eq 0 ] && [ -z "$bad" ]; then pass "$1"; else fail "$1: rc=$W3_RC bad=[$bad] out=[$W3_OUT]"; fi
}

# The pre-#3093 lookup: newest segment first, its last line wins, same order as the keys file.
w3_lookup_pinned() {
  w3_child "$W3_DUR_LIB" 'RUN_ALL_DUR_DIR="$1"; run_all_dur_lookup /nonexistent "$2" "$1.out" "$1.term"; echo "REASON=$RUN_ALL_DUR_REASON"; cat "$1.out"; echo TERM; cat "$1.term"' \
    "$W3_LEDGER" "$W3_IDS"
  w3_ck "lookup reads the fixture" "REASON=ok" "$(printf '%s\n' "$W3_OUT" | head -n 1)"
  w3_ck "lookup secs are the newest line of the newest segment, in keys order" \
    "1${W3_T}300|2${W3_T}30|3${W3_T}410|4${W3_T}620|5${W3_T}50|6${W3_T}99|7${W3_T}|" \
    "$(printf '%s\n' "$W3_OUT" | sed -n '2,8p' | tr '\n' '|')"
  w3_ck "lookup terms come from the same line" \
    "1${W3_T}completed|2${W3_T}completed|3${W3_T}?|4${W3_T}timeout|5${W3_T}completed|6${W3_T}completed|7${W3_T}|" \
    "$(printf '%s\n' "$W3_OUT" | sed -n '10,16p' | tr '\n' '|')"
}

w3_window_newest_n() {
  w3_window "$W3_LEDGER" 3
  w3_ck "N=3 exits 0" "0" "$W3_RC"
  w3_has_line "N=3: the newer segment's three rows shadow the older 500" "1${W3_T}3${W3_T}300"
  w3_has_line "N=3: later lines first inside a segment (900 is the 4th newest)" "2${W3_T}3${W3_T}30"
  w3_has_line "max is numeric: 439 beats a newer 99" "6${W3_T}2${W3_T}439"
  w3_window "$W3_LEDGER" 4
  w3_has_line "N=4: the 4th newest reaches into the older segment" "1${W3_T}4${W3_T}500"
  w3_has_line "N=4: the 4th newest inside one segment" "2${W3_T}4${W3_T}900"
}

w3_window_skips() {
  w3_window "$W3_LEDGER" 3
  w3_has_line "timeout / unrunnable / ? rows are not counted; fewer than N completed" "3${W3_T}2${W3_T}439"
  w3_has_line "newer timeout rows neither count nor push a completed row out" "4${W3_T}1${W3_T}500"
  w3_has_line "malformed rows are skipped" "5${W3_T}1${W3_T}50"
}

w3_window_absent() {
  w3_window "$W3_LEDGER" 3
  w3_unmeasured "an id with no row reports no measurement" 7
  w3_window "$W3_EMPTY" 3
  w3_unmeasured "an empty ledger dir: no measurement" 1
  w3_unmeasured "an empty ledger dir: no measurement (m)" 6
  w3_window "$TMPROOT/no-such-ledger" 3
  w3_unmeasured "a missing ledger dir: no measurement, exit 0" 1
}

# Seeds (oldest first) per test index; the driver's writer appends them to one segment in order.
W3_SEEDS='TESTS=(tests/bin/k0.sh tests/bin/k1.sh tests/bin/k2.sh tests/bin/k3.sh tests/bin/k4.sh tests/bin/k5.sh tests/bin/k6.sh tests/bin/k7.sh tests/bin/k8.sh tests/bin/k9.sh tests/bin/k10.sh)
w3s() { local k="$1" s; shift; for s in "$@"; do case "$s" in T*) eb_seed "tests/bin/$k.sh" "${s#T}" TIMEOUT ;; *) eb_seed "tests/bin/$k.sh" "$s" FAIL ;; esac; done; }
w3s k0 439 410 340; w3s k1 400 380 350; w3s k2 439 410 100 90 80; w3s k3 300 T900 T800
w3s k4 439 T500 T500 T500; w3s k5 403 403 100; w3s k6 404 100 100; w3s k7 748; w3s k8 439 100 100 100
w3s k9 560 100 100; w3s k10 553 100 100
eb_load
for i in 0 1 2 3 4 5 6 7 8; do rtb_timeout_settle_into "$i" 150; printf "S%s %s %s\n" "$i" "$RTB_TIMEOUT_SETTLE_OUT" "$RTB_TIMEOUT_SETTLE_LIMIT"; done
for i in 9 10; do rtb_timeout_settle_into "$i" 0; printf "S%s %s %s\n" "$i" "$RTB_TIMEOUT_SETTLE_OUT" "$RTB_TIMEOUT_SETTLE_LIMIT"; done'

# w3_settle_probe — the default window, N=4 and N=1 (RTB_LEDGER_WINDOW_N), each on its own ledger.
w3_settle_probe() {
  eb_drive "$TMPROOT/c-w3-def" "$W3_SEEDS"; W3_SET_DEF="$EB_OUT"
  eb_drive "$TMPROOT/c-w3-n4" "$W3_SEEDS" RTB_LEDGER_WINDOW_N=4; W3_SET_N4="$EB_OUT"
  eb_drive "$TMPROOT/c-w3-n1" "$W3_SEEDS" RTB_LEDGER_WINDOW_N=1; W3_SET_N1="$EB_OUT"
}

# w3_set <out> <i> — the S line of index <i>.
w3_set() { printf '%s\n' "$1" | grep -m 1 -E "^S$2 " || printf '(none)'; }

w3_settle_window_exceeds() {
  w3_ck "439/410/340 (newest 340), branch limit 403: exceeds-budget" "S0 exceeds-budget 403" "$(w3_set "$W3_SET_DEF" 0)"
  w3_ck "439 then three timeouts: the timeouts do not count, 439 stays in the window" "S4 exceeds-budget 403" "$(w3_set "$W3_SET_DEF" 4)"
  w3_ck "404 then two fast runs: one above the limit is enough" "S6 exceeds-budget 403" "$(w3_set "$W3_SET_DEF" 6)"
  w3_ck "the latest-value rule still applies (one completed 748)" "S7 exceeds-budget 403" "$(w3_set "$W3_SET_DEF" 7)"
  w3_ck "base limit 553: 560 then two fast runs is exceeds-budget" "S9 exceeds-budget 553" "$(w3_set "$W3_SET_DEF" 9)"
}

w3_settle_window_rerun() {
  w3_ck "every window measurement within 403: rerun (budget-exhausted)" "S1 budget-exhausted 403" "$(w3_set "$W3_SET_DEF" 1)"
  w3_ck "three fast completions after the slow ones: rerun" "S2 budget-exhausted 403" "$(w3_set "$W3_SET_DEF" 2)"
  w3_ck "interrupted 900/800 rows are not counted: rerun" "S3 budget-exhausted 403" "$(w3_set "$W3_SET_DEF" 3)"
  w3_ck "window max equal to the limit (403) is not exceeds" "S5 budget-exhausted 403" "$(w3_set "$W3_SET_DEF" 5)"
  w3_ck "base: window max equal to 553 is not exceeds" "S10 budget-exhausted 553" "$(w3_set "$W3_SET_DEF" 10)"
  w3_ck "default N=3: 439 is the 4th newest and out of the window" "S8 budget-exhausted 403" "$(w3_set "$W3_SET_DEF" 8)"
}

w3_settle_n_override() {
  w3_ck "RTB_LEDGER_WINDOW_N=4 takes 439 in: exceeds-budget" "S8 exceeds-budget 403" "$(w3_set "$W3_SET_N4" 8)"
  w3_ck "RTB_LEDGER_WINDOW_N=1 sees only the newest 340: rerun" "S0 budget-exhausted 403" "$(w3_set "$W3_SET_N1" 0)"
  w3_ck "RTB_LEDGER_WINDOW_N=1 sees only the newest 100: rerun" "S6 budget-exhausted 403" "$(w3_set "$W3_SET_N1" 6)"
}
