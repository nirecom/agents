#!/usr/bin/env bash
# Tests: bin/github-issues/lib/pr-marker-list.sh, bin/github-issues/find-pr-by-marker.sh
# Tags: TL2, bin, github-issues, pr, marker, github, gitlab, glab, forge, fail-closed, table-driven, scope:issue-specific, pwsh-not-required
# #2581: `find-pr-by-marker.sh --all <N>` lists every merged PR of an issue, oldest merge first, one per line.
# The line format is not fixed by the design, so a line is matched on its PR number and merge SHA only.
# TL3 gap (what this test does NOT catch):
# - the real gh / glab API shape and search behaviour: both CLIs are mocks that apply the caller's --jq.
# Closest-to-action mitigation: checked at WORKFLOW_USER_VERIFIED preflight via bin/check-verification-gate.sh category: skill-orchestration.
set -u

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# shellcheck source=tests/lib/harness.sh
source "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"

T="$(make_tmp)"; readonly T
trap 'rm -rf "$T"' EXIT
harness_isolate "$T/iso"
mkdir -p "$T/state" "$T/plans" "$T/cwd" "$T/ghbin"
export WORKFLOW_STATE_DIR="$T/state" WORKFLOW_PLANS_DIR="$T/plans"
unset CLAUDE_CODE_SESSION_ID
export GH_MOCK="$SCRIPT_CHECKOUT_ROOT/tests/fixtures/gh-mock/gh" GH_LOG="$T/gh.log"
FIND="$SCRIPT_CHECKOUT_ROOT/bin/github-issues/find-pr-by-marker.sh"

# GH_FAIL_ON: a call whose arguments contain this text fails; every other call goes to the shared mock.
cat > "$T/ghbin/gh" <<'EOF'
#!/usr/bin/env bash
printf '%s\n' "$*" >> "$GH_LOG"
if [ -n "${GH_FAIL_ON:-}" ]; then case "$*" in *"$GH_FAIL_ON"*) echo "HTTP 502" >&2; exit 1 ;; esac; fi
exec bash "$GH_MOCK" "$@"
EOF
chmod +x "$T/ghbin/gh"
export PATH="$T/ghbin:$PATH"
cd "$T/cwd" || exit 1

SHA1=aaaaaaa1aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
SHA2=bbbbbbb2bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb
SHA3=ccccccc3cccccccccccccccccccccccccccccccc
T1=2026-03-01T00:00:00Z
T2=2026-03-02T00:00:00Z
T3=2026-03-03T00:00:00Z

# run_all <args…>: OUT, ERR and RC of `find-pr-by-marker.sh --all <args…>`.
run_all() {
    : > "$GH_LOG"
    OUT="$(run_with_timeout 30 bash "$FIND" --all "$@" 2>"$T/err" | tr -d '\r'; exit "${PIPESTATUS[0]}")"
    RC=$?
    ERR="$(cat "$T/err")"
}

# assert_list <name> <number:sha …>: exactly these PRs, in this order, one per line, exit 0.
assert_list() {
    local name="$1"; shift
    local -a lines=()
    [ -n "$OUT" ] && mapfile -t lines <<< "$OUT"
    local why="" i=0 pair
    [ "$RC" -eq 0 ] || why="rc=$RC"
    [ "${#lines[@]}" -eq "$#" ] || why="$why lines=${#lines[@]}, want $#"
    for pair in "$@"; do
        [[ "${lines[$i]:-}" == *"${pair#*:}"* ]] || why="$why line $((i + 1)) lacks the SHA of PR ${pair%%:*}"
        [[ "${lines[$i]:-}" =~ (^|[^0-9a-f])${pair%%:*}([^0-9a-f]|$) ]] || why="$why line $((i + 1)) lacks PR ${pair%%:*}"
        i=$((i + 1))
    done
    if [ -z "$why" ]; then pass "$name"; else fail "$name:$why out=[$OUT] err=[$ERR]"; fi
}

