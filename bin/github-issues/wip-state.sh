#!/bin/bash
# bin/github-issues/wip-state.sh — WIP signaling for issues via GitHub Projects v2.
# Verbs: set <N> | check <N> | clear <N> | abandon <N> | setup | holder <N> | check-many --need <n> <N>...
# Value: raw session id in the session-id field (docs/architecture/wip-signaling.md).
# GraphQL: writes via gh project item-edit; reads via gh api graphql.
# Run from the target repo's worktree.

set -uo pipefail

CMD=""
N=""
INJECTED_SID=""
SID_SET=0
REPO_OVERRIDE=""
MANY_ARGS=()  # check-many: its own options and every number, parsed in wip-state/cmd-check-many.sh

usage() {
    sed -n '2,6p' "$0" >&2
    exit "${1:-2}"
}

while [ $# -gt 0 ]; do
    case "$1" in
        --session-id)
            if [ $# -lt 2 ]; then
                echo "Error: --session-id requires a value" >&2; exit 2
            fi
            INJECTED_SID="$2"
            SID_SET=1
            shift 2
            ;;
        --session-id=*)
            INJECTED_SID="${1#--session-id=}"
            SID_SET=1
            shift
            ;;
        --repo)
            if [ $# -lt 2 ]; then
                echo "Error: --repo requires a value" >&2; exit 2
            fi
            REPO_OVERRIDE="$2"
            shift 2
            ;;
        --repo=*)
            REPO_OVERRIDE="${1#--repo=}"
            if [[ -z "$REPO_OVERRIDE" ]]; then
                echo "Error: --repo requires a non-empty value" >&2; exit 2
            fi
            shift
            ;;
        -h|--help) usage 0 ;;
        --) shift; break ;;
        -*)
            case "$CMD $1" in
                "check-many --need"|"check-many --gh-max"|"check-many --gh-timeout") MANY_ARGS+=("$1"); shift ;;
                *) echo "Error: unknown option: $1" >&2; exit 2 ;;
            esac
            ;;
        *)
            if [ -z "$CMD" ]; then CMD="$1"
            elif [ "$CMD" = "check-many" ]; then MANY_ARGS+=("$1")
            elif [ -z "$N" ]; then N="$1"
            else echo "Error: extra positional argument: $1" >&2; exit 2
            fi
            shift
            ;;
    esac
done

case "$CMD" in
    set|check|check-many|clear|abandon|setup|holder) ;;
    *) echo "Error: usage: wip-state.sh {set|check|check-many|clear|abandon|setup|holder} [<N>] [--session-id <SID>]" >&2; exit 2 ;;
esac

if [ "$CMD" = "holder" ] && [ "$SID_SET" -eq 1 ]; then
    echo "Error: 'holder' does not accept --session-id (verb does not consume session id)" >&2
    exit 2
fi

if [ "$CMD" = "clear" ] && [ "$SID_SET" -eq 1 ]; then
    echo "Error: 'clear' does not accept --session-id (verb does not consume session id)" >&2
    exit 2
fi

if [ "$CMD" = "abandon" ] && [ "$SID_SET" -eq 1 ]; then
    echo "Error: 'abandon' does not accept --session-id (verb does not consume session id)" >&2
    exit 2
fi

# Forge detection (#2308). Derive the detect-forge-type path from SCRIPT_DIR so
# every helper comes from this script's own checkout. FORGE steers the whole verb path below.
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
FORGE="$(node "$SCRIPT_DIR/../../bin/detect-forge-type" --repo-dir . --field type 2>/dev/null)"
[ -z "$FORGE" ] && FORGE="unknown"

# The --repo charset below is GitHub's owner/repo (<=1 slash); GitLab's nested
# namespaces (group/sub/proj) would fail it, so it is skipped for gitlab, which
# validates --repo via its own cross-repo guard. github and unknown keep it.
if [ "$FORGE" != "gitlab" ] && [[ -n "$REPO_OVERRIDE" ]]; then
    if ! [[ "$REPO_OVERRIDE" =~ ^[A-Za-z0-9][A-Za-z0-9_.-]*(/[A-Za-z0-9][A-Za-z0-9_.-]*)?$ ]]; then
        echo "Error: invalid --repo value: $REPO_OVERRIDE" >&2
        exit 2
    fi
fi

BOARD_CARD_REPO_OVERRIDE="${REPO_OVERRIDE:-}"
export BOARD_CARD_REPO_OVERRIDE

# shellcheck source=lib/board-card.sh
. "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/lib/board-card.sh"

# Projects v2 config: auto-resolved from git remote (#641).
# shellcheck source=lib/resolve-project.sh
. "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/lib/resolve-project.sh"
PROJECT_ID=""
OWNER=""
PROJECT_NUM=""

