#!/usr/bin/env bash
# Tests: bin/find-tests-for-source.sh
# Tags: scope:issue-specific
# Part of tests/bin/feature-2075-append-destination-routing-size.sh (rules/coding/file-split.md).
# Cases H4-H5 (TL2): candidates over the HARD size limit. H1-H3: helper-cases.sh.

[ "${TEST_FIXTURE_GROUP:-}" = "feature-2075-append-destination" ] || { echo "run through the feature-2075-append-destination entry" >&2; exit 1; }

# ── H4 the only candidate is over the HARD limit: split it, then append (#2685 S6) ─
R="$(make_repo)"
add_test_file "$R" "bin/big.sh" "src/x.sh" "scope:common" 60
run_helper --root "$R" --hard-max 50 --sources "src/x.sh"
ROW="$(row_n "$OUT" 1)"
case_ran H4
assert_row "H4" "$ROW" "append" "split-then-append" "tests/bin/big.sh" "tests/bin/big.sh"
check_eq "H4 size never fills excluded (time HARD only)" "-" "$(list_files "$(col "$ROW" 8)")"
check_eq "H4 target_lines carries the oversized count" "60" "$(col "$ROW" 5)"

# ── H5 oversized and surviving candidates side by side ─────────────────────
R="$(make_repo)"
add_test_file "$R" "bin/big.sh" "src/x.sh" "scope:common" 60
add_test_file "$R" "bin/small.sh" "src/x.sh" "scope:common" 20
run_helper --root "$R" --hard-max 50 --sources "src/x.sh"
ROW="$(row_n "$OUT" 1)"
case_ran H5
assert_row "H5" "$ROW" "append" "exact" "tests/bin/small.sh" "tests/bin/small.sh,tests/bin/big.sh"
check_eq "H5 candidates keep both, ranked by lines" "tests/bin/small.sh,tests/bin/big.sh" "$(list_files "$(col "$ROW" 6)")"
check_eq "H5 the oversized one stays viable, never excluded (#2685 S6)" "-" "$(list_files "$(col "$ROW" 8)")"

grp_done "helper-size-cases.sh"
