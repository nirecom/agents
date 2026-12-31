# shellcheck shell=bash
# bin/github-issues/lib/not-planned-close.sh — the checks and the writes of a "not planned" close
# (#3290). Source only: never exits, never changes shell options. The repo is GH_REPO or the cwd's.
#   npc_check <migrated|cancelled> <N> [<INTO>] — reads only. 0 = may close | 1 = wrong argument or
#     state | 3 = INTO refused as the target: leftover work must not move to a meta issue.
#   npc_write <type> <N> <INTO|-> <rationale file|-> [<step callback>] — judges nothing. 1 = a write
#     failed. The callback gets <N> <step> after `rationale comment` and after `close-not-planned`.

if [[ "${BASH_SOURCE[0]}" == "$0" ]]; then echo "not-planned-close.sh: source only" >&2; exit 1; fi

_NPC_LIST_MAX=20

# Without MSYS_NO_PATHCONV, Git Bash rewrites a comment that starts with `/`.
_npc_gh() {
  MSYS_NO_PATHCONV=1 gh "$@"
}

# _npc_read <N> — prints `<state> meta|plain|unreadable`.
_npc_read() {
  local out
  out="$(_npc_gh issue view "$1" --json state,labels --jq \
    '.state + " " + (if (.labels | type) != "array" then "unreadable" elif any(.labels[]; .name == "meta") then "meta" else "plain" end)' 2>/dev/null)" || return 1
  printf '%s' "${out%$'\r'}"
}

_npc_list_open_sub_issues() {
  local rows line count=0
  if ! rows="$(_npc_gh api "repos/{owner}/{repo}/issues/$1/sub_issues?per_page=100" --paginate \
    --jq '.[] | select(.state == "open") | "  #\(.number) \(.title)"' 2>/dev/null)"; then
    echo "The open sub-issues of #$1 could not be read."
    return 0
  fi
  if [[ -z "$rows" ]]; then
    echo "Open sub-issues of #$1: none."
    return 0
  fi
  echo "Open sub-issues of #$1 (at most $_NPC_LIST_MAX shown):"
  while IFS= read -r line && (( count < _NPC_LIST_MAX )); do
    printf '%s\n' "${line%$'\r'}"
    count=$(( count + 1 ))
  done <<<"$rows"
}

# _npc_refuse <N> <INTO> <label kind of INTO> <reason>
_npc_refuse() {
  {
    echo "Error: #$2 is refused as the migration target of #$1: $4."
    if [[ "$3" != plain ]]; then _npc_list_open_sub_issues "$2"; fi
    echo "If #$2 is a meta issue, migrate to the open sub-issue that fits; if none fits, create one under #$2 with /issue-create."
    echo "The user can still close #$1 by hand on the forge web page."
  } >&2
}

npc_check() {
  local type="$1" number="$2" into="${3:-}" source target
  source="$(_npc_read "$number")" || { echo "Error: cannot view issue #$number" >&2; return 1; }
  if [[ "${source% *}" != OPEN ]]; then
    echo "Error: issue #$number is not OPEN (current state: ${source% *})" >&2
    return 1
  fi
  [[ "$type" == migrated ]] || return 0

  [[ -n "$into" ]] || { echo "Error: --into <M> is required for --type migrated" >&2; return 1; }
  target="$(_npc_read "$into")" || { echo "Error: cannot view destination #$into" >&2; return 1; }
  if [[ "${target% *}" != OPEN ]]; then
    echo "Error: destination issue #$into is not OPEN (current state: ${target% *})" >&2
    return 1
  fi

  local reason=""
  case "${source#* }/${target#* }" in
    unreadable/*) reason="the labels of #$number could not be read" ;;
    */unreadable) reason="the labels of #$into could not be read" ;;
    plain/meta) reason="it is a meta issue, which holds no work of its own" ;;
  esac
  [[ -n "$reason" ]] || return 0
  _npc_refuse "$number" "$into" "${target#* }" "$reason"
  return 3
}

npc_write() {
  local type="$1" number="$2" into="$3" rationale_file="$4" on_step="${5:-:}"
  local comment="Closing as cancelled."
  [[ "$type" != migrated ]] || comment="Closing as migrated — work continues in #${into}."

  if [[ "$rationale_file" != "-" ]]; then
    _npc_gh issue comment "$number" --body "$(<"$rationale_file")" || return 1
    "$on_step" "$number" "rationale comment"
  fi
  _npc_gh issue edit "$number" --add-label "status:$type" || return 1
  _npc_gh issue comment "$number" --body "$comment" || return 1
  _npc_gh issue close "$number" --reason "not planned" || return 1
  "$on_step" "$number" "close-not-planned"
}