# ensure_resolved
#   Populate PROJECT_ID/OWNER/PROJECT_NUM via resolver. Returns 0 on success, 1 on failure.
#   Caller decides fatality.
ensure_resolved() {
    if resolve_project_for_repo; then
        PROJECT_ID="$RESOLVED_PROJECT_ID"
        OWNER="$RESOLVED_OWNER"
        PROJECT_NUM="$RESOLVED_PROJECT_NUM"
        return 0
    fi
    return 1
}

# ensure_wip_field_ids
#   Populate WIP_STATE_* field/option IDs from the resolver. Runs as a
#   preprocessing step before preflight_field_ids in the set/check/clear verbs.
#   Resolver failure is non-fatal: the verb's own ensure_resolved call decides
#   the exit behavior.
ensure_wip_field_ids() {
    # Soft project-scope check (warn-only) — same pattern as issue-create.sh.
    if command -v gh >/dev/null 2>&1; then
        if ! gh auth status 2>&1 | grep -q "'project'"; then
            echo "warn: gh auth lacks 'project' scope — field-id resolve may fail." >&2
        fi
    fi
    # --require-wip-fields: a cached row missing any WIP column is refetched.
    if resolve_project_for_repo --require-wip-fields; then
        [ -z "${WIP_STATE_STATUS_FIELD_ID:-}" ]      && WIP_STATE_STATUS_FIELD_ID="$RESOLVED_STATUS_FIELD_ID"
        [ -z "${WIP_STATE_TODO_OPTION_ID:-}" ]       && WIP_STATE_TODO_OPTION_ID="$RESOLVED_TODO_OPTION_ID"
        [ -z "${WIP_STATE_IN_PROGRESS_OPTION_ID:-}" ] && WIP_STATE_IN_PROGRESS_OPTION_ID="$RESOLVED_IN_PROGRESS_OPTION_ID"
        [ -z "${WIP_STATE_DONE_OPTION_ID:-}" ]       && WIP_STATE_DONE_OPTION_ID="$RESOLVED_DONE_OPTION_ID"
        [ -z "${WIP_STATE_SESSION_ID_FIELD_ID:-}" ]  && WIP_STATE_SESSION_ID_FIELD_ID="$RESOLVED_SESSION_ID_FIELD_ID"
    fi
    return 0
}

# Per-verb preflight: the Status field and the options the verb consumes. The session-id field
# is not required here: each verb handles its absence (wip-state/field-recover.sh).
preflight_field_ids() {
    local missing=()
    case "$CMD" in
        set)
            [ -z "${WIP_STATE_STATUS_FIELD_ID:-}" ]      && missing+=("WIP_STATE_STATUS_FIELD_ID")
            [ -z "${WIP_STATE_IN_PROGRESS_OPTION_ID:-}" ] && missing+=("WIP_STATE_IN_PROGRESS_OPTION_ID")
            ;;
        check|holder)
            [ -z "${WIP_STATE_STATUS_FIELD_ID:-}" ]      && missing+=("WIP_STATE_STATUS_FIELD_ID")
            ;;
        clear)
            [ -z "${WIP_STATE_STATUS_FIELD_ID:-}" ]      && missing+=("WIP_STATE_STATUS_FIELD_ID")
            [ -z "${WIP_STATE_DONE_OPTION_ID:-}" ]       && missing+=("WIP_STATE_DONE_OPTION_ID")
            ;;
        abandon)
            [ -z "${WIP_STATE_STATUS_FIELD_ID:-}" ]      && missing+=("WIP_STATE_STATUS_FIELD_ID")
            [ -z "${WIP_STATE_TODO_OPTION_ID:-}" ]       && missing+=("WIP_STATE_TODO_OPTION_ID")
            ;;
    esac
    if [ "${#missing[@]}" -gt 0 ]; then
        echo "Error: missing required env vars for '$CMD': ${missing[*]}" >&2
        echo "Hint: run /issue-setup for this repo (creates Status and its options), and ensure 'gh auth refresh -s project'" >&2
        exit 2
    fi
}

validate_n() {
    [[ "${1:-}" =~ ^[1-9][0-9]*$ ]] || { echo "Error: issue number must be a positive integer, got: '${1:-}'" >&2; exit 2; }
}

resolve_plans_dir() {
    if [ -x "$SCRIPT_DIR/../workflow-plans-dir" ]; then
        bash "$SCRIPT_DIR/../workflow-plans-dir" 2>/dev/null \
            || printf '%s' "${WORKFLOW_PLANS_DIR:-$HOME/.workflow-plans}"
    else
        printf '%s' "${WORKFLOW_PLANS_DIR:-$HOME/.workflow-plans}"
    fi
}

