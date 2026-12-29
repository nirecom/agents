#!/usr/bin/env bash
# bin/lib/codex-review-loop/fallback-input.sh — the input lines of --fallback-brief (#2929 Step 12, #3373): one input
# for a plan, one per file group for security-code and test-review. Source only, after baseline-pass.sh and
# fallback-coverage.sh. Caller globals: those of baseline-pass.sh, LEDGER LEDGER_FORMAT PLANS_DIR REVIEWER.

_FALLBACK_INPUT_BIN="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"

_fbi_fail() {
  echo "run-codex-review-loop: $1; no fallback group was handed out" >&2
  exit 4
}

# _fbi_code_groups <run dir> — review-code-codex writes the groups with the args of the codex round and stops before
# codex; also the sent record of what they show, recorded after the verdict. Sets _FBI_BASE_PARTIAL.
_fbi_code_groups() {
  local out="" text sout
  sout="$(mktemp)" || die "mktemp failed"
  ARGS=()
  rk_diff_args
  _bl_ref_version_args "$sout"
  text="$(bash "$REVIEWER" "${ARGS[@]}" --group-inputs-out "$1")" || text="## Codex Review: FAILED — the input builder exited non-zero"$'\n'"$text"
  if [[ $'\n'"$text"$'\n' != *$'\n''## Codex Review: INPUT-WRITTEN'$'\n'* ]]; then
    rm -f "$sout"
    printf '%s\n' "$text" >&2
    _bl_fail_version "$text"
  fi
  [[ "$text" == *"## Codex Review Scope: BASE-"* ]] && _FBI_BASE_PARTIAL=1
  _bl_run out sent-from-scope-out --scope-out "$sout"
  rm -f "$sout"
}

# _fbi_test_groups <run dir> — the groups of the targets listed in the draft, with the limit of review-plan-codex.
_fbi_test_groups() {
  local out=""
  _bl_run out sent-show
  [[ $'\n'"$out"$'\n' == *$'\n'sent=1$'\n'* ]] || _bl_fail_no_sent
  _bl_run out must-read-show --targets-out "$1/targets.json"
  (
    # shellcheck disable=SC2034  # read by the sourced libs
    SCRIPT_DIR="$_FALLBACK_INPUT_BIN"
    # shellcheck source=../review-plan-codex/inputs.sh
    source "$_FALLBACK_INPUT_BIN/lib/review-plan-codex/inputs.sh" || exit 1
    # shellcheck source=../review-groups/run.sh
    source "$_FALLBACK_INPUT_BIN/lib/review-groups/run.sh" || exit 1
    # shellcheck disable=SC2034  # read by rg_chunks_test / rg_plan
    REPO_ROOT="$REPO_ROOT_ARG" RG_FORMAT="$FORMAT" RG_MAX_LINES=$(( 10#$(resolve_threshold CODEX_REVIEW_MAX_DIFF_LINES 5000) ))
    if ! rg_chunks_test "$1" "$1/targets.json" || ! rg_plan "$1"; then
      echo "run-codex-review-loop: ${RG_ERR}" >&2
      exit 1
    fi
  ) || _fbi_fail "the tests could not be put into groups"
}

# _fbi_prior <run dir> <round> <form> — the open concerns of the ledger and the rows that hold their paths; both files
# stay empty when the round takes the round 1 form.
_fbi_prior() {
  local delta
  : >"$1/prior.txt" && : >"$1/anchors.txt" || _fbi_fail "the run directory cannot be written"
  [[ -f "$LEDGER" && "$3" == "$2" ]] || return 0
  ledger_cli render-prior >"$1/prior.txt" || _fbi_fail "the earlier concerns cannot be read"
  for delta in "$LEDGER" "$CONTROL_DIR/$LEDGER_FORMAT"-round-*-delta-*.txt; do
    [[ -f "$delta" ]] || continue
    cat -- "$delta" >>"$1/anchors.txt" || _fbi_fail "the earlier concerns cannot be read"
  done
}

# _fbi_grouped <round> <form> — a new run in the control dir; the run of an earlier brief is discarded.
_fbi_grouped() {
  local dir max_id printed="" draft_args=()
  _FBI_BASE_PARTIAL=0
  dir="$(fbc_dir)"
  rm -rf "${dir:?}"
  mkdir -p "$dir" || _fbi_fail "the run directory cannot be written"
  if [[ "$INPUT_KIND" == "ref" ]]; then
    _fbi_code_groups "$dir"
  else
    _fbi_test_groups "$dir"
    draft_args=(--draft "$DRAFT")
  fi
  _fbi_prior "$dir" "$1" "$2"
  max_id="$(ledger_cli max-id 2>/dev/null)"
  [[ "$max_id" =~ ^[0-9]+$ ]] || max_id=0
  printed="$(node "$_FALLBACK_INPUT_BIN/lib/review-groups/fallback-plan.js" --dir "$dir" --session "$SID" --format "$FORMAT" \
    --round "$1" --form "$2" --repo "$REPO_ROOT_ARG" --plans-dir "$PLANS_DIR" --max-id "$max_id" \
    --base-partial "$_FBI_BASE_PARTIAL" "${draft_args[@]+"${draft_args[@]}"}")" || _fbi_fail "the fallback groups could not be prepared"
  printf '%s\n' "$printed"
}

# bl_fallback_input <round> <form> — the --fallback-brief lines naming what the CC fallback reviews.
bl_fallback_input() {
  if fbc_grouped; then _fbi_grouped "$1" "$2"; return 0; fi
  [[ "$INPUT_KIND" == "path" ]] || return 0
  if [[ "$FORMAT" == "test-review" ]]; then printf 'FALLBACK_INPUT=%s\n' "$DRAFT"; return 0; fi
  _bl_repo_given || return 0
  local out="" din="$CONTROL_DIR/$FORMAT-review-delta-input.md"
  _bl_run out scope --draft "$DRAFT"
  if [[ $'\n'"$out"$'\n' != *$'\n'recorded=1$'\n'* ]]; then
    # A full review reads the draft itself, but the version it starts from is recorded here all the same.
    _bl_run out render-plan-delta --draft "$DRAFT"
    return 0
  fi
  _bl_run out render-plan-delta --draft "$DRAFT" --out "$din"
  printf 'FALLBACK_INPUT=%s\n' "$din"
}
