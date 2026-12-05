#!/usr/bin/env bash
# Tests: bin/find-tests-for-source.sh
# Tags: scope:issue-specific
# Part of tests/bin/feature-2075-append-destination-routing.sh (rules/coding/file-split.md).
# Cases H1-H3 (TL2): every assertion drives bin/find-tests-for-source.sh as a
# real subprocess against a throwaway fixture corpus handed over with --root, so
# the live tests/ corpus never takes part in a verdict. H4-H5: helper-size-cases.sh,
# H6-H9: helper-rank-cases.sh.

# shellcheck source=../../lib/harness.sh
if ! declare -f pass >/dev/null 2>&1; then
  AGENTS_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
  source "$AGENTS_ROOT/tests/lib/harness.sh"
fi

# ── H1 exact match ──────────────────────────────────────────────────────────
R="$(make_repo)"
add_test_file "$R" "bin/a.sh" "src/x.sh,src/y.sh" "scope:common" 20
run_helper --root "$R" --sources "src/x.sh,src/y.sh"
ROW="$(row_n "$OUT" 1)"
case_ran H1
check_eq "H1 exit code" "0" "$RC"
check_eq "H1 emits exactly one row" "1" "$(nrows "$OUT")"
check_eq "H1 query column is the canonical set" "src/x.sh,src/y.sh" "$(col "$ROW" 1)"
assert_row "H1" "$ROW" "append" "exact" "tests/bin/a.sh" "tests/bin/a.sh"
check_eq "H1 target_lines" "20" "$(col "$ROW" 5)"

# ── H2 superset candidate ───────────────────────────────────────────────────
R="$(make_repo)"
add_test_file "$R" "bin/a.sh" "src/x.sh,src/y.sh,src/z.sh" "scope:common" 20
run_helper --root "$R" --sources "src/x.sh"
ROW="$(row_n "$OUT" 1)"
case_ran H2
assert_row "H2" "$ROW" "append" "superset" "tests/bin/a.sh" "tests/bin/a.sh"
check_eq "H2 candidate carries extra_count 2" "2" "$(list_entry_field "$(col "$ROW" 6)" 1 3)"

# ── H3 partial overlap is NOT a candidate (no union of `# Tests:` sets) ─────
R="$(make_repo)"
add_test_file "$R" "bin/a.sh" "src/x.sh,src/z.sh" "scope:common" 20
run_helper --root "$R" --sources "src/x.sh,src/y.sh"
ROW="$(row_n "$OUT" 1)"
case_ran H3
assert_row "H3" "$ROW" "new" "no-candidate" "-" "-"
check_eq "H3 candidates stays empty" "-" "$(list_files "$(col "$ROW" 6)")"
check_eq "H3 excluded stays empty" "-" "$(list_files "$(col "$ROW" 8)")"

grp_done "helper-cases.sh"