# assert_no_pr <name> <sha…>: no PR line at all.
assert_no_pr() {
    local name="$1"; shift
    local sha
    for sha in "$@"; do
        [[ "$OUT" != *"$sha"* ]] || { fail "$name: lists $sha out=[$OUT]"; return; }
    done
    pass "$name"
}

# assert_asked <name> <text> <log>: an empty list proves nothing unless the lookup really ran.
assert_asked() {
    if grep -qF -- "$2" "$3"; then pass "$1"; else fail "$1: never called, err=[$ERR]"; fi
}

# marker_pr <number> <mergedAt> <sha> <issue>: one search result whose body marks <issue>.
marker_pr() {
    printf '{"number":%s,"mergedAt":"%s","mergeCommit":{"oid":"%s"},"body":"Work.\\n\\n<!-- issue-close-pr-of: %s -->"}' "$1" "$2" "$3" "$4"
}

export GH_MOCK_PR_MERGE_SHA_FOR_311=$SHA1 GH_MOCK_PR_MERGED_AT_FOR_311=$T1
export GH_MOCK_PR_MERGE_SHA_FOR_322=$SHA2 GH_MOCK_PR_MERGED_AT_FOR_322=$T2
export GH_MOCK_PR_MERGE_SHA_FOR_333=$SHA3 GH_MOCK_PR_MERGED_AT_FOR_333=$T3
SHA4=ddddddd4dddddddddddddddddddddddddddddddd
export GH_MOCK_PR_MERGE_SHA_FOR_344=$SHA4 GH_MOCK_PR_MERGED_AT_FOR_344=2026-02-01T00:00:00Z

case_begin "github-closing-prs-in-merge-order" "bin/github-issues/lib/pr-marker-list.sh"
while IFS='|' read -r name refs want; do
    GH_MOCK_SCENARIO=closed_no_sentinel GH_MOCK_CLOSED_BY_PR_NUM_FOR_42="$refs" run_all 42
    # shellcheck disable=SC2086
    assert_list "closing PRs: $name" $want
done <<EOF
one|311|311:$SHA1
oldest first|311 322 333|311:$SHA1 322:$SHA2 333:$SHA3
reversed input|333 322 311|311:$SHA1 322:$SHA2 333:$SHA3
number order differs from merge order|322 344 311|344:$SHA4 311:$SHA1 322:$SHA2
unmerged dropped|322 355 311|311:$SHA1 322:$SHA2
EOF
case_end

case_begin "github-union-with-marker-prs" "bin/github-issues/lib/pr-marker-list.sh"
M311="$(marker_pr 311 "$T1" "$SHA1" 42)"
M322="$(marker_pr 322 "$T2" "$SHA2" 42)"
M333="$(marker_pr 333 "$T3" "$SHA3" 42)"
M322_OTHER="$(marker_pr 322 "$T2" "$SHA2" 420)"
M333_UNMERGED='{"number":333,"mergedAt":null,"mergeCommit":null,"body":"<!-- issue-close-pr-of: 42 -->"}'
while IFS='|' read -r name state refs raw want; do
    GH_MOCK_SCENARIO="$state" GH_MOCK_CLOSED_BY_PR_NUM_FOR_42="$refs" GH_MOCK_MARKER_PR_RAW="$raw" run_all 42
    # shellcheck disable=SC2086
    assert_list "union: $name" $want
done <<EOF
closing PR merged last|closed_no_sentinel|333|[$M322,$M311]|311:$SHA1 322:$SHA2 333:$SHA3
closing PR merged between|closed_no_sentinel|322|[$M333,$M311]|311:$SHA1 322:$SHA2 333:$SHA3
same PR from both sources|closed_no_sentinel|322|[$M322,$M311]|311:$SHA1 322:$SHA2
markers only, closed issue|closed_no_sentinel||[$M333,$M311]|311:$SHA1 333:$SHA3
markers only, open issue|issue_task||[$M322,$M311]|311:$SHA1 322:$SHA2
marker of issue 420 dropped|issue_task||[$M322_OTHER,$M311]|311:$SHA1
unmerged marker PR dropped|issue_task||[$M333_UNMERGED,$M311]|311:$SHA1
EOF
case_end

