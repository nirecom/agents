#!/usr/bin/env bash
# Create a task issue with the enforced type:task label and attach to Projects v2.
# Scope: task issues for the current repo, or REPO_OVERRIDE / GH_REPO; only via issue-create-dispatch.sh's
# claim (ISSUE_CREATE_CLAIM) or under WORKFLOW_OFF (#2831). Incidents: gh issue create --label type:incident.
#
# Usage:
#   issue-create.sh --title "<title>" (--body "<body>" | --body-file <path>)
#                   [--label <label>] [--assignee <user>] [--milestone <name>] [--origin-session <sid>]
#
# Stdout: created issue URL (one line).
# Stderr: progress and warnings.

set -euo pipefail
# -e is safe here: all gh invocations use `if !` blocks, which are exempt from errexit.

TITLE=""
BODY=""
BODY_FILE=""
BODY_PROVIDED=0
EXTRA_LABELS=()
ASSIGNEE=""
MILESTONE=""
REPORTER_MODEL=""
REPORTER_MODEL_TEXT=""
ORIGIN_SID=""
ORIGIN_SID_SET=0

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"

while [ $# -gt 0 ]; do
    case "$1" in
        --title)      TITLE="${2:?--title requires value}"; shift 2 ;;
        --body)       [ $# -lt 2 ] && { echo "--body requires value" >&2; exit 2; }; BODY="$2"; BODY_PROVIDED=1; shift 2 ;;
        --body-file)  BODY_FILE="${2:?--body-file requires value}"; shift 2 ;;
        --label)
            val="${2:?--label requires value}"
            val_lower=$(printf '%s' "$val" | tr '[:upper:]' '[:lower:]')
            case "$val_lower" in
                type:*)
                    echo "Error: --label $val is not allowed; this skill enforces type:task." >&2
                    echo "For incident issues use: gh issue create --label \"type:incident\" directly." >&2
                    exit 2 ;;
            esac
            EXTRA_LABELS+=("$val"); shift 2 ;;
        --assignee)   ASSIGNEE="${2:?--assignee requires value}"; shift 2 ;;
        --milestone)  MILESTONE="${2:?--milestone requires value}"; shift 2 ;;
        --reporter-model) REPORTER_MODEL="${2:?--reporter-model requires value}"; shift 2 ;;
        --reporter-model-text) REPORTER_MODEL_TEXT="${2:?--reporter-model-text requires value}"; shift 2 ;;
        --origin-session)
            [ $# -lt 2 ] && { echo "--origin-session requires value" >&2; exit 2; }
            ORIGIN_SID="$2"; ORIGIN_SID_SET=1; shift 2 ;;
        -h|--help)
            sed -n '2,12p' "$0" >&2; exit 0 ;;
        *)
            echo "Error: unknown argument: $1" >&2; exit 2 ;;
    esac
done

if ! command -v gh >/dev/null 2>&1; then
    echo "Error: gh CLI not found" >&2; exit 1
fi

REPO_OVERRIDE="${REPO_OVERRIDE:-${GH_REPO:-}}"
if [[ -n "$REPO_OVERRIDE" && ! "$REPO_OVERRIDE" =~ ^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$ ]]; then
    echo "Error: REPO_OVERRIDE (or GH_REPO) must be owner/repo, got: $REPO_OVERRIDE" >&2
    exit 2
fi

IC_CLAIM_CLI="$SCRIPT_CHECKOUT_ROOT/bin/github-issues/issue-create-claim"
if command -v cygpath >/dev/null 2>&1; then IC_CLAIM_CLI="$(cygpath -m -- "$IC_CLAIM_CLI")"; fi
if [ -n "${ISSUE_CREATE_CLAIM:-}" ]; then
    _ic_claim_state="$(node "$IC_CLAIM_CLI" peek "$ISSUE_CREATE_CLAIM" | tr -d '\r')" || _ic_claim_state=""
    if [ "$_ic_claim_state" != "active" ]; then
        echo "Error: claim $ISSUE_CREATE_CLAIM is not active (${_ic_claim_state:-unreadable}); file through issue-create-dispatch.sh (/issue-create)" >&2
        exit 2
    fi
