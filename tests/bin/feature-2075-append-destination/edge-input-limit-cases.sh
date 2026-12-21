#!/usr/bin/env bash
# Tests: bin/find-tests-for-source.sh
# Tags: scope:issue-specific
# Part of tests/bin/feature-2075-append-destination-input-limits.sh (rules/coding/file-split.md).
# Cases E5, E6, I1 (TL2): --hard-max extremes, a missing tests/ dir, idempotency.

[ "${TEST_FIXTURE_GROUP:-}" = "feature-2075-append-destination" ] || { echo "run through the feature-2075-append-destination entry" >&2; exit 1; }

# ── E5 --hard-max at zero, negative and far above every candidate ──────────
R="$(make_repo)"
add_test_file "$R" "bin/a.sh" "src/x.sh" "scope:common" 20
case_ran E5
run_helper --root "$R" --hard-max 0 --sources "src/x.sh"
ROW="$(row_n "$OUT" 1)"
check_eq "E5 --hard-max 0 exit code" "0" "$RC"
assert_row "E5 zero" "$ROW" "append" "split-then-append" "tests/bin/a.sh" "tests/bin/a.sh"
check_eq "E5 --hard-max 0 excludes nothing on size (#2685 S6)" "-" \
    "$(list_files "$(col "$ROW" 8)")"
run_helper --root "$R" --hard-max "-1" --sources "src/x.sh"
check_eq "E5 a negative --hard-max is a usage error" "2" "$RC"
check_eq "E5 a negative --hard-max prints no row" "" "$OUT"
run_helper --root "$R" --hard-max 999999 --sources "src/x.sh"
ROW="$(row_n "$OUT" 1)"
check_eq "E5 an oversized --hard-max exit code" "0" "$RC"
assert_row "E5 oversized" "$ROW" "append" "exact" "tests/bin/a.sh" "tests/bin/a.sh"

# ── E6 exit-3 when the tests/ directory is absent (C5/#2290) ───────────────
R="$(make_repo)"
rm -rf "$R/tests"
run_helper --root "$R" --sources "src/x.sh"
case_ran E6
check_eq "E6 missing tests/ dir exits 3" "3" "$RC"
check_eq "E6 missing tests/ dir prints no row" "" "$OUT"
if printf '%s\n' "$ERR" | grep -q 'tests'; then
    pass "E6 error message mentions tests/"
else
    fail "E6 error message does not mention tests/ — got: $(printf '%q' "$ERR")"
fi

# ── I1 idempotency: identical query, unchanged corpus, identical bytes ─────
R="$(make_repo)"
add_test_file "$R" "bin/a.sh" "src/x.sh,src/y.sh" "scope:common" 20
add_test_file "$R" "bin/b.sh" "src/x.sh" "scope:common" 30
add_test_file "$R" "bin/we,ird.sh" "src/x.sh" "scope:common" 40
run_helper --root "$R" --sources "src/x.sh" --sources "src/q.sh"
I1_FIRST="$OUT"
I1_RC="$RC"
run_helper --root "$R" --sources "src/x.sh" --sources "src/q.sh"
case_ran I1
check_eq "I1 the rerun repeats the exit code" "$I1_RC" "$RC"
check_eq "I1 the rerun is byte-identical" "$I1_FIRST" "$OUT"
if [[ -n "$I1_FIRST" ]]; then
    pass "I1 the compared output was non-empty, so the comparison had content"
else
    fail "I1 both runs produced empty output — the idempotency comparison was vacuous"
fi

grp_done "edge-input-limit-cases.sh"
