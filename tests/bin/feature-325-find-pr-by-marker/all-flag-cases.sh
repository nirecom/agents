[ "${TEST_FIXTURE_GROUP:-}" = "feature-325-find-pr-by-marker" ] || { echo "run through the feature-325-find-pr-by-marker entry" >&2; exit 1; }
# shellcheck shell=bash
# #2581: `--all` adds a mode; the single-PR output stays byte-identical and argument errors keep their exit codes.

# L1: without --all, exactly the two KEY=value lines, newest merge only, even when a marker PR exists too.
setup_tmp_find
GH_MOCK_CLOSED_BY_PR_NUM_FOR_42="311 322" \
GH_MOCK_PR_MERGE_SHA_FOR_311=aaa1111 GH_MOCK_PR_MERGED_AT_FOR_311=2026-03-01T00:00:00Z \
GH_MOCK_PR_MERGE_SHA_FOR_322=bbb2222 GH_MOCK_PR_MERGED_AT_FOR_322=2026-03-02T00:00:00Z \
GH_MOCK_MARKER_PR_RAW='[{"number":333,"mergedAt":"2026-03-03T00:00:00Z","mergeCommit":{"oid":"ccc3333"},"body":"<!-- issue-close-pr-of: 42 -->"}]' \
GH_MOCK_SCENARIO=closed_no_sentinel \
    run_find 42; RC=$?
if [ "$RC" -eq 0 ] && [ "$FIND_OUT" = $'PR_NUMBER=322\nMERGE_COMMIT=bbb2222' ]; then
    pass "L1: output without --all is the two lines of the newest closing PR"
else
    fail "L1: rc=$RC out=[$FIND_OUT] err=$FIND_ERR"
fi
teardown_tmp_find

# L2: argument errors under --all — 2 for a bad --repo, 1 for a bad or missing issue number.
setup_tmp_find
while IFS='|' read -r name want args; do
    # shellcheck disable=SC2086
    GH_MOCK_SCENARIO=closed_no_sentinel run_with_timeout 15 bash "$FIND_SCRIPT" $args </dev/null >"$TMP/out" 2>"$TMP/err"; RC=$?
    if [ "$RC" -eq "$want" ] && [ ! -s "$TMP/out" ] && [ -s "$TMP/err" ]; then
        pass "L2: $name → exit $want, stderr only"
    else
        fail "L2: $name: rc=$RC want=$want out=[$(cat "$TMP/out")] err=[$(cat "$TMP/err")]"
    fi
done <<'EOF'
no issue number|1|--all
non-numeric issue|1|--all abc
negative issue|1|--all -5
--repo without a value|2|--all --repo
malformed --repo|2|--all --repo bad;repo 42
malformed --repo before --all|2|--repo bad;repo --all 42
EOF
teardown_tmp_find

# L3: --all is accepted on either side of --repo.
for args in "--all --repo o/r 42" "--repo o/r --all 42"; do
    setup_tmp_find
    # shellcheck disable=SC2086
    OUT="$(GH_MOCK_CLOSED_BY_PR_NUM_FOR_42=311 GH_MOCK_PR_MERGE_SHA_FOR_311=aaa1111 GH_MOCK_SCENARIO=closed_no_sentinel \
        run_with_timeout 15 bash "$FIND_SCRIPT" $args 2>"$TMP/err")"; RC=$?
    if [ "$RC" -eq 0 ] && [[ "$OUT" == *311* ]] && [[ "$OUT" == *aaa1111* ]]; then
        pass "L3: '$args' lists the closing PR"
    else
        fail "L3: '$args': rc=$RC out=[$OUT] err=[$(cat "$TMP/err")]"
    fi
    teardown_tmp_find
done