elif ! node "$IC_CLAIM_CLI" workflow-off; then
    echo "Error: issue-create.sh runs only through issue-create-dispatch.sh (/issue-create), which claims the reviewed final artifact." >&2
    echo "Outside the workflow, the WORKFLOW_OFF exit (/enforce-workflow-off) lifts this requirement." >&2
    exit 2
fi

# Fail fast: argument and schema validation run before any gh / git call.
if [ -z "$TITLE" ]; then
    echo "Error: --title required" >&2; exit 2
fi
if [ "$BODY_PROVIDED" -eq 0 ] && [ -z "$BODY_FILE" ]; then
    echo "Error: --body or --body-file required" >&2; exit 2
fi
if [ "$BODY_PROVIDED" -eq 1 ] && [ -n "$BODY_FILE" ]; then
    echo "Error: --body and --body-file are mutually exclusive" >&2; exit 2
fi
if [ -n "$BODY_FILE" ] && [ ! -f "$BODY_FILE" ]; then
    echo "Error: --body-file not found: $BODY_FILE" >&2; exit 1
fi
# shellcheck source=lib/origin-session.sh
. "$SCRIPT_CHECKOUT_ROOT/bin/github-issues/lib/origin-session.sh"
if [ "$ORIGIN_SID_SET" -eq 1 ] && ! origin_session_marker "$ORIGIN_SID" >/dev/null; then
    echo "Error: --origin-session must match [A-Za-z0-9_-]+" >&2; exit 2
fi

