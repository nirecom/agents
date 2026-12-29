#!/usr/bin/env bash
# shellcheck disable=SC2034  # the WTE_* globals are read by the sourcing script
# bin/lib/review-baseline/worktree-entries.sh — SSOT of the working-tree side of a reviewed version
# (#2929 Steps 2/12): which paths are withheld, what changed since a recorded tree (merge-incoming
# left out), and the diff / scope-out of those paths. Sourced by review-code-codex; run as a CLI by
# review-baseline (changed, diff). The caller sets WTE_ROOT (repository top level); wte_withheld needs
# codex_core_credential_shaped_path (lib/codex-core.sh).
# CLI: worktree-entries.sh changed|diff <repo> <tree> <head> <base-state|auto>; changed prints NUL-ended paths
# Status: 0 ok, 1 git failure, 2 unusable baseline (unreadable tree or unhashable path).

_WTE_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
WTE_ROOT="${WTE_ROOT:-}"
WTE_TREE=""
WTE_ERR=""
WTE_CHUNK=""
WTE_PARTIAL=""
WTE_NAMES=()
WTE_PATHS=()
WTE_KINDS=()
WTE_INCOMING=()
WTE_ADOPTED=()
WTE_DROPPED=()
WTE_WITHHELD=()
# path -> the wte_entry of the version this round shows (wte_pin)
declare -gA WTE_SENT=()

# wte_withheld <untracked 0|1> <path> — content is never disclosed: a credential-shaped path, an
# untracked symlink (its target may sit outside the repository) or an untracked nested repository.
wte_withheld() {
  [[ "$1" == 1 && ( -L "$WTE_ROOT/$2" || "$2" == */ ) ]] && return 0
  codex_core_credential_shaped_path "$2"
}

_wte_read() { # <NUL-delimited file> ; fills WTE_NAMES
  WTE_NAMES=()
  local p
  while IFS= read -r -d '' p; do
    [[ -n "$p" ]] && WTE_NAMES+=("$p")
  done < "$1"
}

_wte_has() { # <needle> [haystack...]
  local needle="$1" x
  shift
  for x in "$@"; do
    [[ "$x" == "$needle" ]] && return 0
  done
  return 1
}

# wte_hash <path> [-w] — the blob of <path> as git would add it; a symlink hashes its target text.
wte_hash() {
  local p="$1" w="${2:-}" link
  if [[ -L "$WTE_ROOT/$p" ]]; then
    link="$(readlink "$WTE_ROOT/$p")" || return 1
    printf '%s' "$link" | git -C "$WTE_ROOT" hash-object ${w:+"$w"} --stdin
  else
    git -C "$WTE_ROOT" hash-object ${w:+"$w"} -- "$p"
  fi
}

# wte_entry <path> [-w] — "<oid>\t<mode>" of the working-tree content, or "-" for a deleted path.
wte_entry() {
  local p="$1" w="${2:-}" oid mode="100644" idx
  idx="$(git -C "$WTE_ROOT" --literal-pathspecs ls-files -s -- "$p" 2>/dev/null)" || idx=""
  if [[ -L "$WTE_ROOT/$p" ]]; then
    mode="120000"
  elif [[ -d "$WTE_ROOT/$p" ]]; then
    if [[ "${idx:0:6}" != "160000" ]]; then printf -- '-'; return 0; fi
    oid="${idx#* }"
    printf '%s\t160000' "${oid%% *}"
    return 0
  elif [[ ! -e "$WTE_ROOT/$p" ]]; then
    printf -- '-'
    return 0
  elif [[ "$(git -C "$WTE_ROOT" config --bool core.filemode 2>/dev/null)" == "true" && -n "$idx" ]]; then
    [[ -x "$WTE_ROOT/$p" ]] && mode="100755"
  elif [[ "${idx:0:6}" == "100755" ]]; then
    mode="100755"
  fi
  oid="$(wte_hash "$p" "$w")" || return 1
  [[ "$oid" =~ ^[0-9a-f]{40,64}$ ]] || return 1
  printf '%s\t%s' "$oid" "$mode"
}

