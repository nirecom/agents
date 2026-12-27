#!/bin/bash
# bin/github-issues/wip-state/cmd-check-many.sh — Verb: check-many --need <n> [--gh-max <n>] [--gh-timeout <s>] <N>...
# Sourced by ../wip-state.sh; not executable standalone.
# stdout: <N>\t<same|other|none|unknown> in the order given, until <need> numbers are not `other`.
#   Numbers that were not checked are not printed.
# stderr, last: GH_CALLS=<n>, and STOP_REASON=<gh-call-timeout|gh-failed|call-cap> after an early stop.
# Exit: 0 at least one number judged, 1 none (preparation failed), 2 usage. Judges as `check` does.
# Never reads or writes the project cache.

_MANY_BATCH=20
_MANY_GH_TIMEOUT=10

_many_usage() {
    echo "Error: $1" >&2
    echo "Usage: wip-state.sh check-many --need <n> [--gh-max <n>] [--gh-timeout <seconds>] <N>..." >&2
    exit 2
}

# _many_parse <args...> — sets MANY_NEED, MANY_GH_MAX, MANY_GH_TIMEOUT and MANY_NUMBERS.
_many_parse() {
    local value n
    MANY_NEED="" MANY_GH_MAX=0 MANY_GH_TIMEOUT="$_MANY_GH_TIMEOUT" MANY_NUMBERS=()
    while [ $# -gt 0 ]; do
        case "$1" in
            --need|--gh-max|--gh-timeout)
                value="${2:-}"
                [[ "$value" =~ ^[1-9][0-9]*$ ]] || _many_usage "$1 requires a positive integer"
                case "$1" in
                    --need) MANY_NEED="$value" ;;
                    --gh-max) MANY_GH_MAX="$value" ;;
                    --gh-timeout) MANY_GH_TIMEOUT="$value" ;;
                esac
                shift 2
                ;;
            *) MANY_NUMBERS+=("$1"); shift ;;
        esac
    done
    [ -n "$MANY_NEED" ] || _many_usage "--need is required"
    [ "${#MANY_NUMBERS[@]}" -gt 0 ] || _many_usage "at least one issue number is required"
    for n in "${MANY_NUMBERS[@]}"; do validate_n "$n"; done
}

# _many_own_sid — MANY_SID. A bad --session-id is a usage error; an unresolvable own id is a failed preparation.
_many_own_sid() {
    [ "${SID_SET:-0}" -eq 0 ] || validate_injected_sid "$INJECTED_SID"
    MANY_SID="$(effective_session_id)"
}

# _many_row <N> <verdict> — prints one row; rc 1 once --need is reached.
_many_row() {
    printf '%s\t%s\n' "$1" "$2"
    MANY_ROWS=$((MANY_ROWS + 1))
    [ "$2" = other ] || MANY_FOUND=$((MANY_FOUND + 1))
    [ "$MANY_FOUND" -lt "$MANY_NEED" ]
}

# _many_all <verdict> — the same verdict for every number.
_many_all() {
    local n
    for n in "${MANY_NUMBERS[@]}"; do _many_row "$n" "$1" || break; done
}

# _many_finish [reason] — closes stderr and exits.
_many_finish() {
    gh_limited_calls
    printf 'GH_CALLS=%s\n' "$GHL_CALLS" >&2
    [ -z "${1:-}" ] || printf 'STOP_REASON=%s\n' "$1" >&2
    [ "$MANY_ROWS" -gt 0 ]
    exit
}

# _many_board <owner/repo> — PROJECT_ID; rc 1 when there is not exactly one open linked board.
_many_board() {
    if [ -n "${_ISSUE_CREATE_INTERNAL_OWNER:-}" ] && [ -n "${_ISSUE_CREATE_INTERNAL_PROJECT_NUM:-}" ] \
       && [ -n "${_ISSUE_CREATE_INTERNAL_PROJECT_ID:-}" ]; then
        PROJECT_ID="$_ISSUE_CREATE_INTERNAL_PROJECT_ID"
        MANY_STATUS_FIELD="${MANY_STATUS_FIELD:-${_ISSUE_CREATE_INTERNAL_STATUS_FIELD_ID:-}}"
        MANY_SID_FIELD="${MANY_SID_FIELD:-${_ISSUE_CREATE_INTERNAL_SESSION_ID_FIELD_ID:-}}"
        return 0
    fi
    _resolve_project_query_linked "${1%/*}" "${1#*/}" || return 1
    PROJECT_ID="$_RP_LINKED_PID"
}

# The sizes (50, 50) are those of `check`: the first card on the board counts.
_MANY_CARD='fragment card on Issue { projectItems(first: 50) { nodes { project { id } fieldValues(first: 50) { nodes {
  ... on ProjectV2ItemFieldSingleSelectValue { name field { ... on ProjectV2SingleSelectField { id } } }
  ... on ProjectV2ItemFieldTextValue { text field { ... on ProjectV2FieldCommon { id } } }
} } } } }'

