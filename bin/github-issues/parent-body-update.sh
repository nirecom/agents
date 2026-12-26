#!/bin/bash
# parent-body-update.sh <owner/repo> <N> [<approved parent number>]
#
# If issue <N> has a parent issue, flip `- [ ] #<N>` to `- [x] #<N>` in the
# parent's body. No-op when there is no parent. With an approved parent number, any other parent
# (or none) writes nothing and exits 1: the user approved a write to that parent only (#2708).
#
# Security: <N> is digits-only; PARENT_BODY is opaque text passed as one argv to
# `gh issue edit --body`; `\b` keeps `#42` from matching `#420`. A `<user>` diff stops the edit (#2940).
# Read-modify-write is not atomic (a concurrent parent edit is lost): accepted unless PROJECT_NFR
# states parallel sessions or several users; there, one writer can silently overwrite another's edit.

set -uo pipefail

. "$(dirname "${BASH_SOURCE[0]}")/lib/parent-number.sh"

if [ $# -lt 2 ]; then
    echo "Error: usage: parent-body-update.sh <owner/repo> <N> [<approved parent number>]" >&2
    exit 1
fi

REPO="$1"
N="$2"

if ! printf '%s' "$N" | grep -qE '^[0-9]+$'; then
    echo "Error: issue number must be digits only (got: $N)" >&2
    exit 1
fi

if [ $# -ge 3 ] && ! [[ "$3" =~ ^[0-9]+$ ]]; then
    echo "Error: usage: the approved parent number must be digits only (got: $3)" >&2
    exit 1
fi

PARENT=$(github_parent_number "$REPO" "$N")
if [ $# -ge 3 ] && [ "$PARENT" != "$3" ]; then
    echo "WARN: parent body update skipped for #$3: the parent of #${N} is now ${PARENT:+#}${PARENT:-none or unreadable}" >&2
    exit 1
fi
if [ -z "$PARENT" ]; then
    exit 0
fi

# meta parents use GitHub's native sub-issue UI as SSOT; skip body writes (see rules/github-issues.md meta policy)
IS_META=$(gh api "repos/${REPO}/issues/${PARENT}" \
    --jq 'any(.labels[].name; . == "meta")' 2>/dev/null) || IS_META=true
if [ "$IS_META" = "true" ]; then
    exit 0
fi

# A failed read or replacement must never reach the edit below: it would blank the parent's body (#1914).
if ! PARENT_BODY=$(gh issue view "$PARENT" --json body --jq .body); then
    echo "WARN: parent body update skipped for #${PARENT}: could not read its body" >&2
    exit 1
fi
if [[ "$PARENT_BODY" != *[![:space:]]* ]]; then
    echo "WARN: parent body update skipped for #${PARENT}: its body is empty" >&2
    exit 0
fi
if ! NEW_BODY=$(printf '%s' "$PARENT_BODY" \
    | perl -pe "s/- \\[ \\] #${N}\\b/- [x] #${N}/g") || [[ "$NEW_BODY" != *[![:space:]]* ]]; then
    echo "WARN: parent body update skipped for #${PARENT}: checkbox replacement failed" >&2
    exit 1
fi

# The guard reads the same cwd-resolved parent the edit below writes.
# shellcheck source=../lib/gh-user-block-guard.sh
. "$(dirname "${BASH_SOURCE[0]}")/../lib/gh-user-block-guard.sh"
# shellcheck source=../lib/native-path.sh
. "$(dirname "${BASH_SOURCE[0]}")/../lib/native-path.sh"
GUARD_TMPFILE="$(mktemp)"
trap 'rm -f "$GUARD_TMPFILE"' EXIT
printf '%s' "$NEW_BODY" > "$GUARD_TMPFILE"
if ! gh_user_block_guard "parent-body-update:#$PARENT" --op edit --issue "$PARENT" --new-body-file "$(native_path "$GUARD_TMPFILE")"; then
    echo "WARN: parent body update skipped for #${PARENT}" >&2
    exit 1
fi

if ! ISSUE_CLOSE_SKILL=1 gh issue edit "$PARENT" --body "$NEW_BODY" >/dev/null 2>&1; then
    echo "WARN: parent body update failed for #${PARENT}" >&2
    exit 1
fi
