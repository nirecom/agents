# tests/bin/feature-2478-fallback/parse-helpers.sh — assertions shared by tests/bin/feature-2478-fallback-parse*.sh
# (sourced after helpers.sh, never run on its own).
# Tests: tests/bin/feature-2478-fallback/parse-helpers.sh
# Tags: feature-2478, test-infrastructure, codex-review-loop, cc-fallback, scope:issue-specific
#
# The parse tests were one file until #3267 split them for the test-time HARD limit; these are the
# helpers more than one of the split files uses.

if [ "${BASH_SOURCE[0]}" = "$0" ] || [ -z "${FX_TMP:-}" ]; then
    echo "parse-helpers.sh is sourced by tests/bin/feature-2478-fallback-parse*.sh after helpers.sh; nothing to run on its own"
    exit 0
fi

# status_of <sid> <fmt> <id> — the ledger status of one concern ('' when the row is absent).
status_of() { ledger_rows "$1" "$2" | awk -F'|' -v id="$3" '$1 == id { print $3 }'; }
CAP=(--cap 4)

# halted_clean <label> <sid> <fmt> <stderr-needle> — exit 4 for the stated reason, no counter, no row.
halted_clean() {
    assert_eq "$1: exit 4" "4" "$L_RC"
    assert_not_contains "$1: not refused as a format without prestaged support" "not permitted" "$L_ERR"
    assert_contains "$1: the stated reason" "$4" "$L_ERR"
    assert_eq "$1: the counter rolled back (no ROUND_FILE)" "missing" "$(clf_file_state "$(round_file "$2" "$3")")"
    assert_eq "$1: no row" "0" "$(rows "$2" "$3")"
    assert_eq "$1: no inflight left" "0" "$(inflights "$2" "$3")"
}
