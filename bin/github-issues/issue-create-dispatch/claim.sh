#!/usr/bin/env bash
# Sourced by issue-create-dispatch.sh (#2831): one reviewed final artifact files at most once.
# ic_claim_enter <verdict> <final-artifact|""> [passthrough...] validates the artifact, aims GH_REPO at
# its target_repo and takes the claim; the EXIT trap settles it (released / spent) via ic_claim_finish.
# The passthrough, $MANIFEST and $MERGED_FINDING_FILE go to the claim CLI, which compares them with what
# the user approved when no review was completed (#3342).

IC_CLAIM_CLI="$SCRIPT_DIR/issue-create-claim"
if command -v cygpath >/dev/null 2>&1; then IC_CLAIM_CLI="$(cygpath -m -- "$IC_CLAIM_CLI")"; fi

_ic_cli() {
    node "$IC_CLAIM_CLI" "$@"
}

# _ic_judge <validate|claim> <final-artifact> [passthrough...] — on stdin, because Git Bash rewrites an
# argument that starts with a slash.
_ic_judge() {
    local sub="$1" art="$2"
    shift 2
    printf '%s\0' "$@" "${MANIFEST:-}" "${MERGED_FINDING_FILE:-}" | _ic_cli "$sub" "$art" --content-stdin
}

ic_claim_finish() {
    [ -n "${ISSUE_CREATE_CLAIM:-}" ] || return 0
    _ic_cli finish "$ISSUE_CREATE_CLAIM" >/dev/null || echo "warn: issue-create claim finish failed for $ISSUE_CREATE_CLAIM" >&2
    return 0
}

ic_refuse() {
    echo "Error: $1" >&2
    echo "File issues through /issue-create: it reviews the proposal and passes --final-artifact <reviewed final artifact>." >&2
    echo "When no review was completed, run /issue-create again: its dialog lets the user approve filing exactly this content without one." >&2
    echo "Outside the workflow, the WORKFLOW_OFF exit (/enforce-workflow-off) files without an artifact." >&2
    exit 2
}

# _ic_slug <owner/repo|host/owner/repo|url> — the lowercase owner/repo tail, for comparison only.
_ic_slug() {
    local s="${1%.git}" n
    local -a parts
    IFS=/ read -ra parts <<< "$s"
    n=${#parts[@]}
    if [ "$n" -ge 2 ]; then
        printf '%s/%s' "${parts[$((n - 2))]}" "${parts[$((n - 1))]}" | tr '[:upper:]' '[:lower:]'
    else
        printf '%s' "$s" | tr '[:upper:]' '[:lower:]'
    fi
}

_ic_field() {
    printf '%s\n' "$1" | sed -n "s/^$2=//p" | tr -d '\r'
}

ic_claim_enter() {
    local verdict="$1" art="$2" out target want pt unreviewed
    shift 2
    local -a filing=("$@")
    if [ -n "$art" ] && command -v cygpath >/dev/null 2>&1; then art="$(cygpath -m -- "$art")"; fi
    unset ISSUE_CREATE_CLAIM
    if _ic_cli workflow-off; then
        if [ -n "$art" ] && target="$(_ic_cli target-repo "$art" 2>/dev/null)"; then
            export GH_REPO="${target%$'\r'}"
            unset REPO_OVERRIDE # issue-create.sh prefers it over GH_REPO
        fi
        return 0
    fi
    [ -n "$art" ] || ic_refuse "--final-artifact is required outside WORKFLOW_OFF"
    out="$(_ic_judge validate "$art" "$@")" || ic_refuse "the final artifact was rejected"
    target="$(_ic_field "$out" target_repo)"
    unreviewed="$(_ic_field "$out" unreviewed)"
    want="$(_ic_slug "$target")"
    if [ -n "${GH_REPO:-}" ] && [ "$(_ic_slug "$GH_REPO")" != "$want" ]; then
        ic_refuse "GH_REPO=$GH_REPO disagrees with the artifact's target_repo $target"
    fi
    # issue-create.sh prefers REPO_OVERRIDE over GH_REPO.
    if [ -n "${REPO_OVERRIDE:-}" ] && [ "$(_ic_slug "$REPO_OVERRIDE")" != "$want" ]; then
        ic_refuse "REPO_OVERRIDE=$REPO_OVERRIDE disagrees with the artifact's target_repo $target"
    fi
    while [ $# -gt 0 ]; do
        case "$1" in
            --repo|-R) pt="${2:-}"; [ $# -gt 1 ] && shift ;;
            --repo=*) pt="${1#--repo=}" ;;
            *) pt="" ;;
        esac
        shift
        if [ -n "$pt" ] && [ "$(_ic_slug "$pt")" != "$want" ]; then
            ic_refuse "--repo $pt disagrees with the artifact's target_repo $target"
        fi
    done
    export GH_REPO="$target"
    if [ "$verdict" = "reopen" ] && [ "$unreviewed" != "1" ]; then
        return 0
    fi
    out="$(_ic_judge claim "$art" ${filing[@]+"${filing[@]}"})" || ic_refuse "the final artifact is already claimed by another run or already spent"
    ISSUE_CREATE_CLAIM="$(_ic_field "$out" sha)"
    export ISSUE_CREATE_CLAIM
    trap ic_claim_finish EXIT
    # A reopen never reaches issue-create.sh, which records the attempt: the approval is used up here.
    if [ "$verdict" = "reopen" ]; then
        _ic_cli record-attempt "$ISSUE_CREATE_CLAIM" || ic_refuse "the use of the approval could not be recorded"
    fi
}
