#!/usr/bin/env bash
# Tests: bin/find-tests-for-source.sh, bin/lib/test-route-destination.sh, bin/lib/test-dup-group.sh
# Tags: scope:issue-specific
# Part of tests/bin/feature-2075-append-destination.sh (rules/coding/file-split.md).
# Cases H1-H18b (TL2): every assertion drives bin/find-tests-for-source.sh as a
# real subprocess against a throwaway fixture corpus handed over with --root, so
# the live tests/ corpus never takes part in a verdict.

# shellcheck source=../../lib/harness.sh
if ! declare -f case_begin >/dev/null 2>&1; then
  AGENTS_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
  source "$AGENTS_ROOT/tests/lib/harness.sh"
fi

case_begin "H1-H12" "bin/find-tests-for-source.sh"

# ── H1 exact match ──────────────────────────────────────────────────────────
R="$(make_repo)"
add_test_file "$R" "bin/a.sh" "src/x.sh,src/y.sh" "scope:common" 20
run_helper --root "$R" --sources "src/x.sh,src/y.sh"
ROW="$(row_n "$OUT" 1)"
case_ran H1
assert_eq "H1 exit code" "0" "$RC"
assert_eq "H1 emits exactly one row" "1" "$(nrows "$OUT")"
assert_eq "H1 query column is the canonical set" "src/x.sh,src/y.sh" "$(col "$ROW" 1)"
assert_row "H1" "$ROW" "append" "exact" "tests/bin/a.sh" "tests/bin/a.sh"
assert_eq "H1 target_lines" "20" "$(col "$ROW" 5)"

# ── H2 superset candidate ───────────────────────────────────────────────────
R="$(make_repo)"
add_test_file "$R" "bin/a.sh" "src/x.sh,src/y.sh,src/z.sh" "scope:common" 20
run_helper --root "$R" --sources "src/x.sh"
ROW="$(row_n "$OUT" 1)"
case_ran H2
assert_row "H2" "$ROW" "append" "superset" "tests/bin/a.sh" "tests/bin/a.sh"
assert_eq "H2 candidate carries extra_count 2" "2" "$(list_entry_field "$(col "$ROW" 6)" 1 3)"

# ── H3 partial overlap is NOT a candidate (no union of `# Tests:` sets) ─────
R="$(make_repo)"
add_test_file "$R" "bin/a.sh" "src/x.sh,src/z.sh" "scope:common" 20
run_helper --root "$R" --sources "src/x.sh,src/y.sh"
ROW="$(row_n "$OUT" 1)"
case_ran H3
assert_row "H3" "$ROW" "new" "no-candidate" "-" "-"
assert_eq "H3 candidates stays empty" "-" "$(list_files "$(col "$ROW" 6)")"
assert_eq "H3 excluded stays empty" "-" "$(list_files "$(col "$ROW" 8)")"

# ── H4 the only candidate is over the HARD limit: split it, then append (#2685 S6) ─
R="$(make_repo)"
add_test_file "$R" "bin/big.sh" "src/x.sh" "scope:common" 60
run_helper --root "$R" --hard-max 50 --sources "src/x.sh"
ROW="$(row_n "$OUT" 1)"
case_ran H4
assert_row "H4" "$ROW" "append" "split-then-append" "tests/bin/big.sh" "tests/bin/big.sh"
assert_eq "H4 size never fills excluded (time HARD only)" "-" "$(list_files "$(col "$ROW" 8)")"
assert_eq "H4 target_lines carries the oversized count" "60" "$(col "$ROW" 5)"

