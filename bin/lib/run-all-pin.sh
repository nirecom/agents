# shellcheck shell=bash
# bin/lib/run-all-pin.sh — the test debt ledger pins of run-all's report layer (#2488); source only.
# rar_pin_load <ledger> <node>    the node's pinned xfail rows into _RAR_PIN_P/_RAR_PIN_C (one node fork;
#                                 none for an absent or header-only ledger). A malformed ledger or a
#                                 missing node warns on stderr and pins nothing.
# _rar_pinned <path> <case>       0 when (path, case) is pinned; case "(file)" is the file pin.
# _rar_pin_cases_cover <path> <resultdir>
#                                 0 when the unit's case records pin it: one FAIL case or more, every one
#                                 pinned, and no failure outside a case in fail-details.tsv.
# Contract: docs/architecture/claude-code/test-result-contract.md.

case "${BASH_SOURCE[0]}" in
  */*) _RAR_PIN_DIR="${BASH_SOURCE[0]%/*}" ;;
  *) _RAR_PIN_DIR=. ;;
esac
_RAR_PIN_P=()
_RAR_PIN_C=()

# RUN_ALL_PIN_BASE=<sha> (set by the /run-tests gate) reads the ledger as committed at that merge base, so
# a row the branch adds pins nothing before merge; "none" pins nothing. Unset here: tests never inherit it.
rar_pin_load() {
  local base="${RUN_ALL_PIN_BASE-}" tmp="" rc=0
  unset RUN_ALL_PIN_BASE
  _RAR_PIN_P=() _RAR_PIN_C=()
  if [ -n "$base" ]; then
    case "$base" in
      none) echo "[run-all] test debt ledger: no merge base; no ledger pins applied" >&2; return 0 ;;
      *[!0-9a-f]* | '') echo "[run-all] test debt ledger: RUN_ALL_PIN_BASE is not a commit id; no ledger pins applied" >&2; return 0 ;;
    esac
    tmp="$(mktemp)" || return 0
    # git show <rev>:./<name> resolves the name relative to -C's directory, so no repo-relative path is built here.
    # No ledger at the base pins nothing.
    if git -C "${1%/*}" show "$base:./${1##*/}" >"$tmp" 2>/dev/null; then _rar_pin_load_file "$tmp" "$2" || rc=$?; fi
    rm -f "$tmp"
    return "$rc"
  fi
  _rar_pin_load_file "$1" "$2"
}

_rar_pin_load_file() {
  local led="$1" node="$2" line out p c rows=0
  [ -f "$led" ] || return 0
  # A header-only ledger (what a repo ships) pins nothing and needs no node.
  while IFS= read -r line || [ -n "$line" ]; do
    line="${line%$'\r'}"
    [ -n "$line" ] || continue
    rows=$((rows + 1))
    [ "$rows" -eq 1 ] && [ "$line" = '# test-debt-ledger v1' ] && continue
    break
  done <"$led"
  [ "$rows" -le 1 ] && [ "$line" = '# test-debt-ledger v1' ] && return 0
  if ! command -v node >/dev/null 2>&1; then
    echo "[run-all] test debt ledger $led: node not found; no ledger pins applied" >&2
    return 0
  fi
  if ! out="$(node "$_RAR_PIN_DIR/test-debt-ledger.js" pins "$led" "$node")"; then
    echo "[run-all] test debt ledger $led is malformed; no ledger pins applied" >&2
    return 0
  fi
  while IFS=$'\t' read -r p c; do
    c="${c%$'\r'}"
    [ -n "$p" ] && [ -n "$c" ] || continue
    _RAR_PIN_P+=("$p")
    _RAR_PIN_C+=("$c")
  done <<<"$out"
  return 0
}

# The ledger keys a checkout-relative tests/... path, but run-all reports the path as it was given:
# ./tests/x.sh, or "$TARGET_ROOT/tests/x.sh" under --all and a no-argument run. Only the key is
# normalized; the reported path is untouched. Builtins only: this runs once per unit and case line.
_rar_pin_key() {
  local p="$1" root="${TARGET_ROOT:-}"
  while [ "${p#./}" != "$p" ]; do p="${p#./}"; done
  if [ -n "$root" ]; then
    root="${root%/}/"
    [ "${p#"$root"}" != "$p" ] && p="${p#"$root"}"
  fi
  _RAR_PIN_KEY="$p"
}

_rar_pinned() {
  local i
  [ "${#_RAR_PIN_P[@]}" -gt 0 ] || return 1
  _rar_pin_key "$1"
  for ((i = 0; i < ${#_RAR_PIN_P[@]}; i++)); do
    [ "${_RAR_PIN_P[i]}" = "$_RAR_PIN_KEY" ] && [ "${_RAR_PIN_C[i]}" = "$2" ] && return 0
  done
  return 1
}

_rar_pin_cases_cover() {
  local i st nf=0 seq cname rest f="$2/fail-details.tsv"
  _rar_case_read "$2/cases.tsv"
  for ((i = 0; i < ${#_RAR_CS_SEQ[@]}; i++)); do
    st="${_RAR_CS_ST[i]}"
    case "$st" in FAIL | OPEN) ;; *) continue ;; esac
    nf=$((nf + 1))
    _rar_pinned "$1" "${_RAR_CS_NAME[i]}" || return 1
  done
  [ "$nf" -gt 0 ] || return 1
  if [ -s "$f" ]; then
    while IFS=$'\t' read -r seq cname rest || [ -n "$seq" ]; do
      [ "${seq%$'\r'}" = 0 ] && [ "${cname%$'\r'}" = - ] && return 1
    done <"$f"
  fi
  return 0
}
