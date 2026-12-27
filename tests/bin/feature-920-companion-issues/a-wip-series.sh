#!/bin/bash
# tests/bin/feature-920-companion-issues/a-wip-series.sh
# Tests: bin/github-issues/find-companion-issues.sh
# Tags: companion-issues, find-companion-issues, wip-filter, TL2, scope:issue-specific
#
# WIP and count cases of find-companion-issues.sh, split from a-series.sh: order, --max-candidates,
# the sibling and WIP columns, the partial-result exit code and the gh call count (#1682).
# TL3 gap (what these tests do NOT catch):
# - the verdicts and gh calls of the real wip-state.sh check-many on a real Project.
# Closest-to-action mitigation: WORKFLOW_USER_VERIFIED preflight via
# bin/check-verification-gate.sh category: skill-orchestration.

set -u

# shellcheck source=_lib.sh
. "$(dirname "${BASH_SOURCE[0]}")/_lib.sh"

# find_run <args...> — sets OUT, ERR (stderr) and RC.
find_run() {
    OUT=$(run_with_timeout 30 bash "$FIND_SCRIPT" --primary 100 "$@" 2>"$TMP/stderr.txt")
    RC=$?
    ERR=$(cat "$TMP/stderr.txt")
}

# column <issue-number> <column> — one field of that issue's row in OUT.
column() {
    printf '%s\n' "$OUT" | awk -F'\t' -v n="$1" -v c="$2" '$1 == n { print $c }'
}

# Primary #100 refers to three plain open issues.
seed_three() {
    export GH_MOCK_VIEW_100='{"number":100,"title":"Foo","body":"See #201 and #202 and #203"}'
    export GH_MOCK_BODY_COMMENTS_100='{"body":"See #201 and #202 and #203","comments":[]}'
    export GH_MOCK_ISSUE_100='{"parent":null}'
    export GH_MOCK_CAND_201='{"number":201,"title":"X","labels":[],"state":"OPEN"}'
    export GH_MOCK_CAND_202='{"number":202,"title":"Y","labels":[],"state":"OPEN"}'
    export GH_MOCK_CAND_203='{"number":203,"title":"Z","labels":[],"state":"OPEN"}'
}

# A10: equal tag count → ascending sort by issue number.
setup_mock
seed_three
find_run
NUMS=$(printf '%s\n' "$OUT" | cut -f1 | tr '\n' ' ')
if [ "$RC" -eq 0 ] && [ "$NUMS" = "201 202 203 " ]; then
    pass "A10: equal tag count → ascending sort by issue number"
else
    fail "A10: expected 201 202 203; got rc=$RC nums='$NUMS' out=$OUT"
fi
teardown_mock

# A11 / A16: --max-candidates must be a positive integer.
for bad in 0 abc; do
    setup_mock
    find_run --max-candidates "$bad"
    if [ "$RC" -eq 2 ]; then
        pass "A11/A16: --max-candidates $bad → exit 2"
    else
        fail "A11/A16: expected exit 2 for --max-candidates $bad; got rc=$RC"
    fi
    teardown_mock
done

# A14: --max-candidates cuts the rows; the cut alone is a complete result.
setup_mock
seed_three
find_run --max-candidates 1
LINE_COUNT=$(printf '%s\n' "$OUT" | grep -cE '^[0-9]+' || true)
if [ "$RC" -eq 0 ] && [ "$LINE_COUNT" -eq 1 ] && ! printf '%s\n' "$OUT" | grep -q '^NOTICE'; then
    pass "A14: --max-candidates 1 caps output to 1 line without a NOTICE"
else
    fail "A14: expected 1 line rc=0; got rc=$RC lines=$LINE_COUNT out=$OUT"
fi
teardown_mock

# AW1: an issue held by another session frees its place for the next one in rank.
setup_mock
seed_three
export MOCK_WIP_STATE_RESULT_201=other
find_run --max-candidates 2
NUMS=$(printf '%s\n' "$OUT" | cut -f1 | tr '\n' ' ')
if [ "$RC" -eq 0 ] && [ "$NUMS" = "202 203 " ]; then
    pass "AW1: a held issue is skipped and the next in rank takes its place"
else
    fail "AW1: expected 202 203; got rc=$RC nums='$NUMS' out=$OUT"
fi
teardown_mock

# AW2: six columns, sibling then WIP, after the four old ones.
setup_mock
seed_three
export GH_MOCK_ISSUE_100='{"parent":{"number":500}}'
export GH_MOCK_SUBISSUES_500='[{"number":201,"state":"open"},{"number":100,"state":"open"}]'
find_run
WANT=$(printf '201\tX\txref\tOPEN\tsibling\tchecked\n202\tY\txref\tOPEN\tnot-sibling\tchecked')
if [ "$RC" -eq 0 ] && [ "$(printf '%s\n' "$OUT" | head -2)" = "$WANT" ]; then
    pass "AW2: rows carry the sibling and WIP columns"
else
    fail "AW2: expected six columns; got rc=$RC out=$OUT"
fi
teardown_mock

# AW3: a holder that cannot be confirmed → the row stays as unverified, and the result is partial.
setup_mock
seed_three
export MOCK_WIP_STATE_RESULT_202=unknown
find_run
if [ "$RC" -eq 3 ] && [ "$(column 201 6)" = "checked" ] && [ "$(column 202 6)" = "unverified" ] \
    && printf '%s\n' "$OUT" | grep -q "^NOTICE	wip-unverified" \
    && printf '%s\n' "$ERR" | grep -qF '[companion] REASON=wip-unverified'; then
    pass "AW3: unknown holder → unverified row, NOTICE and exit 3"
else
    fail "AW3: expected rc=3 with an unverified #202; got rc=$RC out=$OUT err=$ERR"
fi
teardown_mock

# AW4: the last stderr line counts every gh started, the WIP check's own calls (2 in the mock) included.
setup_mock
seed_three
find_run
CALLS=$(grep -c '' "$GH_MOCK_LOG" || true)
LAST=$(printf '%s\n' "$ERR" | tail -1)
if [ "$RC" -eq 0 ] && [ "$LAST" = "[companion] GH_CALLS=$((CALLS + 2))" ]; then
    pass "AW4: reported gh count equals the calls the mock saw plus the WIP calls"
else
    fail "AW4: expected GH_CALLS=$((CALLS + 2)) last on stderr; got rc=$RC last='$LAST'"
fi
teardown_mock

echo ""
echo "Results: $PASS passed, $FAIL failed"
[ "$FAIL" -eq 0 ]