# ── H5 oversized and surviving candidates side by side ─────────────────────
R="$(make_repo)"
add_test_file "$R" "bin/big.sh" "src/x.sh" "scope:common" 60
add_test_file "$R" "bin/small.sh" "src/x.sh" "scope:common" 20
run_helper --root "$R" --hard-max 50 --sources "src/x.sh"
ROW="$(row_n "$OUT" 1)"
case_ran H5
assert_row "H5" "$ROW" "append" "exact" "tests/bin/small.sh" "tests/bin/small.sh,tests/bin/big.sh"
assert_eq "H5 candidates keep both, ranked by lines" "tests/bin/small.sh,tests/bin/big.sh" "$(list_files "$(col "$ROW" 6)")"
assert_eq "H5 the oversized one stays viable, never excluded (#2685 S6)" "-" "$(list_files "$(col "$ROW" 8)")"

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
assert_eq "H6 candidate rank order" \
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
assert_eq "H7 exit code" "0" "$RC"
assert_row "H7" "$ROW" "new" "no-candidate" "-" "-"
assert_eq "H7 the query file never lists itself" "-" "$(list_files "$(col "$ROW" 6)")"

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
assert_eq "H9 one row per --sources" "3" "$(nrows "$OUT")"
assert_row "H9 row1" "$(row_n "$OUT" 1)" "append" "exact" "tests/bin/a.sh" "tests/bin/a.sh"
assert_row "H9 row2" "$(row_n "$OUT" 2)" "append" "exact" "tests/bin/b.sh" "tests/bin/b.sh"
assert_row "H9 row3" "$(row_n "$OUT" 3)" "new" "no-candidate" "-" "-"

# ── H10 TSV escaping round-trip: a comma inside a file name ────────────────
R="$(make_repo)"
add_test_file "$R" "bin/we,ird.sh" "src/x.sh" "scope:common" 20
run_helper --root "$R" --sources "src/x.sh"
ROW="$(row_n "$OUT" 1)"
case_ran H10
assert_row "H10" "$ROW" "append" "exact" "tests/bin/we,ird.sh" "tests/bin/we,ird.sh"
assert_eq "H10 candidates decode through the double escape" "tests/bin/we,ird.sh" \
    "$(list_files "$(col "$ROW" 6)")"
assert_eq "H10 inner element survives the double escape" "20" \
    "$(list_entry_field "$(col "$ROW" 6)" 1 2)"

# ── H11 canonicalization, query side ───────────────────────────────────────
R="$(make_repo)"
add_test_file "$R" "bin/a.sh" "src/x.sh" "scope:common" 20
run_helper --root "$R" --sources "./src/x.sh"
ROW="$(row_n "$OUT" 1)"
case_ran H11
assert_row "H11" "$ROW" "append" "exact" "tests/bin/a.sh" "tests/bin/a.sh"
assert_eq "H11 query column drops the ./ prefix" "src/x.sh" "$(col "$ROW" 1)"

# ── H11b canonicalization, CORPUS side (one-sided normalization fails here) ─
R="$(make_repo)"
add_test_file "$R" "bin/a.sh" "./src/x.sh" "scope:common" 20
run_helper --root "$R" --sources "src/x.sh"
ROW="$(row_n "$OUT" 1)"
case_ran H11b
assert_row "H11b" "$ROW" "append" "exact" "tests/bin/a.sh" "tests/bin/a.sh"

# ── H11c order independence on the corpus side ─────────────────────────────
R="$(make_repo)"
add_test_file "$R" "bin/a.sh" "b.sh,a.sh" "scope:common" 20
run_helper --root "$R" --sources "a.sh,b.sh"
ROW="$(row_n "$OUT" 1)"
case_ran H11c
assert_row "H11c" "$ROW" "append" "exact" "tests/bin/a.sh" "tests/bin/a.sh"

# ── H11d duplicate token inside the corpus header must not inflate extras ──
R="$(make_repo)"
add_test_file "$R" "bin/a.sh" "a.sh,a.sh,b.sh" "scope:common" 20
run_helper --root "$R" --sources "a.sh,b.sh"
ROW="$(row_n "$OUT" 1)"
case_ran H11d
assert_row "H11d" "$ROW" "append" "exact" "tests/bin/a.sh" "tests/bin/a.sh"
assert_eq "H11d extra_count is not inflated by the duplicate" "0" \
    "$(list_entry_field "$(col "$ROW" 6)" 1 3)"

