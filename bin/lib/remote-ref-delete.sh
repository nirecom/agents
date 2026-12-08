#!/usr/bin/env bash
# bin/lib/remote-ref-delete.sh — the one remote head-branch delete path, shared by
# bin/sweep-branches.sh and skills/merge-to-main/scripts/delete-remote-head.sh. Source only.
#   remote_ref_name_valid <branch>  — 0 only for [A-Za-z0-9._/-]+ that `git check-ref-format --branch`
#                                     also accepts; `#`, `%`, `?` would re-route the unencoded API path.
#   remote_ref_repo_identity        — prints owner/name; `gh repo view` runs once per shell.
#   remote_ref_delete <branch>      — 0 deleted / 2 invalid-name / 3 repo-unresolved / 4 delete-failed.
# Prints nothing from remote_ref_delete; the caller owns output, counters, and dry-run.

_RRD_OWNER=""
_RRD_NAME=""

remote_ref_name_valid() {
  [[ "${1-}" =~ ^[A-Za-z0-9._/-]+$ ]] || return 1
  git check-ref-format --branch "${1-}" >/dev/null 2>&1
}

# Fills _RRD_OWNER / _RRD_NAME in the current shell; never call it through $(...) to fill the cache.
_remote_ref_resolve_identity() {
  [[ -n "$_RRD_OWNER" && -n "$_RRD_NAME" ]] && return 0
  local out
  out="$(gh repo view --json owner,name --jq '.owner.login + " " + .name' 2>/dev/null)" || return 1
  out="${out%$'\r'}"
  [[ -n "${out%% *}" && -n "${out##* }" ]] || return 1
  _RRD_OWNER="${out%% *}"
  _RRD_NAME="${out##* }"
}

remote_ref_repo_identity() {
  _remote_ref_resolve_identity || return 1
  printf '%s/%s\n' "$_RRD_OWNER" "$_RRD_NAME"
}

remote_ref_delete() {
  local branch="${1-}"
  remote_ref_name_valid "$branch" || return 2
  _remote_ref_resolve_identity || return 3
  gh api -X DELETE "repos/$_RRD_OWNER/$_RRD_NAME/git/refs/heads/$branch" >/dev/null 2>&1 || return 4
  return 0
}
