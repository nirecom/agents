#!/bin/bash
# find-pr-by-marker.sh [--all] [--repo <owner/repo|repo>] <N>
# Resolve issue #<N> -> (PR_NUMBER, MERGE_COMMIT). Primary: gh/glab "closed by"
# API (issue must be CLOSED; GitHub resolves each PR via `gh pr view`; newest
# merged wins). Fallback: PR/MR body marker `<!-- issue-close-pr-of: <N> -->`
# (GitHub: keyword search + exact client-side match). --repo targets a cross-repo (GitHub only;
# short form normalized via `gh repo view`). GitLab: forge auto-detected,
# cross-repo rejected, project path is the CWD origin's (nested namespace ok).
# Output: PR_NUMBER=<n> / MERGE_COMMIT=<sha>; exit 1 on failure (stderr diagnostic).
# --all: every merged PR instead, `<n>:<sha>` per line, oldest first (lib/pr-marker-list.sh).

set -uo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
urlenc() { node -e "process.stdout.write(encodeURIComponent(process.argv[1]))" "$1"; }

REPO_ARG=""
LIST_ALL=0
while [ $# -gt 0 ]; do
    case "$1" in
        --all) LIST_ALL=1; shift ;;
        --repo) [[ $# -ge 2 ]] || { echo "$1 needs a value" >&2; exit 2; }; REPO_ARG="$2"; shift 2 ;;
        --repo=*) REPO_ARG="${1#--repo=}"; shift ;;
        --) shift; break ;;
        *) break ;;
    esac
done

