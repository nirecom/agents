#!/bin/bash
# prs.sh — the --issue / --all-issues / --prior-prs part of bin/compose-doc-append-entry.
# Source only. An issue key is the lower-case `owner/repo#N`; a bare `#N` belongs to the base repo
# (--repo, else the origin of the current directory), or stays `#N` when neither is known.

if [[ "${BASH_SOURCE[0]}" == "$0" ]]; then echo "prs.sh: source only" >&2; exit 1; fi

_PRS_SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"

ISSUE_KEY=""
ISSUE_KEYS=()
ISSUE_BASE_REPO=""
PRIOR_PR_NUMBERS=()
PRIOR_PR_COMMITS=()

_prs_die() { echo "compose-doc-append-entry: $1" >&2; exit 1; }

# _prs_issue_key <option> <ref>: prints the key, or refuses the ref in the name of the option.
_prs_issue_key() {
    local ref="${2,,}" repo
    repo="${ref%#*}"
    if [[ ! "$ref" =~ ^([a-z0-9._-]+/[a-z0-9._-]+)?#[1-9][0-9]*$ || "/$repo/" == */./* || "/$repo/" == */../* ]]; then
        _prs_die "$1 must be #N or OWNER/REPO#N (got: $2)"
    fi
    printf '%s#%s' "${repo:-$ISSUE_BASE_REPO}" "${ref##*#}"
}

_prs_resolve_base_repo() {
    local base="$1"
    if [[ -z "$base" ]]; then
        # shellcheck source=../../github-issues/lib/origin-repo.sh
        . "$_PRS_SCRIPT_CHECKOUT_ROOT/bin/github-issues/lib/origin-repo.sh"
        base="$(resolve_origin_owner_repo 2>/dev/null)" || base=""
    fi
    ISSUE_BASE_REPO="${base,,}"
}

# parse_prior_prs <list> <number of the PR being recorded>
parse_prior_prs() {
    local rows=() row
    [[ "$1" =~ ^[0-9]+:[0-9a-f]{7,40}(,[0-9]+:[0-9a-f]{7,40})*$ ]] \
        || _prs_die "--prior-prs must be <number>:<commit>[,…] with 7-40 hex commits (got: $1)"
    IFS=, read -ra rows <<< "$1"
    for row in "${rows[@]}"; do
        # The caller may pass every PR of the issue; the recorded one is added by compose itself.
        [[ "${row%%:*}" != "$2" ]] || continue
        PRIOR_PR_NUMBERS+=("${row%%:*}")
        PRIOR_PR_COMMITS+=("${row#*:}")
    done
}

# parse_issue_args <issue given: 0|1> <ref> <all-issues given: 0|1> <all-issues list> <closes count> <--repo value>
parse_issue_args() {
    local issue="$2" list="$4" count="$5" refs=() ref key
    [[ "$1" -eq 1 ]] || _prs_die "--all-issues needs --issue"
    _prs_resolve_base_repo "$6"
    ISSUE_KEY="$(_prs_issue_key --issue "$issue")" || exit 1
    if [[ "$3" -eq 0 ]]; then
        (( 10#$count < 2 )) || _prs_die "--issue with --closes-issues-count $count needs --all-issues"
        ISSUE_KEYS=("$ISSUE_KEY")
        return 0
    fi
    [[ "$list" != *$'\n'* ]] || _prs_die "--all-issues must be one line"
    # `read` drops one trailing empty field; the added comma keeps an empty last element visible.
    IFS=, read -ra refs <<< "$list,"
    for ref in "${refs[@]}"; do
        key="$(_prs_issue_key --all-issues "$ref")" || exit 1
        ! _prs_is_listed "$key" || _prs_die "--all-issues names $ref twice"
        ISSUE_KEYS+=("$key")
    done
    _prs_is_listed "$ISSUE_KEY" || _prs_die "--issue $issue is not in --all-issues ($list)"
}

_prs_is_listed() {
    local k
    for k in ${ISSUE_KEYS[@]+"${ISSUE_KEYS[@]}"}; do [[ "$k" != "$1" ]] || return 0; done
    return 1
}

# _prs_bullet_keys <bullet>: the key of every issue the bullet names, one per line.
_prs_bullet_keys() {
    local rest="${1,,}" repo num
    while [[ "$rest" =~ (^|[^a-z0-9_/&])([a-z0-9._-]+/[a-z0-9._-]+)?#([0-9]+)(.*)$ ]]; do
        repo="${BASH_REMATCH[2]}" num="${BASH_REMATCH[3]}" rest="${BASH_REMATCH[4]}"
        [[ "$rest" =~ ^[a-z_] ]] || printf '%s#%s\n' "${repo:-$ISSUE_BASE_REPO}" "$num"
    done
}

# bullets_for_issue <bullets>: those of ISSUE_KEY. A bullet naming no listed issue goes to the first one.
bullets_for_issue() {
    local bullet key listed mine
    while IFS= read -r bullet; do
        listed=0 mine=0
        while IFS= read -r key; do
            _prs_is_listed "$key" || continue
            listed=1
            [[ "$key" != "$ISSUE_KEY" ]] || mine=1
        done <<< "$(_prs_bullet_keys "$bullet")"
        [[ "$listed" -eq 1 || "$ISSUE_KEY" != "${ISSUE_KEYS[0]}" ]] || mine=1
        [[ "$mine" -eq 0 ]] || printf '%s\n' "$bullet"
    done <<< "$1"
}

# pr_list_text <last PR label>: the Changes text of an issue that no bullet names.
pr_list_text() {
    local n
    printf 'Merged in '
    for n in ${PRIOR_PR_NUMBERS[@]+"${PRIOR_PR_NUMBERS[@]}"}; do printf 'PR #%s, ' "$n"; done
    printf '%s' "$1"
}

# prior_commits_prefix: `<commit>, #<n>, ` for each prior PR, to go before the recorded PR's own.
prior_commits_prefix() {
    local i
    for i in ${PRIOR_PR_NUMBERS[@]+"${!PRIOR_PR_NUMBERS[@]}"}; do
        printf '%s, #%s, ' "${PRIOR_PR_COMMITS[$i]}" "${PRIOR_PR_NUMBERS[$i]}"
    done
}

# Both are empty without --issue, which keeps the marker name and the sentinel as they were.
issue_marker_suffix() {
    local key="${ISSUE_KEY//\//%2F}"
    [[ -z "$key" ]] || printf -- '-issue-%s' "${key/\#/-}"
}
issue_sentinel_field() { [[ -z "$ISSUE_KEY" ]] || printf ' issue=%s' "$ISSUE_KEY"; }
