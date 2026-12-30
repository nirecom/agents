#!/usr/bin/env bash
# bin/lib/review-plan-codex/plan-input.sh — the plan text one review sends (#2929 Step 8): the
# --delta-input file when given, else the whole --input. An input over MAX_PLAN_LINES ends as
# FAILED-OVER-LIMIT with no codex call; it is never head-truncated. A grouped test review sends
# no whole input; its limit is per group (../review-groups/run.sh). Sourced by bin/review-plan-codex.
# A codex usage limit in force ends the run before the line limit is judged; a grouped review checks it later.
# Reads INPUT DELTA_INPUT FORMAT TARGETS MAX_PLAN_LINES CODEX_LABEL; sets PLAN_CONTENT INPUT_LINES.

rpc_load_plan_input() {
  local src="$INPUT" option=--input
  if [[ -n "${DELTA_INPUT:-}" ]]; then
    [[ -f "$DELTA_INPUT" && -s "$DELTA_INPUT" ]] || codex_core_emit_failed "delta input missing or empty: $DELTA_INPUT"
    src="$DELTA_INPUT" option=--delta-input
  fi
  rpc_refuse_unreadable "$option" "$src"
  PLAN_CONTENT=$(<"$src")
  INPUT_LINES=$(wc -l < "$src")
  [[ "${FORMAT:-}" == "test-review" && -n "${TARGETS:-}" ]] && return 0
  cxl_check || codex_core_emit_failed "$CXL_TEXT"
  (( INPUT_LINES > MAX_PLAN_LINES )) || return 0
  echo "## ${CODEX_LABEL}: FAILED-OVER-LIMIT — the review input is ${INPUT_LINES} lines, over the ${MAX_PLAN_LINES}-line limit; nothing was sent"
  echo "review-plan-codex: the review input (${src}) is over CODEX_REVIEW_MAX_PLAN_LINES=${MAX_PLAN_LINES}; codex was not called" >&2
  codex_core_log failed "over limit (${INPUT_LINES} > ${MAX_PLAN_LINES} lines)" "$INPUT_LINES"
  exit 0
}