if [ $# -lt 1 ]; then
    echo "Error: issue number required" >&2
    exit 1
fi

N="$1"

if ! printf '%s' "$N" | grep -qE '^[0-9]+$'; then
    echo "Error: issue number must be digits only (got: $N)" >&2
    exit 1
fi

# The PR of a release part carries the marker but no closing keyword (#2581); the fallbacks leave it out.
CLOSES_RE="(^|[^a-z0-9_])(close[sd]?|fix(es|ed)?|resolve[sd]?):?[[:space:]]+#${N}([^0-9]|\$)"

if [ "$LIST_ALL" -eq 1 ]; then
    # shellcheck source=lib/pr-marker-list.sh
    . "$SCRIPT_DIR/lib/pr-marker-list.sh" || exit 1
fi

# Forge detection (#2308). Unknown/empty falls back to GitHub (pre-2308 default).
FORGE=$(node "$SCRIPT_CHECKOUT_ROOT/bin/detect-forge-type" --repo-dir . --field type 2>/dev/null)
[ -z "$FORGE" ] && FORGE="github"

if [ "$FORGE" = "gitlab" ]; then
    GL_PROJECT=$(node "$SCRIPT_CHECKOUT_ROOT/bin/detect-forge-type" --repo-dir . --field project 2>/dev/null)
    if [ -z "$GL_PROJECT" ]; then
        echo "Error: could not resolve GitLab project path from origin" >&2; exit 1
    fi
    if [ -n "$REPO_ARG" ] && [ "$REPO_ARG" != "$GL_PROJECT" ]; then
        echo "Error: GitLab mode does not support cross-repo --repo; run from the target project's worktree" >&2; exit 2
    fi
    GL_ENC=$(urlenc "$GL_PROJECT")
    if [ "$LIST_ALL" -eq 1 ]; then pr_marker_list_gitlab "$N" "$GL_ENC"; exit $?; fi
    # Primary: MRs that closed the issue (GitLab SSOT). Newest merged wins.
    PRIMARY_LINE=$(glab api "projects/$GL_ENC/issues/$N/closed_by" \
        --jq '[.[] | select(.merge_commit_sha != null)] | sort_by(.merged_at) | last | "\(.iid)\t\(.merge_commit_sha // "")"' \
        2>/dev/null) || PRIMARY_LINE=""
    if [ -n "$PRIMARY_LINE" ]; then
        PR_NUM=$(printf '%s' "$PRIMARY_LINE" | cut -f1)
        MERGE_SHA=$(printf '%s' "$PRIMARY_LINE" | cut -f2)
        if [ -n "$PR_NUM" ] && [ "$PR_NUM" != "null" ] && [ -n "$MERGE_SHA" ]; then
            printf 'PR_NUMBER=%s\nMERGE_COMMIT=%s\n' "$PR_NUM" "$MERGE_SHA"
            exit 0
        fi
    fi
    # Fallback: marker search across merged MR descriptions. Newest merged wins.
    MARKER="<!-- issue-close-pr-of: ${N} -->"
    PR_LINE=$(glab api "projects/$GL_ENC/merge_requests?state=merged&search=$(urlenc "$MARKER")&in=description" \
        --jq '[.[] | select(.merge_commit_sha != null) | select((.description // "") | test("'"$CLOSES_RE"'"; "i"))] | sort_by(.merged_at) | last | "\(.iid)\t\(.merge_commit_sha // "")"' \
        2>/dev/null) || PR_LINE=""
    if [ -n "$PR_LINE" ] && [ "$(printf '%s' "$PR_LINE" | cut -f2)" != "" ]; then
        printf 'PR_NUMBER=%s\nMERGE_COMMIT=%s\n' "$(printf '%s' "$PR_LINE" | cut -f1)" "$(printf '%s' "$PR_LINE" | cut -f2)"
        exit 0
    fi
    echo "Error: no MR found for #${N} (closed_by empty and marker absent)" >&2
    exit 1
elif [ "$FORGE" != "github" ]; then
    # unknown or unrecognised forge type → warn and fall through to GitHub
    echo "Warning: unrecognised forge type '${FORGE}'; falling back to GitHub" >&2
fi

# Validate --repo format before any use (prevents flag-injection into gh).
if [[ -n "$REPO_ARG" ]]; then
    if ! [[ "$REPO_ARG" =~ ^[A-Za-z0-9_.-]+(/[A-Za-z0-9_.-]+)?$ ]]; then
        echo "Error: invalid --repo value: $REPO_ARG" >&2
        exit 2
    fi
fi

# Normalize short-form repo (no slash) to full owner/repo (fail-closed).
if [[ -n "$REPO_ARG" ]] && [[ "$REPO_ARG" != *"/"* ]]; then
    REPO_ARG=$(gh repo view "$REPO_ARG" --json owner,name --jq '.owner.login + "/" + .name' 2>/dev/null) || {
        echo "Error: failed to resolve short-form repo '$REPO_ARG'" >&2
        exit 2
    }
fi

if [ "$LIST_ALL" -eq 1 ]; then pr_marker_list_github "$N" "$REPO_ARG"; exit $?; fi

# Primary: closedByPullRequestsReferences (GitHub SSOT — #418 fix).
# Only meaningful when CLOSED. The references carry only the PR number and its
# repository (no mergedAt/mergeCommit — #2765), so each PR is resolved with
# `gh pr view` in its own repository (a PR in another repo can close the issue);
# unmerged PRs are dropped and the newest merge wins. A failed state, reference
# or per-PR lookup aborts rather than letting an older (or marker) merge win silently.
PR_NUM=""
MERGE_SHA=""
BEST_AT=""
STATE=$(gh issue view "$N" ${REPO_ARG:+--repo "$REPO_ARG"} --json state --jq '.state' 2>/dev/null) || { echo "Error: fetching state failed for #${N}" >&2; exit 1; }
if [ "$STATE" = "CLOSED" ]; then
    REFS=$(gh issue view "$N" ${REPO_ARG:+--repo "$REPO_ARG"} --json closedByPullRequestsReferences \
        --jq '.closedByPullRequestsReferences[] | "\(.number)\t\(if .repository then "\(.repository.owner.login)/\(.repository.name)" else "" end)"' \
        2>/dev/null) || { echo "Error: fetching closedByPullRequestsReferences failed for #${N}" >&2; exit 1; }
    while IFS=$'\t' read -r c REF_REPO; do
        [[ "$c" =~ ^[0-9]+$ ]] || continue
        [[ "$REF_REPO" =~ ^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$ ]] || REF_REPO="$REPO_ARG"
        if ! LINE=$(gh pr view "$c" ${REF_REPO:+--repo "$REF_REPO"} --json mergeCommit,mergedAt \
            --jq '"\(.mergedAt // "")\t\(.mergeCommit.oid // "")"' 2>/dev/null); then
            echo "Error: gh pr view ${c} failed while resolving #${N}" >&2
            exit 1
        fi
        AT=$(printf '%s' "$LINE" | cut -f1)
        SHA=$(printf '%s' "$LINE" | cut -f2)
        [ -n "$SHA" ] || continue
        # ISO-8601 UTC timestamps sort lexically.
        if [ -z "$MERGE_SHA" ] || [[ "$AT" > "$BEST_AT" ]]; then
            PR_NUM="$c"; MERGE_SHA="$SHA"; BEST_AT="$AT"
        fi
    done <<< "$REFS"
fi

if [ -n "$PR_NUM" ] && [ -n "$MERGE_SHA" ]; then
    printf 'PR_NUMBER=%s\nMERGE_COMMIT=%s\n' "$PR_NUM" "$MERGE_SHA"
    exit 0
fi

# Fallback: marker-based PR search across merged PRs. The search is a loose
# keyword match (phrase search on the HTML comment is unreliable — #2765), so
# the body is matched exactly client-side; ` -->` stops 42 matching 420.
# Pre-jq'd output: `<number>\t<sha>`; the most recent merge wins.
# When --repo is set, fallback is skipped — the cross-repo PR is in the named repo.
PR_LINE=""
if [ -z "$REPO_ARG" ]; then
  MARKER="<!-- issue-close-pr-of: ${N} -->"
  PR_LINE=$(gh pr list \
      --search "issue-close-pr-of ${N} in:body" \
      --state merged --limit 1000 --json number,mergedAt,mergeCommit,body \
      --jq '[.[] | select((.body // "") | contains("'"$MARKER"'")) | select(.body | test("'"$CLOSES_RE"'"; "i")) | select(.mergeCommit != null)] | sort_by(.mergedAt) | last | "\(.number)\t\(.mergeCommit.oid // "")"' \
      2>/dev/null) || PR_LINE=""
fi

if [ -n "$PR_LINE" ] && [ "$(printf '%s' "$PR_LINE" | cut -f2)" != "" ]; then
    PR_NUM=$(printf '%s' "$PR_LINE" | cut -f1)
    MERGE_SHA=$(printf '%s' "$PR_LINE" | cut -f2)
    printf 'PR_NUMBER=%s\nMERGE_COMMIT=%s\n' "$PR_NUM" "$MERGE_SHA"
    exit 0
fi

echo "Error: no PR found for #${N} (closedByPullRequestsReferences empty and marker absent)" >&2
exit 1
