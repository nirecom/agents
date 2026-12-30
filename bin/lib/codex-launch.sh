#!/usr/bin/env bash
# The only place that launches a codex review run, shared by every caller; source-only.
#   cxl_check                                             0 = codex may launch; 1 = a usage limit is in force
#   cxl_exec <secs> <prompt> <stdout> <stderr> <args...>  codex's exit code; 1 without a launch under a limit
# Results: CXL_CLASS (empty: no failure to classify), CXL_RESET_AT, CXL_TEXT (usage limit only), CXL_LAUNCHED (0|1).
# Never call either inside $(...): the subshell would lose the results.
_CXL_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
CXL_CLASS="" CXL_RESET_AT="" CXL_TEXT="" CXL_LAUNCHED=0

_cxl_clear() {
  CXL_CLASS="" CXL_RESET_AT="" CXL_TEXT="" CXL_LAUNCHED=0
}

# _cxl_native <path> — a form that native Windows node opens too.
_cxl_native() {
  if command -v cygpath > /dev/null 2>&1; then
    cygpath -m "$1"
  else
    printf '%s\n' "$1"
  fi
}

# _cxl_read <cli output> — sets the results from key=value lines; leaves the state in _CXL_STATE.
_cxl_read() {
  local line
  _CXL_STATE=""
  while IFS= read -r line; do
    line="${line%$'\r'}"
    case "$line" in
      state=*) _CXL_STATE="${line#state=}" ;;
      class=*) CXL_CLASS="${line#class=}" ;;
      reset_at=*) CXL_RESET_AT="${line#reset_at=}" ;;
      text=*) CXL_TEXT="${line#text=}" ;;
    esac
  done <<< "$1"
}

# An unreadable state never blocks: codex itself then reports the limit.
cxl_check() {
  local out
  _cxl_clear
  out="$(node "$(_cxl_native "$_CXL_DIR/codex-launch/cli.js")" check 2> /dev/null)" || out=""
  _cxl_read "$out"
  if [[ "$_CXL_STATE" == limited && -n "$CXL_TEXT" ]]; then
    CXL_CLASS="usage-limit"
    return 1
  fi
  _cxl_clear
  return 0
}

cxl_exec() {
  local secs="$1" prompt="$2" stdout="$3" stderr="$4" rc=0 out
  shift 4
  if ! cxl_check; then
    : > "$stdout"
    : > "$stderr"
    return 1
  fi
  CXL_LAUNCHED=1
  bash "$_CXL_DIR/../run-with-timeout.sh" "$secs" codex exec "$@" - < "$prompt" > "$stdout" 2> "$stderr" || rc=$?
  case "$rc" in
    0 | 124 | 127) return "$rc" ;;
  esac
  out="$(node "$(_cxl_native "$_CXL_DIR/codex-launch/cli.js")" classify "$(_cxl_native "$prompt")" "$(_cxl_native "$stderr")" 2> /dev/null)" || out=""
  _cxl_read "$out"
  CXL_CLASS="${CXL_CLASS:-unclassified}"
  return "$rc"
}
