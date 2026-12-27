#!/usr/bin/env bash
# shellcheck disable=SC2034,SC2154  # the CP_* globals are read by the entrypoint; wd and err are the caller's
# bin/lib/review-code-codex/priority-collect.sh — the changed paths of bin/review-code-codex and the diff
# of each (sourced, not executed). Reads REPO_ROOT, BASE and BASE_STATE from the entrypoint and calls
# lib/codex-core.sh, which the entrypoint sources first; fills the CP_* globals below. The caller is
# rg_chunks_code (../review-groups/chunks.sh): with a BASELINE_TREE it lists the paths through the delta
# mode of priority-delta.sh instead (#2929).

CP_TOTAL=0
CP_ADOPTED=()
CP_DROPPED=()
CP_FALLBACK=0
CP_UNTRACKED=0
CP_UNTRACKED_WITHHELD=0
CP_WITHHELD=()
CP_ERR=""
CP_CHUNK=""
CP_MB=""
# The commit the review started on: a commit made while codex runs must not move the recorded base.
CP_HEAD="HEAD"
CP_NAMES=()

_cp_read_names() { # <NUL-delimited file> ; fills CP_NAMES
  CP_NAMES=()
  local p
  while IFS= read -r -d '' p; do
    [[ -n "$p" ]] && CP_NAMES+=("$p")
  done < "$1"
}

_cp_contains() { # <needle> [haystack...]
  local needle="$1"; shift
  local x
  for x in "$@"; do
    [[ "$x" == "$needle" ]] && return 0
  done
  return 1
}

# A withheld path (rule: wte_withheld) is disclosed by name only. Succeeds when withheld.
_cp_withheld() { # <kind> <path>
  local untracked=0
  [[ "$1" == *untracked ]] && untracked=1
  wte_withheld "$untracked" "$2"
}

# The path is passed as an argv element, never interpolated into a command string.
# --no-renames throughout: with rename detection on, a pathspec-filtered diff resolves to the
# new path alone and its chunk reads as a plain addition, so the reviewer never learns which
# file the content came from. Turning detection off lists both sides as ordinary paths.
_cp_chunk() { # <kind> <path> ; sets CP_CHUNK, returns 1 on a real git failure
  local kind="$1" path="$2" rc=0 head_part=""
  CP_CHUNK=""
  case "$kind" in
    delta|delta-untracked) cpd_chunk "$kind" "$path"; return ;;
    committed)
      CP_CHUNK=$(git -C "$REPO_ROOT" -c core.quotePath=false --literal-pathspecs diff --no-renames "${CP_MB:?merge-base unset}" -- "$path" 2>/dev/null) || rc=$? ;;
    committed+untracked|uncommitted+untracked)
      # A commit-to-working-tree diff only sees index entries, so a tracked path recreated as
      # an untracked file reads as a bare deletion; its new content is appended as the untracked
      # chunk. This kind only exists when untracked files were enumerated (never while degraded).
      _cp_chunk "${kind%+untracked}" "$path" || return 1
      head_part="$CP_CHUNK"
      _cp_chunk untracked "$path" || return 1
      if [[ -n "$head_part" && -n "$CP_CHUNK" ]]; then
        CP_CHUNK="${head_part}"$'\n'"${CP_CHUNK}"
      else
        CP_CHUNK="${head_part}${CP_CHUNK}"
      fi
      return 0 ;;
    uncommitted)
      CP_CHUNK=$(git -C "$REPO_ROOT" -c core.quotePath=false --literal-pathspecs diff --no-renames "$CP_HEAD" -- "$path" 2>/dev/null) || rc=$? ;;
    untracked)
      # Withheld paths never get here: rg_chunks_code filters them out first.
      wte_untracked_chunk "$path" || rc=$?
      CP_CHUNK="$WTE_CHUNK" ;;
  esac
  if (( rc != 0 )); then
    CP_CHUNK=""
    return 1
  fi
  return 0
}

# shellcheck source=format-paths.sh
source "${BASH_SOURCE[0]%/*}/format-paths.sh" || return 1
# shellcheck source=../review-baseline/worktree-entries.sh
source "${BASH_SOURCE[0]%/*}/../review-baseline/worktree-entries.sh" || return 1

