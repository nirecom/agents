#!/usr/bin/env bash
# Tests: bin/lib/test-dup-group.sh
# Tags: scope:issue-specific
# Part of tests/bin/feature-2075-append-destination-routing-category-scope.sh (rules/coding/file-split.md).
# Cases H13f, H13g (TL2): which candidates the categorized corpus offers (#2396).

[ "${TEST_FIXTURE_GROUP:-}" = "feature-2075-append-destination" ] || { echo "run through the feature-2075-append-destination entry" >&2; exit 1; }

# ── H13g flat tests/<name>.sh shares source set — only categorized is routed ───
R="$(make_repo)"
add_test_file "$R" "feature-foo.sh" "src/foo.sh" "scope:common" 20
add_test_file "$R" "bin/feature-foo.sh" "src/foo.sh" "scope:common" 20
run_helper --root "$R" --sources "src/foo.sh"
ROW="$(row_n "$OUT" 1)"
case_ran H13g
assert_row "H13g" "$ROW" "append" "exact" "tests/bin/feature-foo.sh" "tests/bin/feature-foo.sh"
check_eq "H13g flat tests/<name>.sh is not a candidate" "tests/bin/feature-foo.sh" \
    "$(list_files "$(col "$ROW" 6)")"

# ── H13f non-canonical category shares source set — only canonical is routed ──
R="$(make_repo)"
add_test_file "$R" "bin/bar.sh" "src/x.sh" "scope:common" 20
add_nested_test_file "$R" "fix-1532-node-guard" "foo.sh" "src/x.sh"
run_helper --root "$R" --sources "src/x.sh"
ROW="$(row_n "$OUT" 1)"
case_ran H13f
assert_row "H13f" "$ROW" "append" "exact" "tests/bin/bar.sh" "tests/bin/bar.sh"
check_eq "H13f non-canonical file is excluded from candidates" "tests/bin/bar.sh" \
    "$(list_files "$(col "$ROW" 6)")"

grp_done "helper-category-scope-cases.sh"
