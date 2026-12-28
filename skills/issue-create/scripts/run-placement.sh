#!/usr/bin/env bash
# run-placement.sh --placement-into N|--placement-parent N --title T --background B --changes C
#                  --out <artifact> --notes <path> --finding-key K... [--target-repo owner/repo (#2831: artifact + GH_REPO)]
# Applies the placement a notes-promotion final-list option carries (#3198). One stdout line ROUTE=:
#   survey   — run the normal Phase 2: no resolved consult record of CLAUDE_CODE_SESSION_ID holds an
#              option with exactly these keys and this placement, or the target fails placement-check.js.
#   artifact — parent: --out holds a sub-of artifact for that meta parent; continue at Phase 3.
#   merged   — into: G0 passed, the finding went in as one comment, Phase 5 recorded every key.
#   stopped  — into: G0 did not pass; failed — the comment failed. Neither marks any notes entry.
#              A second line DIALOG=final-list-item follows stopped when the user's text could not be judged (#3329).
# Exit: 0 with a ROUTE= line; 2 bad arguments.
set -euo pipefail

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
SCRIPTS="$SCRIPT_CHECKOUT_ROOT/skills/issue-create/scripts"
# shellcheck source=finding-key.sh
source "$SCRIPTS/finding-key.sh"

usage() {
    echo "run-placement.sh: usage: --placement-into N|--placement-parent N --title T --background B --changes C --out <artifact> --notes <path> --finding-key K... [--target-repo owner/repo]" >&2
    exit 2
}
node_path() { if command -v cygpath >/dev/null 2>&1; then cygpath -m "$1"; else printf '%s' "$1"; fi; }

KIND=""
TARGET=""
TITLE=""
BACKGROUND=""
CHANGES=""
OUT=""
NOTES_PATH=""
TARGET_REPO=""
FINDING_KEYS=()
while [[ $# -gt 0 ]]; do
    [[ $# -ge 2 ]] || usage
    case "$1" in
        --placement-into|--placement-parent)
            [[ -z "$KIND" ]] || usage
            KIND="${1#--placement-}"; TARGET="$2" ;;
        --title) TITLE="$2" ;;
        --background) BACKGROUND="$2" ;;
        --changes) CHANGES="$2" ;;
        --out) OUT="$2" ;;
        --notes) NOTES_PATH="$2" ;;
        --target-repo) [[ "$2" =~ ^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$ ]] || usage; TARGET_REPO="$2" ;;
        --finding-key) is_finding_key "$2" || usage; FINDING_KEYS+=("$2") ;;
        *) usage ;;
    esac
    shift 2
done
[[ -n "$KIND" && -n "$TITLE" && -n "$OUT" && -n "$NOTES_PATH" && ${#FINDING_KEYS[@]} -gt 0 ]] || usage
MEV_REPO_ARGS=()
if [[ -n "$TARGET_REPO" ]]; then
    export GH_REPO="$TARGET_REPO"
    MEV_REPO_ARGS=(--target-repo "$TARGET_REPO")
fi

# Only the placement the user saw in the consult dialog is applied; record.js names the reason on stderr.
MATCH_ARGS=(match-placement --session "${CLAUDE_CODE_SESSION_ID:-}" --kind "$KIND" --number "$TARGET")
for k in "${FINDING_KEYS[@]}"; do MATCH_ARGS+=(--finding-key "$k"); done
MATCH="$(node "$(node_path "$SCRIPT_CHECKOUT_ROOT/bin/worktree-notes-triage/consult/record.js")" "${MATCH_ARGS[@]}" | sed -n 's/^MATCH=//p' | head -n 1)" || MATCH="no"
if [[ "$MATCH" != "yes" ]]; then
    echo "ROUTE=survey"
    exit 0
fi

ELIGIBLE="$(node "$(node_path "$SCRIPT_CHECKOUT_ROOT/bin/github-issues/placement-check.js")" "--$KIND" "$TARGET" 2>/dev/null | sed -n 's/^ELIGIBLE=//p' | head -n 1)" || ELIGIBLE="no"
if [[ "$ELIGIBLE" != "yes" ]]; then
    echo "run-placement.sh: --placement-$KIND $TARGET is not eligible; falling back to the survey" >&2
    echo "ROUTE=survey"
    exit 0
fi

if [[ "$KIND" == "parent" ]]; then
    bash "$SCRIPTS/make-empty-verdict.sh" "$OUT" sub-of --title "$TITLE" --background "$BACKGROUND" --changes "$CHANGES" --parent "$TARGET" ${MEV_REPO_ARGS[@]+"${MEV_REPO_ARGS[@]}"} >/dev/null
    echo "ROUTE=artifact"
    exit 0
fi

# into: every key or nothing. The artifact is the claim, for its title and summary; it holds no severity.
# G0 takes the summary from the body, so a written instruction is judged against more than the title.
CLAIM_BODY="$(printf 'Background: %s\nChanges: %s' "$BACKGROUND" "$CHANGES")"
bash "$SCRIPTS/make-empty-verdict.sh" "$OUT" none --title "$TITLE" --background "$BACKGROUND" --changes "$CHANGES" --body "$CLAIM_BODY" ${MEV_REPO_ARGS[@]+"${MEV_REPO_ARGS[@]}"} >/dev/null
G0_ARGS=(--session "${CLAUDE_CODE_SESSION_ID:-}" --review "$(node_path "$OUT")" --claim "$(node_path "$OUT")")
for k in "${FINDING_KEYS[@]}"; do G0_ARGS+=(--finding-key "$k"); done
G0_OUT="$(node "$(node_path "$SCRIPT_CHECKOUT_ROOT/bin/finding-filing-gate")" "${G0_ARGS[@]}" 2>/dev/null)" || G0_OUT=""
G0="$(sed -n 's/^g0: //p' <<< "$G0_OUT" | head -n 1)"
if [[ "$G0" != "pass" ]]; then
    echo "run-placement.sh: G0 did not pass (g0: ${G0:-none}); nothing merged into #$TARGET" >&2
    echo "ROUTE=stopped"
    if [[ $'\n'"$G0_OUT"$'\n' == *$'\ntext: unjudged\n'* ]]; then echo "DIALOG=final-list-item"; fi
    exit 0
fi

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
printf '## %s\n\n### Background\n\n%s\n\n### Changes\n\n%s\n' "$TITLE" "$BACKGROUND" "$CHANGES" > "$WORK/comment.md"
if ! bash "$SCRIPT_CHECKOUT_ROOT/bin/github-issues/merge-finding-comment.sh" "$TARGET" "$WORK/comment.md" >&2; then
    echo "run-placement.sh: the comment on #$TARGET failed; no notes entry was marked" >&2
    echo "ROUTE=failed"
    exit 0
fi
printf '%s\n' "$TARGET" > "$WORK/dispatch.txt"
P5_ARGS=(--input-file "$WORK/dispatch.txt")
for k in "${FINDING_KEYS[@]}"; do P5_ARGS+=(--finding-key "$k"); done
bash "$SCRIPTS/run-phase5-record.sh" merge-into "$NOTES_PATH" "$TITLE" "" "${P5_ARGS[@]}"
echo "ROUTE=merged"
exit 0
