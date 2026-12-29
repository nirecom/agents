#!/bin/bash
# skills/review-tests/scripts/run-fallback-review.sh — the CC-fallback round of review-tests
# (#2478 S3-3), run after the wrapper ends exit 3 (codex unusable). Both uses go through the
# same wrapper, so the round counter, the 2-round cap and the terminal guard apply unchanged.
#   --brief    print FALLBACK_ROUND=<n>, the FALLBACK_GROUP lines (one input and one report path per
#              file group) with their NEXT: line, then one APPROVED_PLAN<TAB><role><TAB><path> line
#              per approved plan (#1993 S8); counts nothing
#   <report>   the settled report of bin/settle-fallback-review, run as one prestaged ADVANCE
# Output and exit code are the wrapper's (RT-3 table). Caller env: SESSION_ID PLANS_DIR.
set -uo pipefail
SCRIPTS_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
WRAPPER="$SCRIPTS_DIR/run-codex-review-loop.sh"
APPROVED_PLAN_PATHS="$SCRIPTS_DIR/../../../bin/approved-plan-paths"

if [[ $# -ne 1 || -z "${1:-}" ]]; then
  echo "usage: run-fallback-review.sh --brief | <report>" >&2
  exit 4
fi
if [[ "$1" == "--brief" ]]; then
  # A detail step complete but unreadable (rc 1) is fail-closed: no brief without its upstream.
  plans="$(node "$APPROVED_PLAN_PATHS" ${SESSION_ID:+--session "$SESSION_ID"})" || {
    echo "run-fallback-review.sh: approved-plan-paths failed; no brief is printed" >&2
    exit 4
  }
  # The wrapper's FALLBACK_ROUND line stays first; the plan lines follow a successful brief only.
  bash "$WRAPPER" --fallback-brief
  rc=$?
  [[ "$rc" -eq 0 ]] || exit "$rc"
  while IFS=$'\t' read -r role path; do
    if [[ -n "$role" && -n "$path" ]]; then printf 'APPROVED_PLAN\t%s\t%s\n' "$role" "${path%$'\r'}"; fi
  done <<< "$plans"
  exit 0
fi
exec bash "$WRAPPER" --prestaged-report "$1" --prestaged-producer test-reviewer --prestaged-exec PERFORMED
