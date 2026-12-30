#!/usr/bin/env bash
# bin/lib/review-plan-codex/grouped-run.sh — the test-review run of bin/review-plan-codex with --targets (#3337):
# codex runs once per file group and the answers become one report. Sourced by that entrypoint only.
# Design: docs/architecture/claude-code/review-groups.md.
# shellcheck disable=SC2034  # the RG_* inputs are read by lib/review-groups/run.sh

# shellcheck source=../review-code-codex/priority-collect.sh
source "$SCRIPT_DIR/lib/review-code-codex/priority-collect.sh" || return 1
# shellcheck source=../review-code-codex/priority-delta.sh
source "$SCRIPT_DIR/lib/review-code-codex/priority-delta.sh" || return 1
# shellcheck source=../review-groups/run.sh
source "$SCRIPT_DIR/lib/review-groups/run.sh" || return 1

RPC_WORKDIR=""

rg_prompt() { # <group text>
  rpc_prompt_test_review
  printf '%s\n\n%s\n' "$CODEX_PROMPT" "$1"
}

_rpc_grouped_cleanup() {
  local id
  if [[ "${MCP_FS_DEBUG:-}" == "1" && -n "${EFF_LOG_DIR:-}" ]]; then
    # $RPC_WORKDIR/prompt belongs to the last group that ran, so only its stderr can be saved.
    for (( id = RG_GROUPS; id > 0; id-- )); do
      [[ -f "$RPC_WORKDIR/answers/$id.err" ]] || continue
      cxr_save_stderr "$RPC_WORKDIR/prompt" "$RPC_WORKDIR/answers/$id.err" "$EFF_LOG_DIR/$LOOP_LABEL-codex-stderr.log"
      break
    done
  fi
  [[ -z "$RPC_WORKDIR" ]] || rm -rf "$RPC_WORKDIR"
  cxr_cleanup
}

_rpc_grouped_failed() {
  log_persist_or_fail "FAILED-${RG_KIND:-review failed}" ""
  echo "## ${CODEX_LABEL}: FAILED — ${RG_ERR}"
  codex_core_log failed "${RG_KIND:-review failed}" "$INPUT_LINES"
  exit 0
}

# rpc_run_grouped — the whole run up to the report; exits 0 like every other path of the entrypoint.
rpc_run_grouped() {
  local verdict
  trap _rpc_grouped_cleanup EXIT
  trap 'exit 129' HUP
  RPC_WORKDIR="$(mktemp -d /tmp/codex-tests-XXXXXX)" || codex_core_emit_failed "the work directory cannot be created"

  REPO_ROOT="$(git -C "${REPO_ROOT_ARG:-.}" rev-parse --show-toplevel 2>/dev/null)" \
    || codex_core_emit_failed "not a git repository: ${REPO_ROOT_ARG:-.}"
  RG_FORMAT="test-review" RG_MAX_LINES=$(( 10#$(resolve_threshold CODEX_REVIEW_MAX_DIFF_LINES 5000) ))
  RG_TARGETS="$TARGETS" RG_READ_LOG_OUT="${READ_LOG_OUT:-$RPC_WORKDIR/read-log}"
  if [[ "$ROUND" -ge 2 ]]; then RG_PRIOR="$LEDGER"; fi
  [[ -z "$PLAN_FILES" ]] || RG_PLAN_FILES=("$PLAN_FILES")

  rg_chunks_test "$RPC_WORKDIR" "$TARGETS" || _rpc_grouped_failed
  [[ -z "$PLAN_FILES" ]] || _rg_node manifest.js --check-plan-files "$PLAN_FILES" || _rpc_grouped_failed
  cxl_check || { RG_ERR="$CXL_TEXT" RG_KIND=usage-limit; _rpc_grouped_failed; }
  rpc_build_prompt_parts
  # rg_prompt runs with stdout redirected; a builder failure must show here first.
  rpc_prompt_test_review
  rg_plan "$RPC_WORKDIR" || _rpc_grouped_failed
  rg_run "$RPC_WORKDIR" || _rpc_grouped_failed

  verdict="$(awk '/^<!-- begin-codex-output/ { on = 1; next } on && NF { print; exit }' "$RG_REPORT" | tr -d '\r')"
  log_persist_or_fail "$verdict" ""
  [[ -z "$RG_SCOPE_LINES" ]] || printf '%s\n' "$RG_SCOPE_LINES"
  rg_print_dropped
  cat -- "$RG_REPORT"
  codex_core_log performed "" "$INPUT_LINES"
  [[ -z "$ARG_SESSION_ID" ]] || codex_core_hard_cap_check "$LOG_ROUND" "$CAP" 0 0 "$LOOP_LABEL" || true
  exit 0
}
