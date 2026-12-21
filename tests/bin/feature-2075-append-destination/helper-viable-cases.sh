#!/usr/bin/env bash
# Tests: bin/find-tests-for-source.sh
# Tags: scope:issue-specific
# Part of tests/bin/feature-2075-append-destination-routing-viable.sh (rules/coding/file-split.md).
# Cases H17, H18a, H18b (TL2): the viable column and the size tags.

[ "${TEST_FIXTURE_GROUP:-}" = "feature-2075-append-destination" ] || { echo "run through the feature-2075-append-destination entry" >&2; exit 1; }

# ── H17 the viable column is a predicate independent of the verdict ────────
R="$(make_repo)"
add_test_file "$R" "bin/a.sh" "src/x.sh" "scope:common" 20
run_helper --root "$R" --hard-max 100 --sources "src/x.sh"
ROW="$(row_n "$OUT" 1)"
V="$(list_files "$(col "$ROW" 7)")"
case_ran H17
check_eq "H17 loose limit yields a viable candidate" "tests/bin/a.sh" "$V"
if [[ "$V" != "-" ]]; then
    check_eq "H17 a non-empty viable column implies verdict append" "append" "$(col "$ROW" 2)"
else
    fail "H17 fixture produced no viable candidate — the implication was never exercised"
fi
# #2685 S6: size no longer empties viable; the tight limit keeps the candidate and splits it.
run_helper --root "$R" --hard-max 10 --sources "src/x.sh"
ROW="$(row_n "$OUT" 1)"
assert_row "H17 tight limit" "$ROW" "append" "split-then-append" "tests/bin/a.sh" "tests/bin/a.sh"
run_helper --root "$R" --sources "src/nothing.sh"
ROW="$(row_n "$OUT" 1)"
V="$(list_files "$(col "$ROW" 7)")"
check_eq "H17 no candidate empties the viable column" "-" "$V"
if [[ "$V" == "-" ]]; then
    check_eq "H17 an empty viable column is the only way to reach verdict new" "new" "$(col "$ROW" 2)"
else
    fail "H17 fixture kept a viable candidate with no candidate at all — the implication was never exercised"
fi

# ── H18a a size-hard-limit tag with nothing to back it up ──────────────────
R="$(make_repo)"
add_test_file "$R" "bin/newfile.sh" "src/x.sh" "scope:common, dup-group-keep:size-hard-limit" 20
add_test_file "$R" "bin/unrelated.sh" "src/z.sh" "scope:common" 20
run_helper --root "$R" --test-file "tests/bin/newfile.sh"
ROW="$(row_n "$OUT" 1)"
case_ran H18a
assert_row "H18a" "$ROW" "new" "no-candidate" "-" "-"
check_eq "H18a excluded is empty, so the tag's claim has no evidence" "-" \
    "$(list_files "$(col "$ROW" 8)")"

# ── H18b the same tag beside an oversized candidate is now a gap (#2685 S6) ─
# The oversized file is a viable split-then-append destination, so RT-1a's viable-gap
# predicate flags the size-justified new file; no excluded entry backs the tag any more.
R="$(make_repo)"
add_test_file "$R" "bin/newfile.sh" "src/x.sh" "scope:common, dup-group-keep:size-hard-limit" 20
add_test_file "$R" "bin/big.sh" "src/x.sh" "scope:common" 60
run_helper --root "$R" --hard-max 50 --test-file "tests/bin/newfile.sh"
ROW="$(row_n "$OUT" 1)"
case_ran H18b
assert_row "H18b" "$ROW" "append" "split-then-append" "tests/bin/big.sh" "tests/bin/big.sh"
check_eq "H18b excluded is empty, so the size tag has no evidence" "-" \
    "$(list_files "$(col "$ROW" 8)")"

grp_done "helper-viable-cases.sh"