# ── H11e query-side duplicates mixed with ./ ───────────────────────────────
R="$(make_repo)"
add_test_file "$R" "bin/a.sh" "a.sh,b.sh" "scope:common" 20
run_helper --root "$R" --sources "./a.sh,a.sh,b.sh"
ROW="$(row_n "$OUT" 1)"
case_ran H11e
assert_eq "H11e query column is deduplicated and sorted" "a.sh,b.sh" "$(col "$ROW" 1)"
assert_row "H11e" "$ROW" "append" "exact" "tests/bin/a.sh" "tests/bin/a.sh"

# ── H12 the built-in HARD default (500) is live without --hard-max ─────────
R="$(make_repo)"
add_test_file "$R" "bin/big.sh" "src/x.sh" "scope:common" 501
run_helper --root "$R" --sources "src/x.sh"
ROW="$(row_n "$OUT" 1)"
case_ran H12
assert_row "H12" "$ROW" "append" "split-then-append" "tests/bin/big.sh" "tests/bin/big.sh"
assert_eq "H12 the 501-line candidate is not excluded" "-" \
    "$(list_files "$(col "$ROW" 8)")"

case_end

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
assert_eq "H13b exit code stays 0" "0" "$RC"
assert_row "H13b" "$ROW" "new" "no-candidate" "-" "-"

# ── H13d _archive path is still skipped/not-top-level after the fix ──────────
R_ARCH="$(make_repo)"
add_test_file "$R_ARCH" "_archive/foo.sh" "src/x.sh" "scope:common" 20
run_helper --root "$R_ARCH" --test-file "tests/_archive/foo.sh"
ROW="$(row_n "$OUT" 1)"
case_ran H13d
assert_eq "H13d exit code stays 0" "0" "$RC"
assert_row "H13d" "$ROW" "skipped" "not-top-level" "-" "-"

# ── H13e 4-component path is still skipped/not-top-level ─────────────────────
R_DEEP="$(make_repo)"
add_test_file "$R_DEEP" "cat/name/frag.sh" "src/x.sh" "scope:common" 20
run_helper --root "$R_DEEP" --test-file "tests/cat/name/frag.sh"
ROW="$(row_n "$OUT" 1)"
case_ran H13e
assert_eq "H13e exit code stays 0" "0" "$RC"
assert_row "H13e" "$ROW" "skipped" "not-top-level" "-" "-"

case_end

case_begin "H13fg" "bin/lib/test-dup-group.sh"

# ── H13g flat tests/<name>.sh shares source set — only categorized is routed ───
R="$(make_repo)"
add_test_file "$R" "feature-foo.sh" "src/foo.sh" "scope:common" 20
add_test_file "$R" "bin/feature-foo.sh" "src/foo.sh" "scope:common" 20
run_helper --root "$R" --sources "src/foo.sh"
ROW="$(row_n "$OUT" 1)"
case_ran H13g
assert_row "H13g" "$ROW" "append" "exact" "tests/bin/feature-foo.sh" "tests/bin/feature-foo.sh"
assert_eq "H13g flat tests/<name>.sh is not a candidate" "tests/bin/feature-foo.sh" \
    "$(list_files "$(col "$ROW" 6)")"

# ── H13f non-canonical category shares source set — only canonical is routed ──
R="$(make_repo)"
add_test_file "$R" "bin/bar.sh" "src/x.sh" "scope:common" 20
add_nested_test_file "$R" "fix-1532-node-guard" "foo.sh" "src/x.sh"
run_helper --root "$R" --sources "src/x.sh"
ROW="$(row_n "$OUT" 1)"
case_ran H13f
assert_row "H13f" "$ROW" "append" "exact" "tests/bin/bar.sh" "tests/bin/bar.sh"
assert_eq "H13f non-canonical file is excluded from candidates" "tests/bin/bar.sh" \
    "$(list_files "$(col "$ROW" 6)")"

case_end

case_begin "H13c" "bin/lib/test-route-destination.sh"

