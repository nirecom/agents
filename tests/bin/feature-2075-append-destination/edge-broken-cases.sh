#!/usr/bin/env bash
# Tests: bin/find-tests-for-source.sh
# Tags: scope:issue-specific
# Part of tests/bin/feature-2075-append-destination-boundary-broken.sh (rules/coding/file-split.md).
# Cases B4, B5 (TL2): broken corpus files beside and instead of a valid candidate.

[ "${TEST_FIXTURE_GROUP:-}" = "feature-2075-append-destination" ] || { echo "run through the feature-2075-append-destination entry" >&2; exit 1; }

# ── B4 a broken corpus file alongside a valid candidate ────────────────────
# Every shape below names src/x.sh in its (broken) header, so a helper reading
# headers with grep instead of tdg_classify would rank it as a rival candidate.
case_ran B4
for _bkind in duplicate_header late_header malformed_header; do
    R="$(make_repo)"
    add_test_file "$R" "bin/good.sh" "src/x.sh" "scope:common" 20
    add_broken_test_file "$R" "broken.sh" "$_bkind"
    run_helper --root "$R" --sources "src/x.sh"
    ROW="$(row_n "$OUT" 1)"
    check_eq "B4[$_bkind] exit code" "0" "$RC"
    assert_row "B4[$_bkind]" "$ROW" "append" "exact" "tests/bin/good.sh" "tests/bin/good.sh"
    check_eq "B4[$_bkind] the broken file never joins the candidate list" \
        "tests/bin/good.sh" "$(list_files "$(col "$ROW" 6)")"
    check_eq "B4[$_bkind] and it is not silently parked in excluded either" \
        "-" "$(list_files "$(col "$ROW" 8)")"
done

# ── B5 the broken file is the ONLY file naming the query set ───────────────
case_ran B5
for _bkind in duplicate_header late_header malformed_header; do
    R="$(make_repo)"
    add_broken_test_file "$R" "broken.sh" "$_bkind"
    run_helper --root "$R" --sources "src/x.sh"
    ROW="$(row_n "$OUT" 1)"
    check_eq "B5[$_bkind] exit code" "0" "$RC"
    assert_row "B5[$_bkind]" "$ROW" "new" "no-candidate" "-" "-"
    check_eq "B5[$_bkind] candidates is empty" "-" "$(list_files "$(col "$ROW" 6)")"
    check_eq "B5[$_bkind] excluded is empty, so no tag claim could rest on it" \
        "-" "$(list_files "$(col "$ROW" 8)")"
done

grp_done "edge-broken-cases.sh"
