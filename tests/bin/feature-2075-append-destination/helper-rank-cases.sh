#!/usr/bin/env bash
# Tests: bin/find-tests-for-source.sh
# Tags: scope:issue-specific
# Part of tests/bin/feature-2075-append-destination-routing-rank.sh (rules/coding/file-split.md).
# Cases H6-H9 (TL2): candidate ranking, test-file mode and row order of a batched call.

[ "${TEST_FIXTURE_GROUP:-}" = "feature-2075-append-destination" ] || { echo "run through the feature-2075-append-destination entry" >&2; exit 1; }

# ── H6 ranking: exact > fewer extras > fewer lines > path ascending ────────
R="$(make_repo)"
add_test_file "$R" "bin/exact.sh" "a.sh" "scope:common" 40
add_test_file "$R" "bin/e1a.sh" "a.sh,b.sh" "scope:common" 30
add_test_file "$R" "bin/e1b.sh" "a.sh,c.sh" "scope:common" 20
add_test_file "$R" "bin/e1c.sh" "a.sh,d.sh" "scope:common" 20
add_test_file "$R" "bin/e2.sh" "a.sh,b.sh,c.sh" "scope:common" 12
run_helper --root "$R" --sources "a.sh"
ROW="$(row_n "$OUT" 1)"
case_ran H6
check_eq "H6 candidate rank order" \
    "tests/bin/exact.sh,tests/bin/e1b.sh,tests/bin/e1c.sh,tests/bin/e1a.sh,tests/bin/e2.sh" \
    "$(list_files "$(col "$ROW" 6)")"
assert_row "H6" "$ROW" "append" "exact" "tests/bin/exact.sh" \
    "tests/bin/exact.sh,tests/bin/e1b.sh,tests/bin/e1c.sh,tests/bin/e1a.sh,tests/bin/e2.sh"

# ── H7 test-file mode excludes the query file itself ───────────────────────
R="$(make_repo)"
add_test_file "$R" "bin/self.sh" "src/x.sh" "scope:common" 20
run_helper --root "$R" --test-file "tests/bin/self.sh"
ROW="$(row_n "$OUT" 1)"
case_ran H7
check_eq "H7 exit code" "0" "$RC"
assert_row "H7" "$ROW" "new" "no-candidate" "-" "-"
check_eq "H7 the query file never lists itself" "-" "$(list_files "$(col "$ROW" 6)")"

# ── H8 test-file mode finds a different exact match (RT-1a's gap shape) ────
R="$(make_repo)"
add_test_file "$R" "bin/self.sh" "src/x.sh" "scope:common" 20
add_test_file "$R" "bin/other.sh" "src/x.sh" "scope:common" 30
run_helper --root "$R" --test-file "tests/bin/self.sh"
ROW="$(row_n "$OUT" 1)"
case_ran H8
assert_row "H8" "$ROW" "append" "exact" "tests/bin/other.sh" "tests/bin/other.sh"

# ── H9 three queries, one corpus scan, rows in argument order ──────────────
R="$(make_repo)"
add_test_file "$R" "bin/a.sh" "p.sh" "scope:common" 20
add_test_file "$R" "bin/b.sh" "q.sh" "scope:common" 20
run_helper --root "$R" --sources "p.sh" --sources "q.sh" --sources "r.sh"
case_ran H9
check_eq "H9 one row per --sources" "3" "$(nrows "$OUT")"
assert_row "H9 row1" "$(row_n "$OUT" 1)" "append" "exact" "tests/bin/a.sh" "tests/bin/a.sh"
assert_row "H9 row2" "$(row_n "$OUT" 2)" "append" "exact" "tests/bin/b.sh" "tests/bin/b.sh"
assert_row "H9 row3" "$(row_n "$OUT" 3)" "new" "no-candidate" "-" "-"

grp_done "helper-rank-cases.sh"