# resolve_owner_repo and resolve_item_id are sourced from lib/board-card.sh.
# resolve_item_id reads $PROJECT_ID from caller scope (set near the top of this
# script). See lib/board-card.sh contract comment.

write_lock_file() {
    local n="$1"
    local sid="$2"
    local plans
    plans=$(resolve_plans_dir)
    [ -z "$plans" ] && return 1
    mkdir -p "$plans" 2>/dev/null || return 1
    local started
    started=$(date -u +"%Y-%m-%dT%H:%M:%SZ" 2>/dev/null || date)
    {
        printf 'issue: %s\n' "$n"
        printf 'session-id: %s\n' "$sid"
        printf 'started: %s\n' "$started"
    } > "$plans/wip-lock-$n.md" 2>/dev/null
}

delete_lock_file() {
    local n="$1"
    local plans
    plans=$(resolve_plans_dir)
    [ -z "$plans" ] && return 0
    rm -f "$plans/wip-lock-$n.md" 2>/dev/null || true
}

# ---------------------------------------------------------------------------
# Verb implementations sourced from wip-state/ sibling directory.
# All globals above (CMD, N, SID_SET, INJECTED_SID, PROJECT_ID, OWNER,
# PROJECT_NUM, WIP_STATE_* env) are available to the sourced functions.
# ---------------------------------------------------------------------------
_WS_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/wip-state"
# shellcheck source=wip-state/session-id.sh
. "$_WS_DIR/session-id.sh"
# shellcheck source=wip-state/field-recover.sh
. "$_WS_DIR/field-recover.sh"
# shellcheck source=wip-state/cmd-set.sh
. "$_WS_DIR/cmd-set.sh"
# shellcheck source=wip-state/cmd-check.sh
. "$_WS_DIR/cmd-check.sh"
# shellcheck source=wip-state/cmd-check-many.sh
[ "$CMD" != "check-many" ] || . "$_WS_DIR/cmd-check-many.sh"
# shellcheck source=wip-state/cmd-clear.sh
. "$_WS_DIR/cmd-clear.sh"
# shellcheck source=wip-state/cmd-setup.sh
. "$_WS_DIR/cmd-setup.sh"
# shellcheck source=wip-state/cmd-abandon.sh
. "$_WS_DIR/cmd-abandon.sh"
# shellcheck source=wip-state/cmd-holder.sh
. "$_WS_DIR/cmd-holder.sh"

# GitLab dispatch (#2308). Skip the Projects v2 path (resolve-project.sh is sourced
# above but never executed here) and route to the label-based verbs in gitlab.sh.
# Cross-repo guard: --repo is honored only when it names the CWD's own project;
# GitLab wip-state is CWD-local (no cross-repo Projects v2 board to target).
if [ "$FORGE" = "gitlab" ]; then
    GL_PROJECT="$(node "$SCRIPT_DIR/../../bin/detect-forge-type" --repo-dir . --field project 2>/dev/null)"
    if [ -z "$GL_PROJECT" ]; then
        echo "Error: could not resolve a GitLab project path from the origin remote" >&2
        exit 2
    fi
    if [ -n "$REPO_OVERRIDE" ] && [ "$REPO_OVERRIDE" != "$GL_PROJECT" ]; then
        echo "Error: GitLab cross-repo wip-state is not supported. Use --repo only with GitHub." >&2
        exit 2
    fi
    GL_ENC="$(node -e "process.stdout.write(process.argv[1].split('/').map(encodeURIComponent).join('%2F'))" "$GL_PROJECT")"
    export GL_PROJECT GL_ENC
    # shellcheck source=wip-state/gitlab.sh
    . "$_WS_DIR/gitlab.sh"
    case "$CMD" in
        set)     gl_cmd_set     "$N" ;;
        check)   gl_cmd_check   "$N" ;;
        check-many) gl_cmd_check_many ${MANY_ARGS[@]+"${MANY_ARGS[@]}"} ;;
        clear)   gl_cmd_clear   "$N" ;;
        setup)   gl_cmd_setup ;;
        abandon) gl_cmd_abandon "$N" ;;
        holder)  gl_cmd_holder  "$N" ;;
    esac
    exit 0
fi

# Unknown forge (not github / not gitlab) → reject before any gh/glab calls.
if [ "$FORGE" != "github" ]; then
    echo "Error: wip-state requires a GitHub or GitLab repository (detected forge: $FORGE)" >&2
    exit 2
fi

case "$CMD" in
    set)   cmd_set   "$N" ;;
    check) cmd_check "$N" ;;
    check-many) cmd_check_many ${MANY_ARGS[@]+"${MANY_ARGS[@]}"} ;;
    clear) cmd_clear "$N" ;;
    setup) cmd_setup ;;
    abandon) cmd_abandon "$N" ;;
    holder) cmd_holder "$N" ;;
esac
