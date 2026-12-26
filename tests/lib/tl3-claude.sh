# shellcheck shell=bash
# tests/lib/tl3-claude.sh — tl3_claude, the one door a TL3 bash test launches `claude -p` through (#3243, #3333).
# Source it after the test's fixture pins: it resolves the default model once and logs it on stderr. Sets no shell options.
# Usage: tl3_claude [--model <alias> | --agent-model <name>] [--timeout <secs>] [--pass-stdin] [what to add] -- <claude args...>
# claude starts with no tool, MCP server, skill or CLAUDE.md. Add only what the test needs: --tools <list> (--allowedTools adds none),
# --mcp-config <file>, --project-skill <name> (copies skills/<name> into the cwd, repeatable), --skills (no copy), --claude-md (project's).
# tl3-claude.js records the launch before the start and copies the transcript after the end; claude runs under
# bin/run-with-timeout.sh (default 180 s) with /dev/null as stdin unless --pass-stdin is given.
# Returns 2 = not launched, 120 = the transcript copy failed (claude's own code is on stderr), else the code of
# claude or of the timeout wrapper. A test that accepts a non-zero claude checks tl3_launch_failed <rc>.

case "${BASH_SOURCE[0]}" in
  */*) _TL3_CLAUDE_LIB_DIR="${BASH_SOURCE[0]%/*}" ;;
  *) _TL3_CLAUDE_LIB_DIR="." ;;
esac
_TL3_CLAUDE_JS="$_TL3_CLAUDE_LIB_DIR/tl3-claude.js"
_TL3_CLAUDE_RWT="$_TL3_CLAUDE_LIB_DIR/../../bin/run-with-timeout.sh"
if command -v cygpath >/dev/null 2>&1; then _TL3_CLAUDE_JS="$(cygpath -m "$_TL3_CLAUDE_JS")"; fi

_tl3_claude_init() {
  local out line source=""
  out="$(node "$_TL3_CLAUDE_JS" --print-model </dev/null)" || return 1
  TL3_CLAUDE_DEFAULT_MODEL=""
  while IFS= read -r line; do
    line="${line%$'\r'}"
    case "$line" in
      model=*) TL3_CLAUDE_DEFAULT_MODEL="${line#model=}" ;;
      source=*) source="${line#source=}" ;;
    esac
  done <<<"$out"
  [ -n "$TL3_CLAUDE_DEFAULT_MODEL" ] || return 1
  printf 'tl3-claude: model=%s source=%s\n' "$TL3_CLAUDE_DEFAULT_MODEL" "$source" >&2
}

# tl3_launch_failed <rc> — true when the helper or the start itself failed, not claude.
tl3_launch_failed() {
  case "${1:-}" in 2 | 120 | 126 | 127) return 0 ;; *) return 1 ;; esac
}

tl3_claude() {
  local secs=180 pass_stdin="" out line sid="" rc=0
  local -a opts=(--model "$TL3_CLAUDE_DEFAULT_MODEL") pre=() child_env=()
  while [ "$#" -gt 0 ]; do
    case "$1" in
      --model | --agent-model | --project-skill | --tools | --mcp-config) [ "$#" -ge 2 ] || return 2; opts+=("$1" "$2"); shift 2 ;;
      --skills | --claude-md) opts+=("$1"); shift ;;
      --timeout) [[ "${2:-}" =~ ^[0-9]+$ ]] || return 2; secs="$2"; shift 2 ;;
      --pass-stdin) pass_stdin=1; shift ;;
      --) shift; break ;;
      *) printf 'tl3_claude: unknown option %s (put claude args after --)\n' "$1" >&2; return 2 ;;
    esac
  done
  out="$(node "$_TL3_CLAUDE_JS" --before-launch "${BASH_SOURCE[1]:-$0}" "${opts[@]}" -- "$@" </dev/null)" || return 2
  while IFS= read -r line; do
    line="${line%$'\r'}"
    case "$line" in
      session=*) sid="${line#session=}" ;;
      unset=*) child_env+=(-u "${line#unset=}") ;;
      env=*) child_env+=("${line#env=}") ;;
      arg=*) pre+=("${line#arg=}") ;;
    esac
  done <<<"$out"
  [ -n "$sid" ] || return 2
  set -- bash "$_TL3_CLAUDE_RWT" "$secs" env "${child_env[@]}" claude "${pre[@]}" "$@"
  if [ -n "$pass_stdin" ]; then "$@" || rc=$?; else "$@" </dev/null || rc=$?; fi
  if ! node "$_TL3_CLAUDE_JS" --after-launch "$sid" </dev/null; then
    printf 'tl3_claude: claude itself exited %s\n' "$rc" >&2
    return 120
  fi
  return "$rc"
}

_tl3_claude_init || return 1
