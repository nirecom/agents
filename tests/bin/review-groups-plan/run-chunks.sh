#!/usr/bin/env bash
[ "${TEST_FIXTURE_GROUP:-}" = "review-groups-plan" ] || { echo "run through the review-groups-plan entry" >&2; exit 1; }
# Runs one function of bin/lib/review-groups/chunks.sh the way bin/review-code-codex sets up its libraries.
# Usage: run-chunks.sh <root> code|test <workdir> <repo> <base|targets.json> [baseline-tree] [baseline-head]
# Exit: the status of the function (RG_ERR on stderr), 90 when chunks.sh cannot be loaded.
# shellcheck disable=SC1091,SC2034  # the globals are read by the sourced libraries
set -uo pipefail

LIB="$1/bin/lib"
MODE="$2" WORK="$3" REPO_ROOT="$4" ARG="$5"
BASE="main" BASE_STATE="RESOLVED" MAX_DIFF_LINES=15000
BASELINE_TREE="${6:-}" BASELINE_HEAD="${7:-}" SCOPE_OUT="" RG_ERR=""
cd "$REPO_ROOT" || exit 91
source "$LIB/codex-core.sh"
source "$LIB/review-code-codex/priority-collect.sh" || exit 92
source "$LIB/review-code-codex/priority-delta.sh" || exit 92
if ! source "$LIB/review-groups/chunks.sh" || [[ "$(type -t rg_chunks_code)" != "function" ]]; then
  echo "NOT-IMPLEMENTED: bin/lib/review-groups/chunks.sh" >&2
  exit 90
fi
rc=0
if [[ "$MODE" == "code" ]]; then
  BASE="$ARG"
  rg_chunks_code "$WORK" || rc=$?
else
  rg_chunks_test "$WORK" "$ARG" || rc=$?
fi
[[ -n "$RG_ERR" ]] && printf 'RG_ERR=%s\n' "$RG_ERR" >&2
exit "$rc"
