#!/usr/bin/env bash
# shellcheck disable=SC2034,SC2154  # CP_* / WTE_* globals are shared; wd/ord_* are the caller's locals
# bin/lib/review-code-codex/priority-delta.sh — the delta mode and the scope-out of bin/review-code-codex
# (#2929 Steps 2/9; sourced after priority-collect.sh, not executed). Reads BASELINE_TREE, BASELINE_HEAD
# and SCOPE_OUT. The path set, hashing and exclusion rules live in ../review-baseline/worktree-entries.sh.
# A hash-object failure never skips a path: it sets CP_FAIL_LABEL=FAILED-BASELINE and fails the run.

CP_FAIL_LABEL="FAILED"
CP_INCOMING=()

_cpd_baseline_fail() { # <message>
  CP_FAIL_LABEL="FAILED-BASELINE"
  CP_ERR="$1"
  return 1
}

# cpd_enumerate — the changed paths since the recorded tree into the caller's ord_paths / ord_kinds.
cpd_enumerate() {
  local rc=0
  _cp_list_untracked || return 1
  wte_changed "$BASELINE_TREE" "${BASELINE_HEAD:-}" "$wd/untracked" "$wd" || rc=$?
  if (( rc == 2 )); then _cpd_baseline_fail "$WTE_ERR"; return 1; fi
  if (( rc != 0 )); then CP_ERR="$WTE_ERR"; return 1; fi
  ord_paths=( ${WTE_PATHS[@]+"${WTE_PATHS[@]}"} )
  ord_kinds=( ${WTE_KINDS[@]+"${WTE_KINDS[@]}"} )
  CP_INCOMING=( ${WTE_INCOMING[@]+"${WTE_INCOMING[@]}"} )
}

# cpd_chunk <kind> <path> — the diff of <path> from its recorded blob; sets CP_CHUNK.
cpd_chunk() {
  local rc=0
  wte_chunk "$1" "$2" || rc=$?
  CP_CHUNK="$WTE_CHUNK"
  if (( rc == 2 )); then _cpd_baseline_fail "$WTE_ERR"; return 1; fi
  return "$rc"
}

# cp_write_scope_out <file> — the scope-out of this round (format: wte_scope_out).
cp_write_scope_out() {
  local base
  if [[ -n "${BASELINE_TREE:-}" ]]; then base="$BASELINE_TREE"
  elif [[ -n "$CP_MB" ]]; then base="$(git -C "$REPO_ROOT" rev-parse -q --verify "${CP_MB}^{tree}" 2>/dev/null)"
  else base="$(git -C "$REPO_ROOT" rev-parse -q --verify 'HEAD^{tree}' 2>/dev/null)"; fi
  WTE_ROOT="$REPO_ROOT"
  WTE_ADOPTED=( ${CP_ADOPTED[@]+"${CP_ADOPTED[@]}"} )
  WTE_DROPPED=( ${CP_DROPPED[@]+"${CP_DROPPED[@]}"} )
  WTE_WITHHELD=( ${CP_WITHHELD[@]+"${CP_WITHHELD[@]}"} )
  WTE_INCOMING=( ${CP_INCOMING[@]+"${CP_INCOMING[@]}"} )
  WTE_PARTIAL="$CP_PARTIAL"
  wte_scope_out "$1" "${base:-}" || { _cpd_baseline_fail "$WTE_ERR"; return 1; }
}
