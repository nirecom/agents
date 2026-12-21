# shellcheck shell=bash
# tests/lib/tl3-claude.sh — tl3_claude, the one door a TL3 bash test launches `claude -p` through (#3243).
# Source it after the test's fixture pins. Sourcing resolves the default model once through
# tests/lib/tl3-claude.js (TL3_MODEL, default haiku) and logs `tl3-claude: model=<m> source=<s>` on stderr.
# Usage: tl3_claude [--model <alias>] [--agent-model <name>] [--project-skill <name>]... [--timeout <secs>] -- <claude args...>
# Runs `claude --model <m> [--setting-sources project] <args>` under bin/run-with-timeout.sh (default 180 s)
# with the session / model env of the launching session removed. --project-skill copies the checkout's
# skills/<name> into the cwd's .claude/skills first. A disallowed --model or a skill that cannot be
# installed returns 2 unlaunched. Sets no shell options: the caller's stay as they are.

case "${BASH_SOURCE[0]}" in
  */*) _TL3_CLAUDE_LIB_DIR="${BASH_SOURCE[0]%/*}" ;;
  *) _TL3_CLAUDE_LIB_DIR="." ;;
esac
_TL3_CLAUDE_JS="$_TL3_CLAUDE_LIB_DIR/tl3-claude.js"
_TL3_CLAUDE_RWT="$_TL3_CLAUDE_LIB_DIR/../../bin/run-with-timeout.sh"
if command -v cygpath >/dev/null 2>&1; then _TL3_CLAUDE_JS="$(cygpath -m "$_TL3_CLAUDE_JS")"; fi

_tl3_claude_init() {
  local out line source=""
  out="$(node "$_TL3_CLAUDE_JS" --print-model)" || return 1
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

tl3_claude() {
  local model="$TL3_CLAUDE_DEFAULT_MODEL" secs=180 out a
  local -a pre skills=()
  while [ "$#" -gt 0 ]; do
    case "$1" in
      --model) [ "$#" -ge 2 ] || return 2; model="$2"; shift 2 ;;
      --agent-model)
        [ "$#" -ge 2 ] || return 2
        out="$(node "$_TL3_CLAUDE_JS" --agent-model "$2")" || return 2
        model="${out#model=}"; model="${model%$'\r'}"; shift 2 ;;
      --project-skill) [ "$#" -ge 2 ] || return 2; skills+=("$2"); shift 2 ;;
      --timeout) [[ "${2:-}" =~ ^[0-9]+$ ]] || return 2; secs="$2"; shift 2 ;;
      --) shift; break ;;
      *) printf 'tl3_claude: unknown option %s (put claude args after --)\n' "$1" >&2; return 2 ;;
    esac
  done
  node "$_TL3_CLAUDE_JS" --check-model "$model" || return 2
  for a in ${skills[@]+"${skills[@]}"}; do
    node "$_TL3_CLAUDE_JS" --install-project-skill "$a" "$(cygpath -m "$PWD" 2>/dev/null || printf '%s' "$PWD")" || return 2
  done
  pre=(--model "$model" --setting-sources project)
  for a in "$@"; do
    if [ "$a" = "--setting-sources" ]; then pre=(--model "$model"); fi
  done
  bash "$_TL3_CLAUDE_RWT" "$secs" env -u CLAUDECODE -u CLAUDE_CODE_SESSION_ID -u CLAUDE_CODE_SUBAGENT_MODEL \
    -u CLAUDE_CODE_SUBAGENT_MODEL_FORCE -u ANTHROPIC_MODEL claude "${pre[@]}" "$@"
}

_tl3_claude_init || return 1
