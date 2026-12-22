#!/usr/bin/env bash
# make-empty-verdict.sh <out-path> <verdict> --title T --background B --changes C [--target N] [--parent N]
#                       [--severity S --body BODY]   (the G0 claim, #2019; kept out of the reviewer prompt)
#                       [--target-repo owner/repo]   (Phase 0b target repo, #2831; key absent without it)
# Emit a schema-v3 survey artifact for the three routes that never reach the
# survey worker: zero candidates, a non-GitHub remote, and --skip-survey
# (bulk-sub-of). Downstream readers then use one shape on every route.
#
# Deterministic and idempotent: the same arguments produce a byte-identical file
# (no timestamps, no session ids). Written via <out>.tmp + rename, so a partial
# write never becomes a visible artifact and no temp file is left behind.

set -euo pipefail

usage() {
    echo "Error: usage: make-empty-verdict.sh <out-path> <verdict> --title T --background B --changes C [--target N] [--parent N] [--target-repo owner/repo]" >&2
    exit 2
}

[[ $# -ge 2 ]] || usage

OUT="$1"
VERDICT="$2"
shift 2

# `bulk-sub-of` is a survey-level verdict, not a review-level one: it exists only on
# the --skip-survey route, and writing it as plain `sub-of` would tell every downstream
# reader that one child was attached when N were.
case "$VERDICT" in
    none|reopen|sub-of|bulk-sub-of|make-parent|sibling) ;;
    *) echo "Error: unknown verdict: $VERDICT" >&2; exit 2 ;;
esac

TITLE=""
BACKGROUND=""
CHANGES=""
TARGET=""
SEVERITY=""
BODY=""
TARGET_REPO=""

while [[ $# -gt 0 ]]; do
    case "$1" in
        --title)      TITLE="${2:?--title requires value}";      shift 2 ;;
        --background) BACKGROUND="${2:?--background requires value}"; shift 2 ;;
        --changes)    CHANGES="${2:?--changes requires value}";   shift 2 ;;
        --target)     TARGET="${2:?--target requires value}";     shift 2 ;;
        --parent)     TARGET="${2:?--parent requires value}";     shift 2 ;;
        --severity)   SEVERITY="${2:?--severity requires value}"; shift 2 ;;
        --body)       BODY="${2:?--body requires value}";         shift 2 ;;
        --target-repo) TARGET_REPO="${2:?--target-repo requires value}"; shift 2 ;;
        -h|--help)    usage ;;
        *) echo "Error: unknown argument: $1" >&2; exit 2 ;;
    esac
done

[[ -n "$TITLE" ]] || { echo "Error: --title is required and must be non-empty" >&2; exit 2; }

# GitHub issue numbers start at 1, and a leading zero is not the number it looks like
# once `Number()` gets hold of it. `^[0-9]+$` admitted both `0` and `007`.
if [[ -n "$TARGET" ]] && ! printf '%s' "$TARGET" | grep -qE '^[1-9][0-9]*$'; then
    echo "Error: --target/--parent must be a positive integer, got: $TARGET" >&2
    exit 2
fi
if [[ -n "$TARGET_REPO" ]] && ! [[ "$TARGET_REPO" =~ ^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$ ]]; then
    echo "Error: --target-repo must be owner/repo, got: $TARGET_REPO" >&2
    exit 2
fi

TMP_OUT="${OUT}.tmp"
trap 'rm -f "$TMP_OUT"' EXIT

# node is a native Windows binary under Git Bash — a POSIX-style path is not
# resolvable there (rules/coding/nodejs.md).
if command -v cygpath >/dev/null 2>&1; then
    TMP_NODE="$(cygpath -m "$(dirname "$TMP_OUT")")/$(basename "$TMP_OUT")"
else
    TMP_NODE="$TMP_OUT"
fi

# This is a THIRD producer of schema_version / same_fix. Both are read out of the
# validator module rather than retyped here, so a table change cannot leave this
# route behind. Resolved relative to this script, like every other sibling lookup.
MEV_VALIDATOR_DIR="$(cd "$(dirname "$0")/../../../bin/github-issues/lib" && pwd)"
if command -v cygpath >/dev/null 2>&1; then
    MEV_VALIDATOR_DIR="$(cygpath -m "$MEV_VALIDATOR_DIR")"
fi

MEV_TITLE="$TITLE" MEV_BACKGROUND="$BACKGROUND" MEV_CHANGES="$CHANGES" MEV_SEVERITY="$SEVERITY" MEV_BODY="$BODY" \
MEV_VERDICT="$VERDICT" MEV_TARGET="$TARGET" MEV_TARGET_REPO="$TARGET_REPO" MEV_VALIDATOR_DIR="$MEV_VALIDATOR_DIR" \
node -e '
"use strict";
const fs = require("fs");
const V = require(process.env.MEV_VALIDATOR_DIR + "/validate-review-verdict.js");
const target = process.env.MEV_TARGET ? Number(process.env.MEV_TARGET) : null;
const artifact = {
  schema_version: V.SCHEMA_VERSION,
  proposal: {
    title: process.env.MEV_TITLE || "",
    background: process.env.MEV_BACKGROUND || "",
    changes: process.env.MEV_CHANGES || ""
  },
  verdict: process.env.MEV_VERDICT,
  same_fix: V.SAME_FIX_BY_VERDICT[process.env.MEV_VERDICT],
  target: target,
  children: [],
  related: [],
  reason: "survey skipped: no candidate set was collected on this route",
  relations_mode: "unavailable",
  relation_errors: [],
  candidates: []
};
if (process.env.MEV_SEVERITY) artifact.proposal.severity = process.env.MEV_SEVERITY;
if (process.env.MEV_BODY) artifact.proposal.body = process.env.MEV_BODY;
if (process.env.MEV_TARGET_REPO) artifact.target_repo = process.env.MEV_TARGET_REPO;
fs.writeFileSync(process.argv[1], JSON.stringify(artifact, null, 2) + "\n");
' "$TMP_NODE"

mv -f "$TMP_OUT" "$OUT"
trap - EXIT
printf '%s\n' "$OUT"