# ── H13c the positive side of the same predicate ───────────────────────────
R="$(make_repo)"
add_test_file "$R" "bin/foo.sh" "src/x.sh" "scope:common" 20
run_helper --root "$R" --test-file "tests/bin/foo.sh"
ROW="$(row_n "$OUT" 1)"
case_ran H13c
assert_eq "H13c exit code" "0" "$RC"
assert_row "H13c" "$ROW" "new" "no-candidate" "-" "-"

case_end

case_begin "H14-H19" "bin/find-tests-for-source.sh"

# ── H14a-d structural validation runs through tdg_classify, not the parser ──
for _pair in "H14a:no_tests_header" "H14b:duplicate_header" "H14c:late_header" "H14d:malformed_header"; do
    _id="${_pair%%:*}"
    _kind="${_pair#*:}"
    R="$(make_repo)"
    add_broken_test_file "$R" "bin/broken.sh" "$_kind"
    run_helper --root "$R" --test-file "tests/bin/broken.sh"
    ROW="$(row_n "$OUT" 1)"
    case_ran "$_id"
    assert_eq "$_id exit code stays 0" "0" "$RC"
    assert_row "$_id" "$ROW" "new" "query-unparsable:$_kind" "-" "-"
done

# ── H15 usage errors: exit 2 and not a single row on stdout ────────────────
R="$(make_repo)"
case_ran H15
run_helper --root "$R"
assert_eq "H15 no mode exits 2" "2" "$RC"
assert_eq "H15 no mode prints no row" "" "$OUT"
run_helper --root "$R" --sources "src/x.sh" --test-file "tests/bin/a.sh"
assert_eq "H15 both modes exit 2" "2" "$RC"
assert_eq "H15 both modes print no row" "" "$OUT"
run_helper --root "$R" --bogus
assert_eq "H15 unknown flag exits 2" "2" "$RC"
run_helper --root "$R" --sources ""
assert_eq "H15 empty query exits 2" "2" "$RC"
run_helper --root "$R" --sources "/abs/x.sh"
assert_eq "H15 absolute source token exits 2" "2" "$RC"
run_helper --root "$R" --sources "src/x.sh" --hard-max "abc"
assert_eq "H15 non-numeric --hard-max exits 2" "2" "$RC"

# ── H16 environment error is fail-closed, never a CWD fallback ─────────────
case_ran H16
run_helper --root "$NEUTRAL_DIR" --sources "src/x.sh"
assert_eq "H16 non-repo --root exits 3" "3" "$RC"
assert_eq "H16 non-repo --root prints no row" "" "$OUT"

# ── H17 the viable column is a predicate independent of the verdict ────────
R="$(make_repo)"
add_test_file "$R" "bin/a.sh" "src/x.sh" "scope:common" 20
run_helper --root "$R" --hard-max 100 --sources "src/x.sh"
ROW="$(row_n "$OUT" 1)"
V="$(list_files "$(col "$ROW" 7)")"
case_ran H17
assert_eq "H17 loose limit yields a viable candidate" "tests/bin/a.sh" "$V"
if [[ "$V" != "-" ]]; then
    assert_eq "H17 a non-empty viable column implies verdict append" "append" "$(col "$ROW" 2)"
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
assert_eq "H17 no candidate empties the viable column" "-" "$V"
if [[ "$V" == "-" ]]; then
    assert_eq "H17 an empty viable column is the only way to reach verdict new" "new" "$(col "$ROW" 2)"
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
assert_eq "H18a excluded is empty, so the tag's claim has no evidence" "-" \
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
assert_eq "H18b excluded is empty, so the size tag has no evidence" "-" \
    "$(list_files "$(col "$ROW" 8)")"

# ── H19 bin/find-tests-for-source.sh carries the execute bit (C7/#2290) ────
case_ran H19
if [[ -x "$HELPER" ]]; then
    pass "H19 bin/find-tests-for-source.sh has the execute bit set"
else
    fail "H19 bin/find-tests-for-source.sh is missing the execute bit (git update-index --chmod=+x bin/find-tests-for-source.sh)"
fi

case_end

grp_done "helper-cases.sh"
