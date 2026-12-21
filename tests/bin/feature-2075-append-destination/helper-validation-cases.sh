#!/usr/bin/env bash
# Tests: bin/find-tests-for-source.sh
# Tags: scope:issue-specific
# Part of tests/bin/feature-2075-append-destination-routing-validation.sh (rules/coding/file-split.md).
# Cases H14, H19 (TL2): structural validation and the execute bit. H15, H16 live in
# helper-usage-cases.sh; H17, H18a, H18b in helper-viable-cases.sh.

[ "${TEST_FIXTURE_GROUP:-}" = "feature-2075-append-destination" ] || { echo "run through the feature-2075-append-destination entry" >&2; exit 1; }

# ── H14a-d structural validation runs through tdg_classify, not the parser ──
for _pair in "H14a:no_tests_header" "H14b:duplicate_header" "H14c:late_header" "H14d:malformed_header"; do
    _id="${_pair%%:*}"
    _kind="${_pair#*:}"
    R="$(make_repo)"
    add_broken_test_file "$R" "bin/broken.sh" "$_kind"
    run_helper --root "$R" --test-file "tests/bin/broken.sh"
    ROW="$(row_n "$OUT" 1)"
    case_ran "$_id"
    check_eq "$_id exit code stays 0" "0" "$RC"
    assert_row "$_id" "$ROW" "new" "query-unparsable:$_kind" "-" "-"
done

# ── H19 bin/find-tests-for-source.sh carries the execute bit (C7/#2290) ────
case_ran H19
if [[ -x "$HELPER" ]]; then
    pass "H19 bin/find-tests-for-source.sh has the execute bit set"
else
    fail "H19 bin/find-tests-for-source.sh is missing the execute bit (git update-index --chmod=+x bin/find-tests-for-source.sh)"
fi

grp_done "helper-validation-cases.sh"