# wte_recorded <path> — "<oid>\t<mode>" of <path> in WTE_TREE, or "-".
wte_recorded() {
  local line mode oid
  line="$(git -C "$WTE_ROOT" --literal-pathspecs ls-tree "$WTE_TREE" -- "$1" 2>/dev/null)" || line=""
  if [[ -z "$line" || "$line" == "040000 "* ]]; then printf -- '-'; return 0; fi
  mode="${line%% *}"
  oid="${line%%$'\t'*}"
  printf '%s\t%s' "${oid##* }" "$mode"
}

# _wte_unindexed <path> — the index has no entry for <path>, so git diff reads it as deleted.
_wte_unindexed() { [[ -z "$(git -C "$WTE_ROOT" --literal-pathspecs ls-files -- "$1" 2>/dev/null)" ]]; }

# wte_pin <kind> <path> — keep the version of <path> this round shows in WTE_SENT, for wte_scope_out. Call it
# before the diff is taken: a later edit is then missing from the record and is sent again, never lost.
# Without an untracked kind an unindexed path is shown as a deletion, whatever the disk holds.
wte_pin() {
  local e="-"
  if [[ "$1" == *untracked ]] || ! _wte_unindexed "$2"; then
    e="$(wte_entry "$2" -w)" || { WTE_ERR="git hash-object failed for a reviewed path"; return 2; }
  fi
  WTE_SENT["$2"]="$e"
}

# wte_changed <tree> <head> <untracked-nul-file> <workdir> — the paths whose working-tree version
# differs from <tree>, merge-incoming since <head> left out, into WTE_PATHS / WTE_KINDS
# (delta|delta-untracked). Untracked paths count only when the untracked file names them. A recorded path that
# is now untracked and ignored counts as deleted; its content is never sent.
wte_changed() {
  local head="$2" wd="$4" p kind cur rc
  local -a tracked=() unt=()
  local -A seen=()
  WTE_TREE="$1"
  WTE_PATHS=() WTE_KINDS=() WTE_INCOMING=() WTE_SENT=() WTE_ERR=""
  git -C "$WTE_ROOT" rev-parse -q --verify "${WTE_TREE}^{tree}" >/dev/null 2>&1 ||
    { WTE_ERR="the recorded tree ${WTE_TREE} cannot be read"; return 2; }
  git -C "$WTE_ROOT" -c core.quotePath=false diff --no-renames --name-only -z "$WTE_TREE" -- >"$wd/wte-delta" 2>"$wd/wte-err" ||
    { WTE_ERR="git diff against the recorded tree failed: $(tr '\n' ' ' <"$wd/wte-err")"; return 1; }
  _wte_read "$wd/wte-delta"; tracked=( ${WTE_NAMES[@]+"${WTE_NAMES[@]}"} )
  _wte_read "$3"; unt=( ${WTE_NAMES[@]+"${WTE_NAMES[@]}"} )
  for p in ${tracked[@]+"${tracked[@]}"} ${unt[@]+"${unt[@]}"}; do
    _wte_has "$p" ${WTE_PATHS[@]+"${WTE_PATHS[@]}"} && continue
    cur=""
    if _wte_has "$p" ${unt[@]+"${unt[@]}"}; then
      kind="delta-untracked"
    else
      kind="delta"
      if [[ -f "$WTE_ROOT/$p" || -L "$WTE_ROOT/$p" ]] && _wte_unindexed "$p"; then
        # Only exit 1 says "not ignored": the untracked listing is withheld, and the caller reports that.
        rc=0
        git -C "$WTE_ROOT" --literal-pathspecs check-ignore -q -- "$p" 2>/dev/null || rc=$?
        (( rc == 1 )) && continue
        cur="-"
      fi
    fi
    if [[ "$p" != */ ]]; then
      [[ -n "$cur" ]] || cur="$(wte_entry "$p")" || { WTE_ERR="git hash-object failed for a changed path"; return 2; }
      [[ "$cur" == "$(wte_recorded "$p")" ]] && continue
      seen["$p"]="$cur"
    fi
    WTE_PATHS+=("$p"); WTE_KINDS+=("$kind")
  done
  _wte_exclude_incoming "$head" "$wd"
}

