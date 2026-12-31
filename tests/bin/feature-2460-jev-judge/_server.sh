#!/usr/bin/env bash
# Tests: bin/workflow/jev-judge
# Tags: TL2, bin, jev, two-stage, shared-lib, scope:issue-specific, pwsh-not-required
# Client side of probe-server.js, sourced by _lib.sh. A check used to launch one to three
# bash -> timeout -> node chains (about 0.2 s each on Windows) only to read a value; the server
# answers the same read in about 0.01 s and launches the code under test as a fresh node process.
# Requests go to fd 7 and replies come from fd 8, so a $( ) subshell can ask too. A background
# process must not: two askers would mix their replies.
if [ "${BASH_SOURCE[0]}" = "$0" ]; then echo "_server.sh: source only" >&2; exit 1; fi

TMPROOT_N="$(np "$TMPROOT")"
# np for a path inside the fixture root needs no cygpath launch.
np() {
  case "$1" in
    "$TMPROOT"|"$TMPROOT"/*) printf '%s\n' "$TMPROOT_N${1#"$TMPROOT"}" ;;
    [A-Za-z]:/*) printf '%s\n' "$1" ;;
    *) if command -v cygpath >/dev/null 2>&1; then cygpath -m "$1"; else printf '%s\n' "$1"; fi ;;
  esac
}

_SRV_JS="$REPO_N/tests/bin/feature-2460-jev-judge/probe-server.js"
_SRV_PID=""
_jev_cleanup() {
  exec 7>&- 8<&-
  if [ -n "$_SRV_PID" ]; then kill "$_SRV_PID" 2>/dev/null || true; fi
  if [ -n "$MOCK_PID" ]; then kill "$MOCK_PID" 2>/dev/null || true; fi
  rm -rf "$TMPROOT"
}
# Bash 4+ has coproc, and Windows node cannot open a fifo; bash 3.2 (macOS) has only the fifo.
if [ "${BASH_VERSINFO[0]}" -ge 4 ]; then
  eval 'coproc JJSRV { cd / && exec node "$_SRV_JS" 2>"$TMPROOT/server.err"; }'
  _SRV_PID="$JJSRV_PID"
  eval 'exec 7>&"${JJSRV[1]}" 8<&"${JJSRV[0]}"'
else
  mkfifo "$TMPROOT/srv.in" "$TMPROOT/srv.out"
  (cd / && exec node "$_SRV_JS" < "$TMPROOT/srv.in" > "$TMPROOT/srv.out" 2> "$TMPROOT/server.err") &
  _SRV_PID=$!
  exec 7> "$TMPROOT/srv.in" 8< "$TMPROOT/srv.out"
fi

# srv <op> [args...]: one request with the fixture dirs of this shell. Sets SRV_RC, SRV_TEXT.
srv() {
  local op="$1"; shift
  SRV_RC=125; SRV_TEXT="PROBE-SERVER-DEAD"
  printf '%s\0' "$(($# + 7))" "$op" "${AGENTS_STATE_DIR:-}" "$WORKFLOW_STATE_DIR" "$WORKFLOW_PLANS_DIR" \
    "${AGENTS_MAIN_ROOT:-}" "${CLAUDE_PROJECT_DIR:-}" "${CLAUDE_TRANSCRIPT_BASE_DIR:-}" "$@" 2>/dev/null >&7 || return 0
  IFS= read -r -t 90 -d '' SRV_RC <&8 || { SRV_RC=125; return 0; }
  IFS= read -r -t 90 -d '' SRV_TEXT <&8 || { SRV_RC=125; SRV_TEXT="PROBE-SERVER-DEAD"; }
}
srv_probe() { srv probe "$@"; printf '%s' "$SRV_TEXT"; return "$SRV_RC"; }
# srv_find <dir> <file|dir> <regex> [first]: matching paths in node form, one per line; nothing when none.
srv_find() {
  srv find "$(np "$1")" "$2" "$3"
  [ "${4:-}" != first ] || SRV_TEXT="${SRV_TEXT%%$'\n'*}"
  [ -z "$SRV_TEXT" ] || printf '%s\n' "$SRV_TEXT"
}
# srv_count <dir> <file|dir> <regex>: how many paths match.
srv_count() {
  local n=0 _p
  while IFS= read -r _p; do n=$((n + 1)); done < <(srv_find "$@")
  echo "$n"
}
srv_mtime() { srv mtime "$(np "$1")"; printf '%s' "$SRV_TEXT"; }
# srv_node <node args...>: stdout of a fresh node process run from the neutral cwd.
srv_node() {
  srv run "$(np "$FX/cwd")" - - - 30 0 "$@"
  printf '%s' "${SRV_TEXT//$'\r'/}"
  return "$SRV_RC"
}
# srv_spawn <node args...>: a fresh node process from the neutral cwd with the JJ_ENV edits;
# writes $OUT and $ERR, appends stderr to $ERR_ALL. A dead server ends the file as a failure,
# so a stale $OUT is never read as this launch's answer.
srv_spawn() {
  local n="$TMPROOT_N"
  srv run "$n${FX#"$TMPROOT"}/cwd" "$n${OUT#"$TMPROOT"}" "$n${ERR#"$TMPROOT"}" "$n${ERR_ALL#"$TMPROOT"}" 60 \
    "${#JJ_ENV[@]}" "${JJ_ENV[@]}" "$@"
  if [ "$SRV_RC" = 125 ]; then
    fail "probe server: the launch of ${1##*/} got no answer" "$SRV_TEXT"
    exit 1
  fi
}

# The read-only helpers.js commands are answered by the server; anything else is launched.
hq() {
  case "$1" in
    q|qa|broken|json-expr|json-get|mock-count|mock-q) srv_probe "$HELPERS" "$@" ;;
    *) run_with_timeout 30 node "$HELPERS" "$@" 2>/dev/null ;;
  esac
}

# Every fixture repo is a copy of one template, made once.
harness_git_init "$TMPROOT/template"
_TEMPLATE_N="$TMPROOT_N/template"
# fx_new <name>: the jev-shadow fx_new without its per-fixture git and cygpath launches.
fx_new() {
  local n="$TMPROOT_N/fx-$1"
  FX="$TMPROOT/fx-$1"
  srv fixture "$n" "$_TEMPLATE_N"
  if [ "$SRV_RC" != 0 ]; then fail "fixture $1 could not be made" "$SRV_TEXT"; exit 1; fi
  export AGENTS_STATE_DIR="$n/state" WORKFLOW_STATE_DIR="$n/wf" WORKFLOW_PLANS_DIR="$n/plans"
  export AGENTS_MAIN_ROOT="$n/cfg" CLAUDE_PROJECT_DIR="$n/proj" CLAUDE_TRANSCRIPT_BASE_DIR="$n/transcripts"
  LOG="$FX/state/logs/jev-decisions.jsonl"
  JEVDIR="$FX/state/jev"
  OUT="$FX/io/out.txt"; ERR="$FX/io/err.txt"; ERR_ALL="$FX/io/err-all.txt"
  : > "$ERR_ALL"
}
