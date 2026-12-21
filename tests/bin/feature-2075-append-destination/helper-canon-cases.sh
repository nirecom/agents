#!/usr/bin/env bash
# Tests: bin/find-tests-for-source.sh
# Tags: scope:issue-specific
# Part of tests/bin/feature-2075-append-destination-routing-canonical.sh (rules/coding/file-split.md).
# Cases H10, H11, H11b (TL2): TSV escaping and path canonicalization. H11c-H11e and H12
# live in helper-canon-order-cases.sh.

[ "${TEST_FIXTURE_GROUP:-}" = "feature-2075-append-destination" ] || { echo "run through the feature-2075-append-destination entry" >&2; exit 1; }

# ── H10 TSV escaping round-trip: a comma inside a file name ────────────────
R="$(make_repo)"
add_test_file "$R" "bin/we,ird.sh" "src/x.sh" "scope:common" 20
run_helper --root "$R" --sources "src/x.sh"
ROW="$(row_n "$OUT" 1)"
case_ran H10
assert_row "H10" "$ROW" "append" "exact" "tests/bin/we,ird.sh" "tests/bin/we,ird.sh"
check_eq "H10 candidates decode through the double escape" "tests/bin/we,ird.sh" \
    "$(list_files "$(col "$ROW" 6)")"
check_eq "H10 inner element survives the double escape" "20" \
    "$(list_entry_field "$(col "$ROW" 6)" 1 2)"

# ── H11 canonicalization, query side ───────────────────────────────────────
R="$(make_repo)"
add_test_file "$R" "bin/a.sh" "src/x.sh" "scope:common" 20
run_helper --root "$R" --sources "./src/x.sh"
ROW="$(row_n "$OUT" 1)"
case_ran H11
assert_row "H11" "$ROW" "append" "exact" "tests/bin/a.sh" "tests/bin/a.sh"
check_eq "H11 query column drops the ./ prefix" "src/x.sh" "$(col "$ROW" 1)"

# ── H11b canonicalization, CORPUS side (one-sided normalization fails here) ─
R="$(make_repo)"
add_test_file "$R" "bin/a.sh" "./src/x.sh" "scope:common" 20
run_helper --root "$R" --sources "src/x.sh"
ROW="$(row_n "$OUT" 1)"
case_ran H11b
assert_row "H11b" "$ROW" "append" "exact" "tests/bin/a.sh" "tests/bin/a.sh"

grp_done "helper-canon-cases.sh"
