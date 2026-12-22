#!/usr/bin/env bash
# Tests: bin/lib/test-route-destination.sh
# Tags: scope:issue-specific
# Part of tests/bin/feature-2075-append-destination-routing-category-skip.sh (rules/coding/file-split.md).
# Cases H13d, H13e (TL2): paths outside the categorized corpus stay skipped (#2396).

[ "${TEST_FIXTURE_GROUP:-}" = "feature-2075-append-destination" ] || { echo "run through the feature-2075-append-destination entry" >&2; exit 1; }

case_begin "H13-H13e" "bin/lib/test-route-destination.sh"

# ── H13d _archive path is still skipped/not-top-level after the fix ──────────
R_ARCH="$(make_repo)"
add_test_file "$R_ARCH" "_archive/foo.sh" "src/x.sh" "scope:common" 20
run_helper --root "$R_ARCH" --test-file "tests/_archive/foo.sh"
ROW="$(row_n "$OUT" 1)"
case_ran H13d
check_eq "H13d exit code stays 0" "0" "$RC"
assert_row "H13d" "$ROW" "skipped" "not-top-level" "-" "-"

# ── H13e 4-component path is still skipped/not-top-level ─────────────────────
R_DEEP="$(make_repo)"
add_test_file "$R_DEEP" "cat/name/frag.sh" "src/x.sh" "scope:common" 20
run_helper --root "$R_DEEP" --test-file "tests/cat/name/frag.sh"
ROW="$(row_n "$OUT" 1)"
case_ran H13e
check_eq "H13e exit code stays 0" "0" "$RC"
assert_row "H13e" "$ROW" "skipped" "not-top-level" "-" "-"

case_end

grp_done "helper-category-skip-cases.sh"
