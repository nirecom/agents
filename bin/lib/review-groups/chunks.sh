#!/usr/bin/env bash
# shellcheck disable=SC2034,SC2154  # CP_* / WTE_* are shared globals; wd, err, ord_* and fallback are read by the enumerators
# bin/lib/review-groups/chunks.sh — writes the diff of each changed file into one file of its own (#3337 Step 11).
# Source only, after lib/codex-core.sh, review-code-codex/priority-collect.sh and priority-delta.sh. Reads their
# globals as bin/review-code-codex sets them. Returns 1 with the reason in RG_ERR.

RG_ERR=""
_RG_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

# _rg_list <chunk-list.js args> — writes <workdir>/chunks.json.
_rg_list() {
  RG_ERR="$(node "$_RG_DIR/chunk-list.js" "$@" 2>&1 >/dev/null)" && return 0
  RG_ERR="${RG_ERR:-the diff chunks could not be listed}"
  return 1
}

# _rg_change <path> — added, modified or deleted, against the version the review starts from (WTE_TREE).
_rg_change() {
  if [[ "$(wte_recorded "$1")" == "-" ]]; then printf 'added'
  elif [[ -e "$WTE_ROOT/$1" || -L "$WTE_ROOT/$1" ]]; then printf 'modified'
  else printf 'deleted'; fi
}

# rg_chunks_code <workdir> — also sets CP_WITHHELD, CP_FALLBACK and CP_TOTAL, and keeps each version shown in WTE_SENT.
rg_chunks_code() {
  local wd="$1" err="$1/git-err" fallback=0 i p kind chunk
  local -a ord_paths=() ord_kinds=()
  WTE_ROOT="$REPO_ROOT"
  RG_ERR=""
  if ! mkdir -p "$wd/chunks" || ! : >"$wd/rows"; then RG_ERR="the work directory cannot be written"; return 1; fi
  if [[ -n "${BASELINE_TREE:-}" ]]; then cpd_enumerate; else _cp_enumerate_full; fi || { RG_ERR="$CP_ERR"; return 1; }
  [[ -n "${BASELINE_TREE:-}" ]] || WTE_TREE="${CP_MB:-HEAD}"

  CP_TOTAL=0
  for (( i = 0; i < ${#ord_paths[@]}; i++ )); do
    p="${ord_paths[$i]}" kind="${ord_kinds[$i]}" chunk="$i"
    if _cp_withheld "$kind" "$p"; then
      CP_WITHHELD+=("$p")
      chunk="-"
    else
      wte_pin "$kind" "$p" || { _cpd_baseline_fail "$WTE_ERR"; RG_ERR="$CP_ERR"; return 1; }
      _cp_chunk "$kind" "$p" || { RG_ERR="${CP_ERR:-git diff failed while extracting the diff chunk for a changed path}"; return 1; }
      printf '%s' "${CP_CHUNK:+$CP_CHUNK$'\n'}" >"$wd/chunks/$i" || { RG_ERR="a diff chunk cannot be written"; return 1; }
      CP_TOTAL=$(( CP_TOTAL + 1 ))
    fi
    printf '%s\0' "$p" "$(_rg_change "$p")" "$chunk" >>"$wd/rows" || { RG_ERR="the list of chunks cannot be written"; return 1; }
  done
  (( fallback && CP_TOTAL > 0 )) && CP_FALLBACK=1
  _rg_list code "$wd"
}

# rg_chunks_test <workdir> <targets.json> — [{path, base: oid or "-", blob}]; the worktree is never read.
rg_chunks_test() {
  RG_ERR=""
  mkdir -p "$1/chunks" || { RG_ERR="the work directory cannot be written"; return 1; }
  _rg_list test "$1" "$REPO_ROOT" "$2"
}