# _wte_exclude_incoming <head> <workdir> — drop the paths brought in from main since <head>
# (hooks/lib/merge-incoming.js); a path edited again but not staged is the session's own change. The version left
# out is pinned before that check, and an edit since wte_changed listed it (its local `seen`) keeps the path in.
_wte_exclude_incoming() {
  local head="$1" wd="$2" js="$_WTE_DIR/../../../hooks/lib/merge-incoming.js" i p
  local -a kp=() kk=() found=() dirty=()
  [[ -n "$head" && ${#WTE_PATHS[@]} -gt 0 && -r "$js" ]] || return 0
  printf '%s\0' "${WTE_PATHS[@]}" | node -e '
    const [js, repo, since] = process.argv.slice(1);
    const paths = require("fs").readFileSync(0, "utf8").split("\0").filter(Boolean);
    const found = require(js).detectIncomingSince(repo, paths, { sinceHead: since }).paths;
    process.stdout.write([...found].map((p) => p + "\0").join(""));
  ' "$js" "$WTE_ROOT" "$head" >"$wd/wte-incoming" 2>/dev/null || return 0
  _wte_read "$wd/wte-incoming"; found=( ${WTE_NAMES[@]+"${WTE_NAMES[@]}"} )
  [[ ${#found[@]} -gt 0 ]] || return 0
  for p in "${found[@]}"; do
    wte_withheld 0 "$p" && continue
    wte_pin delta "$p" || return 2
  done
  git -C "$WTE_ROOT" -c core.quotePath=false diff --no-renames --name-only -z >"$wd/wte-dirty" 2>/dev/null || return 0
  _wte_read "$wd/wte-dirty"; dirty=( ${WTE_NAMES[@]+"${WTE_NAMES[@]}"} )
  for p in "${found[@]}"; do
    _wte_has "$p" ${dirty[@]+"${dirty[@]}"} && continue
    [[ "${WTE_SENT[$p]:-${seen[$p]:-}}" == "${seen[$p]:-}" ]] && WTE_INCOMING+=("$p")
  done
  for (( i = 0; i < ${#WTE_PATHS[@]}; i++ )); do
    _wte_has "${WTE_PATHS[$i]}" ${WTE_INCOMING[@]+"${WTE_INCOMING[@]}"} && continue
    kp+=("${WTE_PATHS[$i]}"); kk+=("${WTE_KINDS[$i]}")
  done
  WTE_PATHS=( ${kp[@]+"${kp[@]}"} )
  WTE_KINDS=( ${kk[@]+"${kk[@]}"} )
}

# wte_untracked_chunk <path> — the whole content of <path> as a new-file diff. --no-index exits 1
# both for "differs" and for a vanished file, so existence is checked first.
wte_untracked_chunk() {
  local rc=0
  WTE_CHUNK=""
  [[ -e "$WTE_ROOT/$1" ]] || return 1
  WTE_CHUNK=$(git -C "$WTE_ROOT" -c core.quotePath=false --literal-pathspecs diff --no-index -- /dev/null "$1" 2>/dev/null) || rc=$?
  (( rc <= 1 )) || { WTE_CHUNK=""; return 1; }
}

# wte_chunk <delta|delta-untracked> <path> — the diff of <path> from its WTE_TREE version.
wte_chunk() {
  local kind="$1" path="$2" old new head
  WTE_CHUNK=""
  if [[ "$kind" == "delta" ]]; then
    WTE_CHUNK=$(git -C "$WTE_ROOT" -c core.quotePath=false --literal-pathspecs diff --no-renames "$WTE_TREE" -- "$path" 2>/dev/null) || { WTE_CHUNK=""; return 1; }
    return 0
  fi
  old="$(wte_recorded "$path")"
  if [[ "$old" == "-" ]]; then wte_untracked_chunk "$path"; return; fi
  [[ -e "$WTE_ROOT/$path" || -L "$WTE_ROOT/$path" ]] || return 1
  new="$(wte_hash "$path" -w)" || { WTE_ERR="git hash-object failed for an untracked path"; return 2; }
  WTE_CHUNK=$(git -C "$WTE_ROOT" diff --no-renames "${old%%$'\t'*}" "$new" 2>/dev/null) || { WTE_CHUNK=""; return 1; }
  [[ -n "$WTE_CHUNK" ]] || return 0
  head="${WTE_CHUNK%%$'\n'@@*}"
  WTE_CHUNK="diff --git a/${path} b/${path}"$'\n'"--- a/${path}"$'\n'"+++ b/${path}${WTE_CHUNK:${#head}}"
}

# wte_scope_out <file> <base-tree> — one "<KIND>\t<path>[\t<oid>\t<mode>]" line per path of
# WTE_ADOPTED / WTE_DROPPED / WTE_WITHHELD / WTE_INCOMING plus the BASE_TREE / HEAD the record lands
# on. WTE_PARTIAL counts as dropped. A path holding a tab or newline is left out: it stays unrecorded.
# Each version is the one wte_pin kept, never the disk now. An INCOMING path is recorded at the version left out,
# so the next round does not send it.
wte_scope_out() {
  local f="$1" p e head kind
  head="$(git -C "$WTE_ROOT" rev-parse -q --verify HEAD 2>/dev/null)" || head=""
  printf 'BASE_TREE\t%s\nHEAD\t%s\n' "$2" "$head" >"$f" 2>/dev/null ||
    { WTE_ERR="the scope-out ${f} cannot be written"; return 2; }
  for kind in ADOPTED INCOMING; do
    local -a list=()
    if [[ "$kind" == "ADOPTED" ]]; then list=( ${WTE_ADOPTED[@]+"${WTE_ADOPTED[@]}"} )
    else list=( ${WTE_INCOMING[@]+"${WTE_INCOMING[@]}"} ); fi
    for p in ${list[@]+"${list[@]}"}; do
      [[ "$p" == *$'\t'* || "$p" == *$'\n'* ]] && continue
      if [[ "$p" == "$WTE_PARTIAL" ]]; then printf 'DROPPED\t%s\n' "$p" >>"$f"; continue; fi
      [[ "$kind" == "INCOMING" ]] && wte_withheld 0 "$p" && continue
      e="${WTE_SENT[$p]:-}"
      [[ -n "$e" ]] || { WTE_ERR="no version was kept for a reviewed path"; return 2; }
      printf '%s\t%s\t%s\n' "$kind" "$p" "$e" >>"$f"
    done
  done
  for p in ${WTE_DROPPED[@]+"${WTE_DROPPED[@]}"}; do
    [[ "$p" == *$'\t'* || "$p" == *$'\n'* ]] || printf 'DROPPED\t%s\n' "$p" >>"$f"
  done
  for p in ${WTE_WITHHELD[@]+"${WTE_WITHHELD[@]}"}; do
    [[ "$p" == *$'\t'* || "$p" == *$'\n'* ]] || printf 'WITHHELD\t%s\n' "$p" >>"$f"
  done
}

wte_main() { # <mode> <repo> <tree> <head> <state>
  local mode="$1" tree="$3" head="$4" state="$5"
  local wd base="" key val rmb text="" hidden=0 i rc
  # shellcheck source=../codex-core.sh
  source "$_WTE_DIR/../codex-core.sh"
  # shellcheck source=../review-code-codex/format-paths.sh
  source "$_WTE_DIR/../review-code-codex/format-paths.sh"
  WTE_ROOT="$(git -C "${2:?}" rev-parse --show-toplevel 2>/dev/null)" || { echo "worktree-entries: no repository at $2" >&2; return 2; }
  if [[ "$state" == "auto" || -z "$state" || -z "$tree" ]]; then
    rmb="$_WTE_DIR/../../resolve-merge-base.sh"
    while IFS='=' read -r key val; do
      case "$key" in
        base) base="${val%$'\r'}" ;;
        state) [[ "$state" == "auto" || -z "$state" ]] && state="${val%$'\r'}" ;;
      esac
    done < <(cd "$WTE_ROOT" && bash "$rmb" --format kv 2>/dev/null)
    [[ "$state" == "auto" || -z "$state" ]] && state="UNRESOLVED"
  fi
  if [[ -z "$tree" ]]; then
    head=""
    [[ -n "$base" ]] && base="$(git -C "$WTE_ROOT" merge-base "$base" HEAD 2>/dev/null)"
    tree="$(git -C "$WTE_ROOT" rev-parse -q --verify "${base:-HEAD}^{tree}" 2>/dev/null)" ||
      tree="$(git -C "$WTE_ROOT" hash-object -t tree -w --stdin </dev/null)"
  fi
  wd="$(mktemp -d)" || return 1
  # shellcheck disable=SC2064  # the path is fixed now
  trap "rm -rf '$wd'" EXIT
  : >"$wd/untracked"
  case "$state" in
    RECORDED|RESOLVED)
      git -C "$WTE_ROOT" -c core.quotePath=false ls-files --others --exclude-standard -z >"$wd/untracked" ||
        { echo "worktree-entries: git ls-files failed" >&2; return 1; } ;;
    *) hidden=1 ;;
  esac
  rc=0
  wte_changed "$tree" "$head" "$wd/untracked" "$wd" || rc=$?
  (( rc == 0 )) || { echo "worktree-entries: $WTE_ERR" >&2; return "$rc"; }
  WTE_ADOPTED=() WTE_WITHHELD=() WTE_DROPPED=()
  for (( i = 0; i < ${#WTE_PATHS[@]}; i++ )); do
    if wte_withheld "$([[ "${WTE_KINDS[$i]}" == delta-untracked ]] && echo 1 || echo 0)" "${WTE_PATHS[$i]}"; then
      WTE_WITHHELD+=("${WTE_PATHS[$i]}")
      continue
    fi
    WTE_ADOPTED+=("${WTE_PATHS[$i]}")
    if [[ "$mode" == "changed" ]]; then
      printf '%s\0' "${WTE_PATHS[$i]}"
    else
      wte_chunk "${WTE_KINDS[$i]}" "${WTE_PATHS[$i]}" || { echo "worktree-entries: the diff of a changed path failed ${WTE_ERR}" >&2; return 1; }
      [[ -n "$WTE_CHUNK" ]] && text+="$WTE_CHUNK"$'\n'
    fi
  done
  [[ "$mode" == "diff" ]] || return 0
  [[ -n "$text" ]] || text="(no change to show)"$'\n'
  (( ${#WTE_WITHHELD[@]} > 0 )) &&
    text="Content not shown (credential-shaped path or untracked symlink), do not Read: $(cp_format_paths 20 "${WTE_WITHHELD[@]}")"$'\n\n'"$text"
  (( hidden )) && text="Untracked files are withheld under base state ${state}."$'\n\n'"$text"
  printf '%s' "$text"
}

if [[ "${BASH_SOURCE[0]}" == "$0" ]]; then
  set -uo pipefail
  [[ $# -ge 5 ]] || { echo "usage: worktree-entries.sh changed|diff <repo> <tree> <head> <state>" >&2; exit 64; }
  case "$1" in changed|diff) ;; *) echo "worktree-entries: unknown mode: $1" >&2; exit 64 ;; esac
  wte_main "$@"
  exit $?
fi