# _cp_list_untracked — $wd/untracked, or only the count under an untrusted base state.
_cp_list_untracked() {
  : >"$wd/untracked"
  # Untracked files are enumerated only under a trusted base state (RECORDED/RESOLVED); every
  # other state — degraded, omitted, or an invalid value normalised to UNKNOWN — withholds them
  # (fail-closed). Their content is arbitrary and unscanned, and with an unverified range it can
  # become most or all of the review target, so shipping its full text to an external LLM is an
  # information-leak risk. Committed chunks never carry untracked content (see _cp_chunk).
  # Under the other states only the COUNT is taken (CP_UNTRACKED_WITHHELD; -1 when even that
  # failed), so the caller never claims "no untracked files" for files it simply did not read.
  case "$BASE_STATE" in
    RECORDED|RESOLVED)
      CP_UNTRACKED=1
      if ! git -C "$REPO_ROOT" -c core.quotePath=false ls-files --others --exclude-standard -z >"$wd/untracked" 2>"$err"; then
        CP_ERR="git ls-files failed: $(tr '\n' ' ' <"$err")"
        return 1
      fi ;;
    *)
      if git -C "$REPO_ROOT" -c core.quotePath=false ls-files --others --exclude-standard -z >"$wd/untracked-withheld" 2>"$err"; then
        _cp_read_names "$wd/untracked-withheld"
        CP_UNTRACKED_WITHHELD=${#CP_NAMES[@]}
      else
        CP_UNTRACKED_WITHHELD=-1
      fi ;;
  esac
}

# _cp_enumerate_full — the merge-base ordering into the caller's ord_paths / ord_kinds / fallback.
_cp_enumerate_full() {
  local -a committed=() unc=() unt=()
  local p
  CP_HEAD="$(git -C "$REPO_ROOT" rev-parse -q --verify HEAD 2>/dev/null)" || CP_HEAD="HEAD"
  if ! git -C "$REPO_ROOT" -c core.quotePath=false diff --no-renames --name-only -z "${BASE}...${CP_HEAD}">"$wd/committed" 2>"$err"; then
    CP_ERR="git diff failed: $(tr '\n' ' ' <"$err")"
    return 1
  fi
  if ! git -C "$REPO_ROOT" -c core.quotePath=false diff --no-renames --name-only -z "$CP_HEAD" >"$wd/uncommitted" 2>"$err"; then
    CP_ERR="git diff HEAD failed: $(tr '\n' ' ' <"$err")"
    return 1
  fi
  _cp_list_untracked || return 1

  _cp_read_names "$wd/committed";   committed=( ${CP_NAMES[@]+"${CP_NAMES[@]}"} )
  _cp_read_names "$wd/uncommitted"; unc=( ${CP_NAMES[@]+"${CP_NAMES[@]}"} )
  _cp_read_names "$wd/untracked";   unt=( ${CP_NAMES[@]+"${CP_NAMES[@]}"} )

  if [[ ${#committed[@]} -gt 0 ]]; then
    # E24 (redefined; origin #1702): with a committed diff, the review target is the WORKING
    # TREE against merge-base(BASE, HEAD). Excluding uncommitted/untracked files left staged
    # fixes unreviewable, so a review loop could never confirm one. Anchoring on the merge-base
    # rather than BASE's tip keeps changes made only on BASE after the branch point out.
    if ! CP_MB=$(git -C "$REPO_ROOT" merge-base "$BASE" "$CP_HEAD" 2>"$err"); then
      CP_ERR="git merge-base failed: $(tr '\n' ' ' <"$err")"
      return 1
    fi
    # Four stable tiers, each path once: committed paths still being edited, uncommitted-only,
    # untracked-only, then the remaining committed paths. Deterministic for one tree.
    for p in "${committed[@]}"; do
      if _cp_contains "$p" ${unt[@]+"${unt[@]}"}; then
        ord_paths+=("$p"); ord_kinds+=("committed+untracked")
      elif _cp_contains "$p" ${unc[@]+"${unc[@]}"}; then
        ord_paths+=("$p"); ord_kinds+=("committed")
      fi
    done
    for p in ${unc[@]+"${unc[@]}"}; do
      _cp_contains "$p" "${committed[@]}" && continue
      if _cp_contains "$p" ${unt[@]+"${unt[@]}"}; then
        ord_paths+=("$p"); ord_kinds+=("uncommitted+untracked")
      else
        ord_paths+=("$p"); ord_kinds+=("uncommitted")
      fi
    done
    for p in ${unt[@]+"${unt[@]}"}; do
      _cp_contains "$p" "${committed[@]}" ${unc[@]+"${unc[@]}"} || { ord_paths+=("$p"); ord_kinds+=("untracked"); }
    done
    for p in "${committed[@]}"; do
      if ! _cp_contains "$p" ${unc[@]+"${unc[@]}"} ${unt[@]+"${unt[@]}"}; then
        ord_paths+=("$p"); ord_kinds+=("committed")
      fi
    done
  else
    # Same dedup as the committed branch: a path both uncommitted and untracked (git rm --cached,
    # then re-created) is counted and listed once.
    for p in ${unc[@]+"${unc[@]}"}; do
      if _cp_contains "$p" ${unt[@]+"${unt[@]}"}; then
        ord_paths+=("$p"); ord_kinds+=("uncommitted+untracked")
      else
        ord_paths+=("$p"); ord_kinds+=("uncommitted")
      fi
    done
    for p in ${unt[@]+"${unt[@]}"}; do
      _cp_contains "$p" ${unc[@]+"${unc[@]}"} || { ord_paths+=("$p"); ord_kinds+=("untracked"); }
    done
    fallback=1
  fi
}
