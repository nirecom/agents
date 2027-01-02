#!/usr/bin/env bash
# settle-alert-phase.sh — settle the supervisor alert/audit phase at session close.
#
# Usage: settle-alert-phase.sh <session-id> [worktree-notes-backup-path]
# Called by close-alert-phase.sh and bin/session-close-complete.js; running it twice gives the same result.
# Advisory: always exits 0; a refused writer call is reported, never hidden (#2766).
set -euo pipefail

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
SESSION_ID="${1:?session-id required}"
NOTES_BACKUP="${2-}"

# run_or_report <label> <cmd...> — run cmd; on a non-zero exit say so on stderr and file one report.
run_or_report() {
    local label="$1" rc=0
    shift
    "$@" || rc=$?
    if [[ "$rc" -ne 0 ]]; then
        echo "settle-alert-phase: $label refused (exit $rc)" >&2
        node "$SCRIPT_CHECKOUT_ROOT/bin/supervisor-report" --categories workflow --severity warning \
            --detail "$label refused at session close" --reporter session-close || true
    fi
    return 0
}

run_or_report "alert close" node "$SCRIPT_CHECKOUT_ROOT/bin/supervisor-write-alert" \
    --session-id "$SESSION_ID" --set-alert-phase closed

# The work of this session ran under every ancestor's id too (#3197).
ANCESTORS="$(node -e 'const [root, sid] = process.argv.slice(1);
const { readState } = require(root + "/hooks/workflow-state/state-io");
const { stateAncestors } = require(root + "/hooks/workflow-state/state-ancestry");
process.stdout.write(stateAncestors(readState(sid)).filter((v) => v !== sid).join("\n"));' \
    "$SCRIPT_CHECKOUT_ROOT" "$SESSION_ID" 2>/dev/null || true)"
close_worktree_session() {
    run_or_report "worktree-session alert close" node "$SCRIPT_CHECKOUT_ROOT/bin/supervisor-write-alert" \
        --session-id "$1" --set-alert-phase closed --clear-alert-armed-at
}
while IFS= read -r ancestor; do
    [[ -z "$ancestor" ]] || close_worktree_session "$ancestor"
done <<< "$ANCESTORS"

# A notes backup that names no ancestor still names the session the WORKTREE recorded.
WSID=""
if [[ -n "$NOTES_BACKUP" && -f "$NOTES_BACKUP" ]]; then
    WSID="$(awk '/^Session-ID:/{sub(/^Session-ID:[[:space:]]*/,""); sub(/\r/,""); print; exit}' \
        "$NOTES_BACKUP" 2>/dev/null || true)"
fi
if [[ -n "$WSID" && "$WSID" != "$SESSION_ID" && $'\n'"$ANCESTORS"$'\n' != *$'\n'"$WSID"$'\n'* ]]; then
    close_worktree_session "$WSID"
fi

run_or_report "audit clear" node "$SCRIPT_CHECKOUT_ROOT/bin/supervisor-write-audit" \
    --clear-audit-phase --session-id "$SESSION_ID"

exit 0