# Schema validation (#443): Background + Changes required; ISSUE_CREATE_SKIP_SCHEMA=1 is emergency-only.
if [ "${ISSUE_CREATE_SKIP_SCHEMA:-0}" != "1" ]; then
    # SSOT: shape regex lives in extract-field.sh — source rather than duplicate.
    # shellcheck source=lib/extract-field.sh
    . "$(dirname "$0")/lib/extract-field.sh"
    if [ -n "${BODY_FILE:-}" ]; then
        SCHEMA_BODY=$(cat "$BODY_FILE")
    else
        SCHEMA_BODY="${BODY:-}"
    fi
    MISSING=()
    for F in Background Changes; do
        [ -z "$(BODY="$SCHEMA_BODY" extract_field "$F")" ] && MISSING+=("$F")
    done
    if [ ${#MISSING[@]} -gt 0 ]; then
        # Loop join — "${arr[*]}" with IFS=', ' uses only the first char (bug).
        S=""; for F in "${MISSING[@]}"; do S="${S:+$S, }$F"; done
        echo "Error: missing canonical fields: $S" >&2
        echo "Hint: ISSUE_CREATE_SKIP_SCHEMA=1 bypasses (emergency only)." >&2
        exit 3
    fi
fi

# Soft preflight: a missing `project` scope only fails the (non-fatal) Projects v2 attach.
if ! gh auth status 2>&1 | grep -q "'project'"; then
    echo "warn: gh auth lacks 'project' scope — Projects v2 attach will fail." >&2
    echo "warn: Run 'gh auth refresh -s project' to add it (browser-based OAuth)." >&2
fi

if [ -n "$REPO_OVERRIDE" ]; then
    echo "note: REPO_OVERRIDE targets $REPO_OVERRIDE" >&2
fi

# Phase 0a — label auto-repair, GitHub remotes only (skills/issue-create/SKILL.md).
# Only this checkout's copy decides; a PATH copy may belong to another checkout.
# An owner/repo target is a github.com slug (same premise as sync-labels.sh --repo).
_ic_is_github=1
if [ -n "$REPO_OVERRIDE" ]; then
    :
elif [ -x "$SCRIPT_CHECKOUT_ROOT/bin/is-github-dotcom-remote" ]; then
    bash "$SCRIPT_CHECKOUT_ROOT/bin/is-github-dotcom-remote" >/dev/null 2>&1 || _ic_is_github=0
else
    echo "warn: $SCRIPT_CHECKOUT_ROOT/bin/is-github-dotcom-remote not found; assuming a GitHub remote" >&2
fi
if [ "$_ic_is_github" -eq 1 ]; then
    _ic_preflight_rc=0
    bash "$SCRIPT_CHECKOUT_ROOT/bin/github-issues/issue-create-preflight.sh" --check-labels \
        ${REPO_OVERRIDE:+--repo "$REPO_OVERRIDE"} || _ic_preflight_rc=$?
    if [ "$_ic_preflight_rc" -eq 1 ]; then
        # type:task absent → sync labels; --no-delete keeps the repo's other labels.
        if ! bash "$SCRIPT_CHECKOUT_ROOT/bin/github-issues/sync-labels.sh" --no-delete \
                ${REPO_OVERRIDE:+--repo "$REPO_OVERRIDE"} \
                "$SCRIPT_CHECKOUT_ROOT/.github/labels.yml"; then
            echo "Error: label sync failed — aborting issue creation" >&2
            exit 1
        fi
        echo "note: labels synced (type:task was missing)" >&2
    elif [ "$_ic_preflight_rc" -ge 2 ]; then
        # Preflight HARD failure (gh error) — fail closed, do NOT sync.
        echo "Error: label preflight hard-failed (rc=$_ic_preflight_rc) — aborting" >&2
        exit 1
    fi
    # rc=0 → type:task present; nothing to repair.
else
    echo "warn: Phase 0a skipping label auto-repair (non-GitHub remote)" >&2
fi

# Origin-session marker (#2668): appended before the scan so the scanned and posted bodies match.
# An unresolvable session warns and creates the issue without a marker.
if [ "$ORIGIN_SID_SET" -eq 0 ]; then
    _ic_rsi_rc=0
    ORIGIN_SID="$(bash "$SCRIPT_CHECKOUT_ROOT/bin/resolve-session-id" 2>/dev/null)" || _ic_rsi_rc=$?
    [ "$_ic_rsi_rc" -eq 0 ] || ORIGIN_SID=""
fi
_ic_marker=""
if [ -n "$ORIGIN_SID" ]; then
    _ic_marker="$(origin_session_marker "$ORIGIN_SID")" || _ic_marker=""
fi
if [ -z "$_ic_marker" ]; then
    echo "warn: origin-session unresolved — creating the issue without the origin-session marker" >&2
elif [ "$BODY_PROVIDED" -eq 1 ]; then
    BODY="$BODY"$'\n\n'"$_ic_marker"
else
    _ic_marked_body=$(mktemp)
    trap 'rm -f "$_ic_marked_body"' EXIT
    { cat "$BODY_FILE"; printf '\n\n%s\n' "$_ic_marker"; } > "$_ic_marked_body"
    BODY_FILE="$_ic_marked_body"
fi

# Outbound scan guard (#1591): title and body content are scanned as one stream.
# shellcheck source=../lib/gh-outbound-guard.sh
. "$(cd "$(dirname "$0")" && pwd)/../lib/gh-outbound-guard.sh"
# shellcheck source=../lib/native-path.sh
. "$(cd "$(dirname "$0")" && pwd)/../lib/native-path.sh"
SCAN_TMP=$(mktemp)
{
    printf '%s\n' "$TITLE"
    if [ -n "$BODY_FILE" ]; then
        cat "$BODY_FILE"
    else
        printf '%s\n' "$BODY"
    fi
} > "$SCAN_TMP"
# A fixed literal label, never the caller's path: it must not match an allowlist glob (bin/scan-outbound.sh).
gh_outbound_guard "issue-body" < "$SCAN_TMP" || { rm -f "$SCAN_TMP"; exit 1; }
# shellcheck source=../lib/gh-user-block-guard.sh
. "$(cd "$(dirname "$0")" && pwd)/../lib/gh-user-block-guard.sh"
gh_user_block_guard "issue-create" --op create --new-title "$TITLE" --new-body-file "$(native_path "$SCAN_TMP")" \
    || { rm -f "$SCAN_TMP"; exit 1; }
rm -f "$SCAN_TMP"

# Reporting model → reporter-model:* label; --reporter-model wins. SSOT: hooks/lib/model-match.js.
if [ -z "$REPORTER_MODEL" ] && [ -n "$REPORTER_MODEL_TEXT" ]; then
    REPORTER_MODEL="$(node "$SCRIPT_CHECKOUT_ROOT/bin/model-match.js" --extract-self-report "$REPORTER_MODEL_TEXT" 2>/dev/null || true)"
fi
# Degrade to no label (same as an unknown model) when node is unavailable.
if [ -n "$REPORTER_MODEL" ]; then
    _rm_label="$(node "$SCRIPT_CHECKOUT_ROOT/bin/model-match.js" --reporter-label "$REPORTER_MODEL" 2>/dev/null || true)"
    [ -n "$_rm_label" ] && EXTRA_LABELS+=("$_rm_label")
fi

# severity is never inferred here (#1763). SSOT: skills/_shared/severity.md.

GH_ARGS=(issue create ${REPO_OVERRIDE:+--repo "$REPO_OVERRIDE"} --title "$TITLE" --label "type:task")
if [ "$BODY_PROVIDED" -eq 1 ]; then
    GH_ARGS+=(--body "$BODY")
else
    GH_ARGS+=(--body-file "$(native_path "$BODY_FILE")")
fi
for L in "${EXTRA_LABELS[@]:-}"; do
    [ -z "$L" ] && continue
    GH_ARGS+=(--label "$L")
done
[ -n "$ASSIGNEE" ]  && GH_ARGS+=(--assignee  "$ASSIGNEE")
[ -n "$MILESTONE" ] && GH_ARGS+=(--milestone "$MILESTONE")

# Projects v2 config from the git remote (#641), resolved lazily; a failure only skips the attach.
# shellcheck source=lib/resolve-project.sh
. "$(cd "$(dirname "$0")" && pwd)/lib/resolve-project.sh"
RESOLVER_OK=0
if resolve_project_for_repo ${REPO_OVERRIDE:+--repo "$REPO_OVERRIDE"}; then
    RESOLVER_OK=1
fi

# The attempt is recorded whatever WORKFLOW_OFF says now, so a claimed artifact never files twice.
if [ -n "${ISSUE_CREATE_CLAIM:-}" ] && ! node "$IC_CLAIM_CLI" record-attempt "$ISSUE_CREATE_CLAIM"; then
    echo "Error: could not record the create attempt for claim $ISSUE_CREATE_CLAIM — not filing" >&2; exit 2
fi
echo "[issue-create] gh issue create --title '$TITLE' [body omitted]" >&2
if ! URL=$(MSYS_NO_PATHCONV=1 gh "${GH_ARGS[@]}"); then
    echo "Error: gh issue create failed" >&2; exit 1
fi
if [ -n "${ISSUE_CREATE_CLAIM:-}" ] && ! node "$IC_CLAIM_CLI" record-created "$ISSUE_CREATE_CLAIM" "$(printf '%s' "$URL" | tail -n 1 | tr -d '\r')"; then
    echo "warn: could not record the creation for claim $ISSUE_CREATE_CLAIM (the attempt is recorded; continuing)" >&2
fi
if [ -z "$URL" ]; then
    echo "Error: gh issue create returned no URL" >&2; exit 1
fi

# Normalize: gh prints the URL on the last line; strip Windows CR if present.
URL=$(printf '%s' "$URL" | tail -n 1 | tr -d '\r')
if ! printf '%s' "$URL" | grep -qE '^https://github\.com/.+/issues/[0-9]+$'; then
    echo "Error: unexpected output from gh issue create: $URL" >&2
    exit 1
fi

ISSUE_NUM=$(printf '%s' "$URL" | grep -oE '[0-9]+$')
# The resolved config reaches ensure-board-card.sh through _ISSUE_CREATE_INTERNAL_*; no resolve, no attach.
# Its stdout (the BOARD_CARD= line) goes to stderr: the URL must stay the last stdout line.
if [ "$RESOLVER_OK" -eq 1 ]; then
    if ! _ISSUE_CREATE_INTERNAL_OWNER="$RESOLVED_OWNER" \
         _ISSUE_CREATE_INTERNAL_PROJECT_NUM="$RESOLVED_PROJECT_NUM" \
         _ISSUE_CREATE_INTERNAL_PROJECT_ID="$RESOLVED_PROJECT_ID" \
         _ISSUE_CREATE_INTERNAL_FIELD_ID="$RESOLVED_CONTENT_DATE_FIELD_ID" \
         bash "$(cd "$(dirname "$0")" && pwd)/ensure-board-card.sh" ${REPO_OVERRIDE:+--repo "$REPO_OVERRIDE"} "$ISSUE_NUM" 1>&2; then
        echo "warn: ensure-board-card.sh failed for #$ISSUE_NUM (continuing)" >&2
    fi
else
    echo "warn: Projects v2 auto-resolve failed — skipping board-card attach for #$ISSUE_NUM" >&2
fi

printf '%s\n' "$URL"
