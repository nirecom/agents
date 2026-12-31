#!/usr/bin/env bash
# Tests: bin/workflow/jev-judge
# Tags: TL2, bin, jev, two-stage, shared-lib, mock-server, scope:issue-specific, pwsh-not-required
# Shared scaffolding for the feature-2460-jev-judge* fragments: reuses the jev-shadow fixture
# helpers and mock Jev (echo mode answers whatever keys the request asks), adds the jev-judge
# CLI runner and the reads of a check, which go through _server.sh. Holds no cases of its own.
if [ "${BASH_SOURCE[0]}" = "$0" ]; then echo "_lib.sh: source only" >&2; exit 1; fi

if [ -n "${_FEAT2460_JJ_LIB_SOURCED:-}" ]; then
  return 0
fi
_FEAT2460_JJ_LIB_SOURCED=1

__JJ_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
. "$__JJ_CHECKOUT_ROOT/tests/hooks/feature-2460-jev-shadow/_lib.sh"
JJ_DIR="$__JJ_CHECKOUT_ROOT/tests/bin/feature-2460-jev-judge"
mock_start
. "$JJ_DIR/_server.sh"

JJ_PROBE="$REPO_N/tests/bin/feature-2460-jev-judge/judge-probe.js"
JUDGE="$REPO_N/bin/workflow/jev-judge"
DERIVE="$REPO_N/bin/workflow/derive-complexity-level"
RECORD_CE="$REPO_N/bin/workflow/record-complexity-evaluation"
# A UUID-shaped session id every SID_RE accepts.
SID="11111111-2222-4333-8444-555555555555"

# need_mod <repo-relative path>: one FAIL line naming a not-yet-implemented target, else 0.
# Fragments call `need_mod <p> || return 0` so a missing module costs one clean failure.
need_mod() {
  if [ -e "$__JJ_CHECKOUT_ROOT/$1" ]; then return 0; fi
  fail "MODULE_MISSING: $1" "not implemented yet (expected red until the stage lands)"
  return 1
}

# pb <cmd> [args...]: one read-only command of judge-probe.js; stdout only.
pb() { srv_probe "$JJ_PROBE" "$REPO_N" "$@"; }

# jj_pins [VAR=value ...]: JJ_ENV for a launch with the session and Jev env pinned. Defaults:
# JEV=on, the sentinel key, JEV_BASE_URL=$MOCK_URL; VAR=__unset__ drops a default.
jj_pins() {
  local kv
  JJ_ENV=(-CLAUDE_CODE_SESSION_ID -CLAUDECODE -JEV_HTTP_TIMEOUT_MS -JEV_PENDING_TTL_MS
    "JEV=on" "TYPESAFE_API_KEY=$SENTINEL_KEY" "JEV_BASE_URL=${MOCK_URL:-http://127.0.0.1:1}")
  for kv in "$@"; do
    if [ "${kv#*=}" = "__unset__" ]; then JJ_ENV+=("-${kv%%=*}"); else JJ_ENV+=("$kv"); fi
  done
}

# jj <subcommand> [args...] [-- VAR=value ...]: run the CLI from the neutral cwd with the
# jj_pins env. Sets JJ_RC, $OUT, $ERR (stderr also appended to $ERR_ALL).
jj() {
  local -a cli=() extra=()
  local kv seen_sep=0
  for kv in "$@"; do
    if [ "$kv" = "--" ] && [ "$seen_sep" -eq 0 ]; then seen_sep=1; continue; fi
    if [ "$seen_sep" -eq 1 ]; then extra+=("$kv"); else cli+=("$kv"); fi
  done
  jj_pins "${extra[@]+"${extra[@]}"}"
  srv_spawn "$JUDGE" "${cli[@]+"${cli[@]}"}"
  JJ_RC=$SRV_RC
}

