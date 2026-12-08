#!/usr/bin/env bash
# merge-to-main MM-3c: delete a merged PR's remote head branch through the GitHub API (fail-open).
# Usage: bash delete-remote-head.sh <WORKTREE_PATH> <PR_NUMBER>
# Deletes only when the PR is MERGED, not from a fork, its head is the worktree's current branch,
#   and the remote ref still points at its headRefOid.
# Stdout: REMOTE_HEAD=deleted|skipped|failed and REMOTE_HEAD_REASON=<token>; a WARN line on stderr
#   for every outcome except deleted / already-gone.
# Exit: 0 always, except 2 for bad arguments (usage on stderr).
set -uo pipefail

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
# shellcheck source=../../../bin/lib/remote-ref-delete.sh
source "$SCRIPT_CHECKOUT_ROOT/bin/lib/remote-ref-delete.sh"

usage() {
  printf 'usage: bash delete-remote-head.sh <WORKTREE_PATH> <PR_NUMBER>\n' >&2
  exit 2
}

[[ $# -eq 2 ]] || usage
WORKTREE_PATH="$1"
PR_NUMBER="$2"
[[ "$PR_NUMBER" =~ ^[0-9]+$ ]] || usage
[[ -d "$WORKTREE_PATH" ]] || usage

HEAD_NAME="(unknown)"

# finish <deleted|skipped|failed> <reason> — print the contract lines, WARN when not clean, exit 0.
finish() {
  printf 'REMOTE_HEAD=%s\nREMOTE_HEAD_REASON=%s\n' "$1" "$2"
  case "$2" in
    deleted|already-gone) ;;
    non-github|forge-unknown)
      printf 'WARN: remote head branch %s not deleted (%s); delete the remote branch manually\n' "$HEAD_NAME" "$2" >&2 ;;
    *) printf 'WARN: remote head branch %s not deleted (%s)\n' "$HEAD_NAME" "$2" >&2 ;;
  esac
  exit 0
}

bash "$SCRIPT_CHECKOUT_ROOT/bin/is-github-dotcom-remote" "$WORKTREE_PATH" >/dev/null 2>&1
case $? in
  0) ;;
  1) finish skipped non-github ;;
  *) finish skipped forge-unknown ;;
esac

cd "$WORKTREE_PATH" || finish failed lookup-failed

pr_line="$(gh pr view "$PR_NUMBER" --json state,headRefName,headRefOid,isCrossRepository \
  --jq '[.state, .headRefOid, (.isCrossRepository | tostring), .headRefName] | @tsv' 2>/dev/null)" \
  || finish failed lookup-failed
pr_line="${pr_line%$'\r'}"
IFS=$'\t' read -r pr_state head_oid is_cross HEAD_NAME <<< "$pr_line"
[[ -n "${HEAD_NAME:-}" && -n "${head_oid:-}" ]] || { HEAD_NAME="${HEAD_NAME:-(unknown)}"; finish failed lookup-failed; }

[[ "$pr_state" == "MERGED" ]] || finish skipped not-merged
[[ "$is_cross" == "false" ]] || finish skipped fork
remote_ref_name_valid "$HEAD_NAME" || finish failed invalid-name
# Delete only the branch this worktree is on, so a stray PR number never reaches another head.
wt_branch="$(git rev-parse --abbrev-ref HEAD 2>/dev/null)"
[[ "${wt_branch%$'\r'}" == "$HEAD_NAME" ]] || finish skipped branch-mismatch
# Run in this shell (no $(...)) so the identity cache is reused by remote_ref_delete.
remote_ref_repo_identity >/dev/null || finish failed repo-unresolved
OWNER_REPO="$_RRD_OWNER/$_RRD_NAME"

ERR_FILE="$(mktemp)"
trap 'rm -f "$ERR_FILE"' EXIT
if ! ref_sha="$(gh api "repos/$OWNER_REPO/git/ref/heads/$HEAD_NAME" --jq .object.sha 2>"$ERR_FILE")"; then
  grep -q 'HTTP 404' "$ERR_FILE" && finish skipped already-gone
  finish failed lookup-failed
fi
lower() { printf '%s' "$1" | tr '[:upper:]' '[:lower:]'; }
[[ "$(lower "${ref_sha%$'\r'}")" == "$(lower "$head_oid")" ]] || finish skipped head-moved

remote_ref_delete "$HEAD_NAME" && finish deleted deleted
finish failed delete-failed