case_begin "github-no-pr-lists-nothing" "bin/github-issues/find-pr-by-marker.sh"
GH_MOCK_SCENARIO=closed_no_sentinel run_all 42
assert_no_pr "no PR: nothing listed" "$SHA1" "$SHA2" "$SHA3"
assert_asked "no PR: the marker search was asked" issue-close-pr-of "$GH_LOG"
case_end

case_begin "github-lookup-failure-is-not-a-partial-list" "bin/github-issues/find-pr-by-marker.sh"
while IFS='|' read -r name fail_on; do
    GH_FAIL_ON="$fail_on" GH_MOCK_SCENARIO=closed_no_sentinel GH_MOCK_CLOSED_BY_PR_NUM_FOR_42="311 322" \
        GH_MOCK_MARKER_PR_RAW="[$(marker_pr 333 "$T3" "$SHA3" 42)]" run_all 42
    assert_eq "$([ "$RC" -ne 0 ] && echo failed || echo ok)" "failed"
    assert_no_pr "lookup failure: $name lists nothing" "$SHA1" "$SHA2" "$SHA3"
    assert_asked "lookup failure: $name was asked" "$fail_on" "$GH_LOG"
done <<'EOF'
issue state|--json state
closing references|closedByPullRequestsReferences
second PR lookup|pr view 322
marker search|issue-close-pr-of
EOF
case_end

case_begin "github-repo-option-reaches-every-lookup" "bin/github-issues/find-pr-by-marker.sh"
GH_MOCK_SCENARIO=closed_no_sentinel GH_MOCK_CLOSED_BY_PR_NUM_FOR_42="322 311" run_all --repo o/r 42
assert_list "--repo: closing PRs of the named repo" "311:$SHA1" "322:$SHA2"
assert_eq "$(grep -cE '^(issue|pr) ' "$GH_LOG")" "$(grep -cE '^(issue|pr) .*(--repo|-R) o/r' "$GH_LOG")"
case_end

case_begin "github-repo-option-searches-markers-there" "bin/github-issues/lib/pr-marker-list.sh"
while IFS='|' read -r name state refs raw want; do
    GH_MOCK_SCENARIO="$state" GH_MOCK_CLOSED_BY_PR_NUM_FOR_42="$refs" GH_MOCK_MARKER_PR_RAW="$raw" run_all --repo o/r 42
    # shellcheck disable=SC2086
    assert_list "--repo: $name" $want
    searches="$(grep -E '^pr list ' "$GH_LOG")"
    assert_eq "$name: $(grep -c . <<< "$searches") search, $(grep -cE -- '(--repo|-R)[ =]o/r( |$)' <<< "$searches") in o/r" "$name: 1 search, 1 in o/r"
done <<EOF
closing PR and marker PR|closed_no_sentinel|322|[$M311]|311:$SHA1 322:$SHA2
same PR from both sources|closed_no_sentinel|322|[$M322,$M311]|311:$SHA1 322:$SHA2
marker only, open issue|issue_task||[$M311]|311:$SHA1
EOF
GH_FAIL_ON=issue-close-pr-of GH_MOCK_SCENARIO=closed_no_sentinel GH_MOCK_CLOSED_BY_PR_NUM_FOR_42=322 run_all --repo o/r 42
assert_eq "$([ "$RC" -ne 0 ] && echo failed || echo ok)" "failed"
assert_no_pr "--repo: a failed marker search lists nothing" "$SHA2"
assert_asked "--repo: the failing marker search was asked" issue-close-pr-of "$GH_LOG"
case_end

export TEST_FIXTURE_GROUP=feature-2581-pr-marker-list
# shellcheck source=feature-2581-pr-marker-list/gitlab-cases.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/bin/feature-2581-pr-marker-list/gitlab-cases.sh"

echo ""
echo "Results: $PASS passed, $FAIL failed"
[ "$FAIL" -eq 0 ]
