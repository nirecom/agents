#!/bin/bash
# pr-marker-list.sh — every merged PR of one issue, for find-pr-by-marker.sh --all.
# Source only. The caller validates its arguments and defines urlenc().
#
# Output: one `<number>:<commit>` per line, oldest merge first, no duplicates.
# The PRs are those that closed the issue plus those whose body carries the
# `<!-- issue-close-pr-of: <N> -->` marker. A failed lookup prints nothing on stdout
# and returns 1: a partial list would silently drop a PR from the issue's record.
# Inside this file a PR is a `<merged at>\t<number>\t<commit>` row.

if [[ "${BASH_SOURCE[0]}" == "$0" ]]; then echo "pr-marker-list.sh: source only" >&2; exit 1; fi

_pml_fail() {
    echo "Error: $1; no PR list for #${2}" >&2
    return 1
}

# _pml_emit <issue> <rows>
_pml_emit() {
    local n="$1" rows merged_at num sha list="" item
    rows=$(printf '%s\n' "$2" | tr -d '\r' | LC_ALL=C sort -t $'\t' -k1,1 -k2,2n)
    while IFS=$'\t' read -r merged_at num sha; do
        [[ -n "$merged_at" ]] || continue
        if [[ ! "$num" =~ ^[0-9]+$ || ! "$sha" =~ ^[0-9a-f]{7,40}$ ]]; then
            _pml_fail "unreadable PR data (number '$num', commit '$sha')" "$n"
            return 1
        fi
        item="${num}:${sha}"
        [[ $'\n'"$list" == *$'\n'"$item"$'\n'* ]] || list+="$item"$'\n'
    done <<< "$rows"
    if [[ -z "$list" ]]; then
        echo "Error: no merged PR found for #${n} (no closing reference and no marker)" >&2
        return 1
    fi
    printf '%s' "$list"
}

# pr_marker_list_github <issue> [owner/repo]
pr_marker_list_github() {
    local n="$1" repo="${2:-}" state refs="" rows="" c ref_repo row marked
    state=$(gh issue view "$n" ${repo:+--repo "$repo"} --json state --jq '.state' 2>/dev/null) \
        || { _pml_fail "fetching the issue state failed" "$n"; return 1; }
    if [[ "${state%$'\r'}" == "CLOSED" ]]; then
        refs=$(gh issue view "$n" ${repo:+--repo "$repo"} --json closedByPullRequestsReferences \
            --jq '.closedByPullRequestsReferences[] | "\(.number)\t\(if .repository then "\(.repository.owner.login)/\(.repository.name)" else "" end)"' \
            2>/dev/null) || { _pml_fail "fetching closedByPullRequestsReferences failed" "$n"; return 1; }
    fi
    while IFS=$'\t' read -r c ref_repo; do
        [[ "$c" =~ ^[0-9]+$ ]] || continue
        [[ "$ref_repo" =~ ^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$ ]] || ref_repo="$repo"
        # </dev/null: gh must not read the rest of the reference list.
        row=$(gh pr view "$c" ${ref_repo:+--repo "$ref_repo"} --json mergeCommit,mergedAt \
            --jq 'select(.mergedAt != null and .mergeCommit != null) | "\(.mergedAt)\t\(.mergeCommit.oid)"' \
            2>/dev/null </dev/null) || { _pml_fail "gh pr view ${c} failed" "$n"; return 1; }
        [[ -n "$row" ]] && rows+="${row%%$'\t'*}"$'\t'"${c}"$'\t'"${row#*$'\t'}"$'\n'
    done <<< "$(tr -d '\r' <<< "$refs")"

    marked=$(gh pr list ${repo:+--repo "$repo"} \
        --search "issue-close-pr-of ${n} in:body" \
        --state merged --limit 1000 --json number,mergedAt,mergeCommit,body \
        --jq '.[] | select((.body // "") | contains("<!-- issue-close-pr-of: '"$n"' -->")) | select(.mergedAt != null and .mergeCommit != null) | "\(.mergedAt)\t\(.number)\t\(.mergeCommit.oid)"' \
        2>/dev/null) || { _pml_fail "the marker search failed" "$n"; return 1; }
    _pml_emit "$n" "${rows}${marked}"
}

# pr_marker_list_gitlab <issue> <url-encoded project path>
pr_marker_list_gitlab() {
    local n="$1" project="$2" marker closed marked merged
    marker="<!-- issue-close-pr-of: ${n} -->"
    merged='select(.merged_at != null and .merge_commit_sha != null) | "\(.merged_at)\t\(.iid)\t\(.merge_commit_sha)"'
    closed=$(glab api "projects/$project/issues/$n/closed_by?per_page=100" --jq ".[] | $merged" 2>/dev/null) \
        || { _pml_fail "fetching closed_by failed" "$n"; return 1; }
    marked=$(glab api "projects/$project/merge_requests?state=merged&search=$(urlenc "$marker")&in=description&per_page=100" \
        --jq '.[] | select((.description // "") | contains("'"$marker"'")) | '"$merged" 2>/dev/null) \
        || { _pml_fail "the marker search failed" "$n"; return 1; }
    _pml_emit "$n" "${closed}"$'\n'"${marked}"
}