# live_pid: a pid that is alive for node's process.kill(pid, 0) (the Windows pid under MSYS).
live_pid() { if [ -r "/proc/$$/winpid" ]; then tr -d '\r\n' < "/proc/$$/winpid"; else echo "$$"; fi; }
# kv <KEY>: the value of the first KEY= line of the last jj stdout ("<none>" when absent).
kv() {
  local line
  if [ -f "$OUT" ]; then
    while IFS= read -r line || [ -n "$line" ]; do
      case "$line" in "$1="*) line="${line#*=}"; printf '%s' "${line//$'\r'/}"; return 0 ;; esac
    done < "$OUT"
  fi
  echo "<none>"
}
# file_lines <file>: its newline count (0 when absent).
file_lines() {
  local n=0 _line
  if [ -f "$1" ]; then while IFS= read -r _line; do n=$((n + 1)); done < "$1"; fi
  echo "$n"
}
out_lines() { file_lines "$OUT"; }
out_text() { local t; t="$(<"$OUT")"; [ -z "$t" ] || printf '%s\n' "${t//$'\r'/}"; }
# fallback_lines: every FALLBACK= line of the last stdout, comma-joined ("" when none), so a
# duplicate line or a second reason shows up instead of hiding behind kv's first match.
fallback_lines() {
  local line all=""
  while IFS= read -r line || [ -n "$line" ]; do
    case "$line" in FALLBACK=*) all="$all${all:+,}${line//$'\r'/}" ;; esac
  done < "$OUT"
  printf '%s\n' "$all"
}
# keyset <csv>: lowercase, '-' -> '_', sorted, comma-joined (spelling-neutral key comparison).
keyset() { srv keyset "$1"; printf '%s' "$SRV_TEXT"; }

# jj_fx <name> [issue-body]: fresh fixture with a full intent and context.md for $SID.
jj_fx() {
  fx_new "$1"
  local body="${2:-Short issue body: add a flag to the report CLI.}"
  printf '# Intent\n\nAdd a --json flag to the report command; no other change.\n' > "$FX/plans/$SID-intent.md"
  printf '# Context\n\n## Issue body\n\n%s\n' "$body" > "$FX/plans/$SID-context.md"
}
# mock_p <defaultP> [<key> <p> ...]: echo mode; each key is set under both spellings.
mock_p() {
  local d="$1" json=""
  shift
  while [ "$#" -ge 2 ]; do
    srv keyset "$1"
    json="$json\"$1\":$2,\"$SRV_TEXT\":$2,"
    shift 2
  done
  mock_mode "{\"echo\":true,\"defaultP\":$d,\"keyProbs\":{${json%,}}}"
}
# ctl <name>: the session control-dir path of <name> for $SID.
ctl() { pb control-path "$SID" "$1"; }
fixed_csv() {
  local f t; f="$(ctl "$1-signals.txt")"
  if [ -f "$f" ]; then t="$(<"$f")"; t="${t//$'\r'/}"; printf '%s' "${t//$'\n'/}"; else echo "<absent>"; fi
}
log_count() { file_lines "$LOG"; }
# lq <ticket> <expr>: evaluate <expr> over the decision log records of <ticket> (recs, r, all).
lq() { pb log-q "$(np "$LOG")" "$1" "$2"; }
# ticket_file <ticket>: the persisted cli-ticket for <ticket> under the Jev state dir.
ticket_file() { srv_find "$JEVDIR" file "^(?=.*pending).*/[^/]*$1[^/]*\$" first; }

# jj_query <stage> [point]: query for $SID; sets TICKET from stdout.
jj_query() {
  jj query --session "$SID" --point "${2:-complexity-judge}" --stage "$1" "${@:3}"
  TICKET="$(kv TICKET)"
}
# derive_level <args...>: derive-complexity-level's stdout as one '|'-joined line.
derive_level() { srv_node "$DERIVE" "$@" | paste -sd'|' -; }
# record_ce <csv>: record-complexity-evaluation's stdout for $SID.
record_ce() { srv_node "$RECORD_CE" --session "$SID" --signals "$1"; }
