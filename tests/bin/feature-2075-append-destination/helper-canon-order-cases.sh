#!/usr/bin/env bash
# Tests: bin/find-tests-for-source.sh
# Tags: scope:issue-specific
# Part of tests/bin/feature-2075-append-destination-routing-order.sh (rules/coding/file-split.md).
# Cases H11c-H11e, H12 (TL2): order and duplicate handling, the built-in HARD default.

[ "${TEST_FIXTURE_GROUP:-}" = "feature-2075-append-destination" ] || { echo "run through the feature-2075-append-destination entry" >&2; exit 1; }

# ── H11c order independence on the corpus side ─────────────────────────────
R="$(make_repo)"
add_test_file "$R" "bin/a.sh" "b.sh,a.sh" "scope:common" 20
run_helper --root "$R" --sources "a.sh,b.sh"
ROW="$(row_n "$OUT" 1)"
case_ran H11c
assert_row "H11c" "$ROW" "append" "exact" "tests/bin/a.sh" "tests/bin/a.sh"

# ── H11d duplicate token inside the corpus header must not inflate extras ──
R="$(make_repo)"
add_test_file "$R" "bin/a.sh" "a.sh,a.sh,b.sh" "scope:common" 20
run_helper --root "$R" --sources "a.sh,b.sh"
ROW="$(row_n "$OUT" 1)"
case_ran H11d
assert_row "H11d" "$ROW" "append" "exact" "tests/bin/a.sh" "tests/bin/a.sh"
check_eq "H11d extra_count is not inflated by the duplicate" "0" \
    "$(list_entry_field "$(col "$ROW" 6)" 1 3)"

# ── H11e query-side duplicates mixed with ./ ───────────────────────────────
R="$(make_repo)"
add_test_file "$R" "bin/a.sh" "a.sh,b.sh" "scope:common" 20
run_helper --root "$R" --sources "./a.sh,a.sh,b.sh"
ROW="$(row_n "$OUT" 1)"
case_ran H11e
check_eq "H11e query column is deduplicated and sorted" "a.sh,b.sh" "$(col "$ROW" 1)"
assert_row "H11e" "$ROW" "append" "exact" "tests/bin/a.sh" "tests/bin/a.sh"

# ── H12 the built-in HARD default (500) is live without --hard-max ─────────
R="$(make_repo)"
add_test_file "$R" "bin/big.sh" "src/x.sh" "scope:common" 501
run_helper --root "$R" --sources "src/x.sh"
ROW="$(row_n "$OUT" 1)"
case_ran H12
assert_row "H12" "$ROW" "append" "split-then-append" "tests/bin/big.sh" "tests/bin/big.sh"
check_eq "H12 the 501-line candidate is not excluded" "-" \
    "$(list_files "$(col "$ROW" 8)")"

grp_done "helper-canon-order-cases.sh"
