#!/usr/bin/env bash
# bin/github-issues/recurrence.sh — reports that a known defect came back, and counts the sessions
# that hit it (#3290). One marked comment per session; every generation of a session counts as one.
#   report --issue N [--repo OWNER/REPO] [--session SID] --text-file F
#     prints RECURRENCE=posted|already-reported SESSION=<first_session_id> COUNT=<n>
#   count --issue N [--repo OWNER/REPO]   prints COUNT=<n>
# --session is the session that hit the defect; a PM session must name it.
# Exit: 0 done; 1 a read, a write or a guard failed; 2 usage error.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=../lib/gh-outbound-guard.sh
source "$SCRIPT_DIR/../lib/gh-outbound-guard.sh"
# shellcheck source=../lib/gh-user-block-guard.sh
source "$SCRIPT_DIR/../lib/gh-user-block-guard.sh"
# shellcheck source=../lib/native-path.sh
source "$SCRIPT_DIR/../lib/native-path.sh"

MARKER="<!-- recurrence-report:"

usage_error() {
  printf 'Error: %s\n' "$1" >&2
  echo "Usage: recurrence.sh report --issue N [--repo OWNER/REPO] [--session SID] --text-file F | count --issue N [--repo OWNER/REPO]" >&2
  exit 2
}

fail() {
  printf 'Error: %s\n' "$1" >&2
  exit 1
}

# first_session [SID] — the first generation of SID, or of the calling session.
first_session() {
  node -e '
const [hooks, named] = process.argv.slice(1);
const { isValidSid, resolveFirstSid } = require(`${hooks}/workflow-state/state-ancestry`);
const { resolveSessionId } = require(`${hooks}/workflow-state/session-id`);
const stop = (message) => { console.error(`Error: ${message}`); process.exit(2); };
const sid = named || resolveSessionId();
if (!isValidSid(sid)) stop("no valid session id: pass --session <sid>");
if (!named && require(`${hooks}/pm-session/schema`).hasPmMark(require(`${hooks}/workflow-state/state-io`).readState(sid))) {
  stop("a PM session must name the session that hit the defect: --session <sid>");
}
const base = (id) => resolveFirstSid(id).replace(/-p\d+$/, "");
process.stdout.write(base(base(sid)));
' "$(native_path "$SCRIPT_DIR/../../hooks")" "${1:-}"
}

# reported_sessions — one line per session that a collaborator reported on the issue.
reported_sessions() {
  local rows
  rows="$(MSYS_NO_PATHCONV=1 gh api "repos/{owner}/{repo}/issues/$ISSUE/comments?per_page=100" --paginate --jq \
    '.[] | select(.author_association | IN("OWNER", "MEMBER", "COLLABORATOR")) | (.body // "") | split("\n")[] | select(startswith("<!-- recurrence-report: "))')" || return 1
  tr -d '\r' <<<"$rows" | sed -nE 's/^<!-- recurrence-report: session=([A-Za-z0-9_-]+) -->$/\1/p' | sort -u
}

count_lines() {
  grep -c . <<<"$1" || true
}

COMMAND="${1:-}"
[[ "$COMMAND" == report || "$COMMAND" == count ]] || usage_error "the command must be report or count, got: ${COMMAND:--}"
shift

ISSUE=""
SESSION=""
TEXT_FILE=""
while [[ $# -gt 0 ]]; do
  case "$COMMAND $1" in
    "$COMMAND --issue" | "$COMMAND --repo" | "report --session" | "report --text-file") ;;
    *) usage_error "unknown argument for $COMMAND: $1" ;;
  esac
  [[ -n "${2:-}" ]] || usage_error "$1 needs a value"
  case "$1" in
    --issue) ISSUE="$2" ;;
    --repo)
      [[ "$2" =~ ^[A-Za-z0-9._-]+/[A-Za-z0-9._-]+$ ]] || usage_error "--repo must be OWNER/REPO, got: $2"
      export GH_REPO="$2" ;;
    --session) SESSION="$2" ;;
    --text-file) TEXT_FILE="$2" ;;
  esac
  shift 2
done
[[ "$ISSUE" =~ ^[0-9]+$ ]] || usage_error "--issue must be a number, got: ${ISSUE:--}"

if [[ "$COMMAND" == count ]]; then
  sessions="$(reported_sessions)" || fail "the comments of #$ISSUE could not be read"
  printf 'COUNT=%s\n' "$(count_lines "$sessions")"
  exit 0
fi

[[ -n "$TEXT_FILE" ]] || usage_error "--text-file is required"
[[ -f "$TEXT_FILE" ]] || usage_error "no such text file: $TEXT_FILE"
text="$(<"$TEXT_FILE")"
text="${text%$'\r'}"
[[ -n "${text//[[:space:]]/}" ]] || usage_error "the text is empty"
[[ "$text" != *[$'\r\n']* ]] || usage_error "the text must be one line"
[[ "$text" != *"$MARKER"* ]] || usage_error "the text must not contain the report marker"
session_rc=0
FIRST_SESSION="$(first_session "$SESSION")" || session_rc=$?
[[ "$session_rc" -eq 0 ]] || exit "$session_rc"

sessions="$(reported_sessions)" || fail "the comments of #$ISSUE could not be read"
count="$(count_lines "$sessions")"
if grep -qxF -- "$FIRST_SESSION" <<<"$sessions"; then
  printf 'RECURRENCE=already-reported SESSION=%s COUNT=%s\n' "$FIRST_SESSION" "$count"
  exit 0
fi

BODY_FILE="$(mktemp)"
trap 'rm -f "$BODY_FILE"' EXIT
printf 'Recurrence: %s\n\n%s session=%s -->\n' "$text" "$MARKER" "$FIRST_SESSION" >"$BODY_FILE"

label="recurrence report on #$ISSUE"
guard_args=(--op comment-create --issue "$ISSUE" --new-body-file "$(native_path "$BODY_FILE")")
[[ -z "${GH_REPO:-}" ]] || guard_args+=(--repo "$GH_REPO")
gh_outbound_guard "$label" <"$BODY_FILE" || exit 1
gh_user_block_guard "$label" "${guard_args[@]}" || exit 1

MSYS_NO_PATHCONV=1 gh issue comment "$ISSUE" --body-file "$(native_path "$BODY_FILE")" >/dev/null || fail "the report could not be posted on #$ISSUE"
printf 'RECURRENCE=posted SESSION=%s COUNT=%s\n' "$FIRST_SESSION" "$(( count + 1 ))"
