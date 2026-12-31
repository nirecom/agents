#!/bin/bash
# bin/github-issues/close-not-planned.sh --type migrated|cancelled [--into M] N
#
# Apply status label, post a comment, and close issue N with --reason "not planned".
# --into M  required when --type migrated; prohibited when --type cancelled.
# Exit 0: success. 1: pre-condition failure or gh error. 3: M is refused as the target.
#
# enforce-issue-close.js (PreToolUse) sees only the Bash tool command head, not the
# `gh issue close` in here, so no ISSUE_CLOSE_SKILL=1 bypass is required.

set -euo pipefail

# shellcheck source=lib/not-planned-close.sh
source "$(dirname "${BASH_SOURCE[0]}")/lib/not-planned-close.sh"

TYPE=""
INTO=""
N=""

while [[ $# -gt 0 ]]; do
    case "$1" in
        --type) [[ $# -ge 2 ]] || { echo "$1 needs a value" >&2; exit 1; }; TYPE="$2"; shift 2 ;;
        --into) [[ $# -ge 2 ]] || { echo "$1 needs a value" >&2; exit 1; }; INTO="$2"; shift 2 ;;
        --)     shift; N="${1:?issue number required}"; shift ;;
        -*)     echo "Unknown flag: $1" >&2; exit 1 ;;
        *)      N="$1"; shift ;;
    esac
done

[[ -n "$N" ]] || { echo "Usage: close-not-planned.sh --type migrated|cancelled [--into M] N" >&2; exit 1; }
[[ "$TYPE" == "migrated" || "$TYPE" == "cancelled" ]] || { echo "Error: --type must be migrated or cancelled, got: $TYPE" >&2; exit 1; }

if [[ "$TYPE" == "migrated" ]]; then
    [[ -n "$INTO" ]] || { echo "Error: --into <M> is required for --type migrated" >&2; exit 1; }
else
    [[ -z "$INTO" ]] || { echo "Error: --into is not allowed for --type cancelled" >&2; exit 1; }
fi

npc_check "$TYPE" "$N" "$INTO" || exit $?
npc_write "$TYPE" "$N" "${INTO:--}" -
