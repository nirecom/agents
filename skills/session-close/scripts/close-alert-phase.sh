#!/usr/bin/env bash
# close-alert-phase.sh — settle the supervisor alert/audit phase once the Final Report was shown (#3382).
#
# Usage: close-alert-phase.sh <session-id> [worktree-notes-backup-path]
# Exits 3 and settles nothing while the report is missing or unshown; otherwise settle-alert-phase.sh decides.
set -euo pipefail

SCRIPTS_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SESSION_ID="${1:?session-id required}"

rc=0
status="$(node "$SCRIPTS_DIR/../../../bin/verbatim-display" status --session "$SESSION_ID" --kind final-report)" || rc=$?
if [[ "$rc" -eq 3 ]]; then
    echo "close-alert-phase: the Final Report is still owed (${status%%$'\n'*}); print its body as the last message and end the turn first." >&2
    exit 3
fi

exec bash "$SCRIPTS_DIR/settle-alert-phase.sh" "$@"