# Reads the raw answer, partial errors included. First line: `ok`, the ids of the two fields. Then one
# line per number: N, ok|unknown, status, holder. Prints nothing when the batch as a whole has no answer.
# shellcheck disable=SC2016 # a jq program
_MANY_JQ='
def us: join("\u001f");
def line: (. // "") | gsub("\r"; "") | split("\n")[0] // "";
# GitHub reports a field the board does not have as an error next to its null.
def no_field: .type == "NOT_FOUND" and (.path == ["node", "status"] or .path == ["node", "sid"]);
[.errors[]? | select(no_field | not)] as $errors
| if (.data.repository | type) != "object"
     or any($errors[]; .path[0] != "repository" or (.path[1] | type) != "string") then empty
  else
    ([$errors[].path[1]] | unique) as $bad
    | (if $status != "" then $status else (.data.node.status // {} | select(.name == "Status") | .id) // "" end) as $st
    | (if $sid != "" then $sid else (.data.node.sid // {} | select(.name == $sidname) | .id) // "" end) as $si
    | (["ok", $st, $si] | us),
      (.data.repository as $repo | $numbers | split(" ")[] as $n | ("i" + $n) as $key
       | if $repo[$key] == null or ($bad | index($key)) != null then [$n, "unknown", "", ""]
         else
           ([$repo[$key].projectItems.nodes[]? | select(.project.id == $pid)][0].fieldValues.nodes // []) as $values
           | [$n, "ok", ([$values[] | select(.field.id == $st) | .name][0] | line),
              (if $si == "" then "" else [$values[] | select(.field.id == $si) | .text][0] | line end)]
         end
       | us)
  end'

# _many_read <owner/repo> <N>... — MANY_ANSWER: the lines of _MANY_JQ; rc 1 when the batch was not answered.
_many_read() {
    local owner="${1%/*}" repo="${1#*/}" n query head="" fields="" raw
    shift
    if [ -z "$MANY_STATUS_FIELD" ] || [ -z "$MANY_SID_FIELD" ]; then
        # shellcheck disable=SC2016 # GraphQL variables
        head=', $project: ID!'
        # shellcheck disable=SC2016
        fields='node(id: $project) { ... on ProjectV2 {
          status: field(name: "Status") { ... on ProjectV2SingleSelectField { id name } }
          sid: field(name: "'"$SESSION_ID_FIELD_NAME"'") { ... on ProjectV2FieldCommon { id name } } } }'
    fi
    # shellcheck disable=SC2016
    query='query($owner: String!, $repo: String!'"$head"') { '"$fields"' repository(owner: $owner, name: $repo) {'
    for n in "$@"; do query="$query i$n: issue(number: $n) { ...card }"; done
    query="$query } } $_MANY_CARD"
    # A failing gh still prints the answer when only some numbers failed, so its exit code is not the judge.
    raw="$(gh api graphql -f owner="$owner" -f repo="$repo" ${head:+-f project="$PROJECT_ID"} -f query="$query" 2>/dev/null)"
    MANY_ANSWER="$(printf '%s' "$raw" | jq -r --arg numbers "$*" --arg pid "$PROJECT_ID" --arg status "$MANY_STATUS_FIELD" \
        --arg sid "$MANY_SID_FIELD" --arg sidname "$SESSION_ID_FIELD_NAME" "$_MANY_JQ" 2>/dev/null)"
    MANY_ANSWER="${MANY_ANSWER//$'\r'/}"
    [ -n "$MANY_ANSWER" ]
}

cmd_check_many() {
    # shellcheck source=gh-limited.sh
    . "$_WS_DIR/gh-limited.sh"
    local ownerrepo at first=1 tag a b c
    local -a batch
    MANY_ROWS=0 MANY_FOUND=0
    MANY_STATUS_FIELD="${WIP_STATE_STATUS_FIELD_ID:-}"
    MANY_SID_FIELD="${WIP_STATE_SESSION_ID_FIELD_ID:-}"
    _many_parse "$@"
    gh_limited_init "$MANY_GH_MAX" "$MANY_GH_TIMEOUT" || { echo "Error: no temporary directory" >&2; exit 1; }
    _many_own_sid || _many_finish
    ownerrepo="$(resolve_owner_repo)" || { echo "warn: could not resolve owner/repo" >&2; _many_finish; }

    if ! _many_board "$ownerrepo"; then
        case "${RESOLVED_STATUS:-}" in
            no-link|ambiguous)
                # `check` gets as far as `none` here only when the field id was given.
                [ -z "$MANY_STATUS_FIELD" ] || _many_all none
                _many_finish
                ;;
        esac
        gh_limited_reason
        _many_finish "$GHL_REASON"
    fi

    for ((at = 0; at < ${#MANY_NUMBERS[@]}; at += _MANY_BATCH)); do
        batch=("${MANY_NUMBERS[@]:at:_MANY_BATCH}")
        if ! _many_read "$ownerrepo" "${batch[@]}"; then
            gh_limited_reason
            _many_finish "${GHL_REASON:-gh-failed}"
        fi
        while IFS=$'\x1f' read -r tag a b c; do
            if [ "$tag" = ok ]; then
                [ "$first" -eq 1 ] || continue
                first=0
                MANY_STATUS_FIELD="$a" MANY_SID_FIELD="$b"
                [ -n "$a" ] && continue
                echo "warn: the board has no Status field" >&2
                _many_all unknown
                _many_finish
            fi
            WIP_VERDICT=unknown
            [ "$a" = unknown ] || _wip_verdict "$b" "$c" "$MANY_SID" "$MANY_SID_FIELD"
            _many_row "$tag" "$WIP_VERDICT" || _many_finish
        done <<<"$MANY_ANSWER"
    done
    _many_finish
}

# gl_cmd_check_many — GitLab: one `gl_cmd_check` per number; no gh call, so the gh limits do not apply.
gl_cmd_check_many() {
    local n verdict
    MANY_ROWS=0 MANY_FOUND=0
    _many_parse "$@"
    if _many_own_sid; then
        for n in "${MANY_NUMBERS[@]}"; do
            verdict="$(gl_cmd_check "$n")" || verdict=unknown
            _many_row "$n" "$verdict" || break
        done
    fi
    printf 'GH_CALLS=0\n' >&2
    [ "$MANY_ROWS" -gt 0 ]
    exit
}
