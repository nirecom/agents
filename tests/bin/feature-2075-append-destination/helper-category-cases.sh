#!/usr/bin/env bash
# Tests: bin/lib/test-route-destination.sh, bin/lib/test-dup-group.sh
# Tags: scope:issue-specific
# Part of tests/bin/feature-2075-append-destination-routing-category.sh (rules/coding/file-split.md).
# Cases H13, H13b, H13c (TL2): which paths belong to the categorized corpus (#2396).
# H13d, H13e live in helper-category-skip-cases.sh, H13f, H13g in helper-category-scope-cases.sh.

[ "${TEST_FIXTURE_GROUP:-}" = "feature-2075-append-destination" ] || { echo "run through the feature-2075-append-destination entry" >&2; exit 1; }

case_begin "H13-H13e" "bin/lib/test-route-destination.sh"

# ── H13 canonical-category test file IS in corpus after the fix (#2396) ─────
R="$(make_repo)"
add_test_file "$R" "bin/bar.sh" "src/x.sh"
run_helper --root "$R" --sources "src/x.sh"
ROW="$(row_n "$OUT" 1)"
case_ran H13
assert_row "H13" "$ROW" "append" "exact" "tests/bin/bar.sh" "tests/bin/bar.sh"

# ── H13b a canonical-category test file as --test-file is valid (#2396) ──────
run_helper --root "$R" --test-file "tests/bin/bar.sh"
ROW="$(row_n "$OUT" 1)"
case_ran H13b
check_eq "H13b exit code stays 0" "0" "$RC"
assert_row "H13b" "$ROW" "new" "no-candidate" "-" "-"

case_end

case_begin "H13c" "bin/lib/test-route-destination.sh"

# ── H13c the positive side of the same predicate ───────────────────────────
R="$(make_repo)"
add_test_file "$R" "bin/foo.sh" "src/x.sh" "scope:common" 20
run_helper --root "$R" --test-file "tests/bin/foo.sh"
ROW="$(row_n "$OUT" 1)"
case_ran H13c
check_eq "H13c exit code" "0" "$RC"
assert_row "H13c" "$ROW" "new" "no-candidate" "-" "-"

case_end

grp_done "helper-category-cases.sh"
