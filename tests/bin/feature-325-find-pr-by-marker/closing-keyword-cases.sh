[ "${TEST_FIXTURE_GROUP:-}" = "feature-325-find-pr-by-marker" ] || { echo "run through the feature-325-find-pr-by-marker entry" >&2; exit 1; }
# shellcheck shell=bash
# #2581: the single-PR fallback takes a marker PR only when its body also closes the issue: a release part's PR
# carries the marker without a closing keyword, and its merge does not finish the issue.

KW_MARK='<!-- issue-close-pr-of: 42 -->'
# kw_gl_raw_mock: glab answers the marker search with the raw API JSON in GL_RAW, through the caller's --jq.
kw_gl_raw_mock() {
    cat > "$TMP/glmockbin/glab" <<'EOF'
#!/bin/bash
printf '%s\n' "$*" >> "$GL_LOG"
raw='[]'
case "$*" in *merge_requests*) raw="$GL_RAW" ;; esac
while [ $# -gt 0 ]; do
    if [ "$1" = "--jq" ]; then printf '%s' "$raw" | jq -r "$2" | tr -d '\r'; exit 0; fi
    shift
done
printf '%s\n' "$raw"
EOF
    chmod +x "$TMP/glmockbin/glab"
}

# kw_check <case> <want PR or -> <asked text> <log>: the chosen PR, and proof that the search ran.
kw_check() {
    local got="${FIND_PR_NUMBER:--}" want_rc=0
    [ "$2" = "-" ] && want_rc=1
    if [ "$RC" -eq "$want_rc" ] && [ "$got" = "$2" ] && grep -qF "$3" "$4"; then
        pass "K: $1 → $2"
    else
        fail "K: $1: rc=$RC pr=$got want=$2 err=$FIND_ERR calls=[$(cat "$4" 2>/dev/null)]"
    fi
}

# name | body of the newer PR 12 | body of the older PR 11 ("-" = no such PR) | PR wanted
KW_TABLE='Closes|Closes #42|-|12
lower-case fix|This fixes #42.|-|12
Resolved|Resolved #42|-|12
close of several issues|Closes #7, closes #42|-|12
part PR alone|Refs #42|-|-
no issue reference at all|Work.|-|-
closes another issue only|Closes #420|-|-
closes an unrelated issue, refers to this one|Closes #7, refs #42|-|-
newer part PR is passed over|Refs #42|Closes #42|11
newest closing PR still wins|Closes #42|Closes #42|12'

while IFS='|' read -r name newer older want; do
    setup_tmp_find
    export GH_MOCK_CALL_LOG="$TMP/calls.log"
    : > "$GH_MOCK_CALL_LOG"
    raw="$(jq -cn --arg n "$newer" --arg o "$older" --arg m "$KW_MARK" \
        '[{number:12,mergedAt:"2026-02-01T00:00:00Z",mergeCommit:{oid:"new12bbb"},body:($n+"\n\n"+$m)}] + (if $o=="-" then [] else [{number:11,mergedAt:"2026-01-01T00:00:00Z",mergeCommit:{oid:"old11aaa"},body:($o+"\n\n"+$m)}] end)')"
    GH_MOCK_MARKER_PR_RAW="$raw" GH_MOCK_SCENARIO=issue_task run_find 42; RC=$?
    kw_check "github $name" "$want" issue-close-pr-of "$GH_MOCK_CALL_LOG"
    unset GH_MOCK_CALL_LOG
    teardown_tmp_find

    setup_tmp_gl
    kw_gl_raw_mock
    GL_RAW="$(jq -cn --arg n "$newer" --arg o "$older" --arg m "$KW_MARK" \
        '[{iid:12,state:"merged",merged_at:"2026-02-01T00:00:00Z",merge_commit_sha:"new12bbb",description:($n+"\n\n"+$m)}] + (if $o=="-" then [] else [{iid:11,state:"merged",merged_at:"2026-01-01T00:00:00Z",merge_commit_sha:"old11aaa",description:($o+"\n\n"+$m)}] end)')"
    export GL_RAW
    run_find_gl 42; RC=$?
    kw_check "gitlab $name" "$want" merge_requests "$GL_LOG"
    unset GL_RAW
    teardown_tmp_gl
done <<< "$KW_TABLE"
