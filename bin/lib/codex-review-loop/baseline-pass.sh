#!/usr/bin/env bash
# bin/lib/codex-review-loop/baseline-pass.sh — the reviewed-version side of bin/run-codex-review-loop
# (#2929): the round scope, the diff-only input, the record after a verdict, and exits 11 / 12.
# Sourced by the loop. Caller-scope globals: SID FORMAT INPUT_KIND DRAFT REPO_ROOT_ARG CONTROL_DIR
# ROUND ARGS TMP_OUT FINAL_RC ROUND_LOCK_HELD PRESTAGED_MODE PRESTAGED_EXEC. Depends on die, vs_name,
# srn_commits, acquire_round_lock, release_round_lock, vd_unreviewed_round. Design: docs/architecture/claude-code/review-baseline.md.

_BASELINE_PASS_SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
BL_ACTIVE=0
BL_SCOPE="full"
BL_ROW_SCOPE="full"
BL_TREE=""
BL_HEAD=""
BL_SCOPE_OUT=""
BL_LAST=""
BL_READ_LOG=""
BL_TARGETS=""
BL_UNREVIEWED=()
BL_PLAN_ENTRY="draft.md"

_bl_cli() {
  local sub="$1"
  shift
  node "$_BASELINE_PASS_SCRIPT_CHECKOUT_ROOT/bin/review-baseline" "$sub" --session "$SID" --format "$FORMAT" --repo "${REPO_ROOT_ARG:-.}" "$@"
}

# _bl_plan_format — the formats whose whole input is one draft the loop diffs itself.
_bl_plan_format() { [[ "$INPUT_KIND" == "path" && "$FORMAT" != "test-review" ]]; }

# bl_fail_baseline <detail> — exit 11 (BASELINE_FAILED): HALT, no fallback; <detail> names the recovery.
bl_fail_baseline() {
  printf '## Codex Review: FAILED-BASELINE\n'
  [[ -n "$1" ]] && printf '%s\n' "$1" >&2
  echo "run-codex-review-loop: BASELINE_FAILED for ${SID}/${FORMAT}; HALT, no fallback" >&2
  exit 11
}

# _bl_run <out-var> <sub> [args...] — the CLI's stdout into <out-var>, its warnings to stderr; exit 11 on its failure.
_bl_run() {
  local _bl_var="$1" _bl_errf _bl_rc=0 _bl_out="" _bl_msg
  shift
  _bl_errf="$(mktemp)" || die "mktemp failed"
  _bl_out="$(_bl_cli "$@" 2>"$_bl_errf")" || _bl_rc=$?
  _bl_msg="$(cat "$_bl_errf" 2>/dev/null)"
  rm -f "$_bl_errf"
  (( _bl_rc == 2 )) && die "review-baseline $1 usage error: $_bl_msg"
  (( _bl_rc == 0 )) || bl_fail_baseline "$_bl_msg"
  [[ -n "$_bl_msg" ]] && printf '%s\n' "$_bl_msg" >&2
  printf -v "$_bl_var" '%s' "$_bl_out"
}

# _bl_repo_given — the baseline lives only in a repository the caller named with --repo-root; the
# cwd fallback of the loop never receives review objects or refs.
_bl_repo_given() { [[ -n "$REPO_ROOT_ARG" && "${BL_REPO_IMPLICIT:-0}" != 1 ]]; }

# _bl_input_args — the options naming this input to the CLI, into _BL_INPUT_ARGS.
_bl_input_args() {
  _BL_INPUT_ARGS=()
  if _bl_plan_format; then _BL_INPUT_ARGS=(--draft "$DRAFT")
  elif [[ "$INPUT_KIND" == "ref" && -n "${BASE_STATE_ARG:-}" ]]; then _BL_INPUT_ARGS=(--base-state "$BASE_STATE_ARG"); fi
}

# _bl_read_scope — `review-baseline scope` for this input into BL_SCOPE / BL_TREE / BL_HEAD / BL_LAST.
_bl_read_scope() {
  local out="" line
  _bl_input_args
  _bl_run out scope "${_BL_INPUT_ARGS[@]+"${_BL_INPUT_ARGS[@]}"}"
  BL_SCOPE=""
  while IFS= read -r line; do
    case "$line" in
      scope=*) BL_SCOPE="${line#scope=}" ;;
      last_exit=*) BL_LAST="${line#last_exit=}" ;;
      tree=*) BL_TREE="${line#tree=}" ;;
      head=*) BL_HEAD="${line#head=}" ;;
    esac
  done <<< "$out"
  [[ -n "$BL_SCOPE" ]] || bl_fail_baseline "review-baseline scope printed no scope: $out"
}

# _bl_ref_version_args <scope-out> — append the version side of a code diff to ARGS. The codex round and the
# fallback input share it (and rk_diff_args), so both show and record the same change.
_bl_ref_version_args() {
  ARGS+=(--scope-out "$1")
  [[ "$BL_SCOPE" != "full" && -n "$BL_TREE" ]] && ARGS+=(--baseline-tree "$BL_TREE" --baseline-head "$BL_HEAD")
  return 0
}

# bl_derive_scope — after rr_derive_round, before round_cap_precheck. Without --repo-root the
# baseline is off and every round is a full review (the named exception of this lib).
bl_derive_scope() {
  local out=""
  if ! _bl_repo_given; then
    echo "run-codex-review-loop: no --repo-root; the review baseline is off and this round is a full review" >&2
    return 0
  fi
  BL_ACTIVE=1
  _bl_run out probe
  _bl_read_scope
  case "$BL_SCOPE" in
    full|delta|extra-delta) BL_ROW_SCOPE="$BL_SCOPE" ;;
    unchanged) _bl_exit_unchanged "$BL_LAST" ;;
    extra-exhausted)
      echo "## Codex Review: FAILED — round cap reached (the extra delta review is spent)" >&2
      _bl_drop_changed extra-delta "the input changed again after the extra delta review; no reviewer was started"
      exit 2 ;;
    *) bl_fail_baseline "review-baseline scope printed an unknown scope: $BL_SCOPE" ;;
  esac
}

# _bl_drop_changed <scope> <why> — an unreviewed change becomes Dropped: the next review, the accept exit and
# the commit gate all read it from there. After an extra delta only the accept exit is left.
_bl_drop_changed() {
  local out="" next=""
  _bl_run out dropped-write --changed --scope "$1" "${_BL_INPUT_ARGS[@]+"${_BL_INPUT_ARGS[@]}"}"
  [[ "$1" == "extra-delta" ]] || next=" Rerun the review to send the change again; when no round is left:"
  echo "run-codex-review-loop: $2.${next} Accept the residual through the step's accept exit (WORKFLOW_REVIEW_RESIDUAL_ACCEPTED_<step>, or WORKFLOW_REVIEW_TESTS_WARNINGS_ACCEPTED for review_tests)" >&2
}

# _bl_fail_no_sent — exit 11: a round would commit without the record of the version it showed.
_bl_fail_no_sent() {
  local how="rerun the review loop"
  if [[ "$INPUT_KIND" == "ref" ]] || { [[ "${PRESTAGED_MODE:-0}" == 1 ]] && _bl_plan_format; }; then
    how="run the loop with --fallback-brief first, review its FALLBACK_INPUT, then pass that report with --prestaged-report (the same report only when it already covers that input)"
  elif [[ "$FORMAT" == "test-review" ]]; then
    how="rebuild the review input with bin/assemble-test-review-input.js, then rerun the review loop"
  fi
  bl_fail_baseline "no record of the version sent for this round, so the reviewed version cannot be recorded; $how"
}

# _bl_fail_version <text> — exit 11 for a reviewer that could not read the recorded version or write the new one.
_bl_fail_version() {
  if [[ "$1" == *"recorded tree"*"cannot be read"* ]]; then
    bl_fail_baseline "the recorded review version cannot be read; discard it with a downstream reset of the workflow"
  fi
  bl_fail_baseline "the reviewer could not write the version under review; remove the cause and rerun the review loop"
}

# bl_require_sent — before a round is spent: the record of the version it shows must exist, unless no scanner
# ran. A cut-off fallback input makes the scanner's round PARTIAL, as it does for codex.
bl_require_sent() {
  (( BL_ACTIVE == 1 )) || return 0
  [[ "$INPUT_KIND" == "ref" && "${PRESTAGED_EXEC:-}" == "ABSENT" ]] && return 0
  local out=""
  _bl_run out sent-show
  [[ $'\n'"$out"$'\n' == *$'\n'sent=1$'\n'* ]] || _bl_fail_no_sent
  if [[ "$INPUT_KIND" == "ref" && $'\n'"$out"$'\n' == *$'\n'partial=1$'\n'* && "${PRESTAGED_EXEC:-}" != "PARTIAL" ]]; then
    echo "run-codex-review-loop: the fallback input was partial (budget or base state); the round is recorded as PARTIAL" >&2
    PRESTAGED_EXEC="PARTIAL"
  fi
}

# _bl_exit_unchanged <last-exit> — no reviewer, no round, no row: the last row's verdict again. Nothing is
# left to send, so a pending Dropped record goes too, unless a withheld listing hid a path that still differs.
_bl_exit_unchanged() {
  local rc="$1" name out=""
  if [[ ! "$rc" =~ ^[0-9]+$ ]]; then bl_fail_baseline "the input is unchanged but the round record holds no verdict; discard the review record with a downstream reset of the workflow"; fi
  if [[ "$INPUT_KIND" == "ref" ]]; then _bl_run out dropped-clear --keep-changed; else _bl_run out dropped-clear; fi
  [[ "$out" == *"kept=1"* ]] && echo "run-codex-review-loop: a Dropped path still differs but could not be sent; its record stays pending" >&2
  name="$(vs_name "$rc")"
  printf '## Codex Review: UNCHANGED\n'
  echo "run-codex-review-loop: the input is unchanged since the reviewed version; no reviewer was started and no round was used" >&2
  printf 'REVIEW_LOOP_VERDICT: %s (exit %s)\n' "$name" "$rc"
  exit "$rc"
}

# bl_build_input — write this round's sent record and add the diff-only input to ARGS.
bl_build_input() {
  (( BL_ACTIVE == 1 )) || return 0
  local out="" din="$CONTROL_DIR/$FORMAT-review-delta-input.md"
  [[ "$INPUT_KIND" == "path" && "$BL_ROW_SCOPE" == "extra-delta" ]] && ARGS+=(--scope extra-delta)
  if _bl_plan_format; then
    # The fallback reviewed the version its brief recorded; the draft now may hold a later edit.
    if [[ "${PRESTAGED_MODE:-0}" == 1 ]]; then bl_require_sent; return 0; fi
    if [[ "$BL_SCOPE" == "full" ]]; then
      _bl_run out render-plan-delta --draft "$DRAFT"
    else
      _bl_run out render-plan-delta --draft "$DRAFT" --out "$din" --hunks-only
      ARGS+=(--delta-input "$din")
    fi
  elif [[ "$INPUT_KIND" == "ref" ]]; then
    # A brief left over from an earlier round must not stand in for the one after this codex pass.
    _bl_run out sent-clear
    BL_SCOPE_OUT="$(mktemp)" || die "mktemp failed"
    _bl_ref_version_args "$BL_SCOPE_OUT"
  elif [[ "$FORMAT" == "test-review" ]]; then
    bl_require_sent
    [[ "${PRESTAGED_MODE:-0}" == 1 ]] && return 0
    # The codex reviewer reads the targets through the MCP server, which logs what it returned.
    BL_READ_LOG="$(mktemp)" || die "mktemp failed"
    BL_TARGETS="$(mktemp)" || die "mktemp failed"
    _bl_run out must-read-show --targets-out "$BL_TARGETS"
    ARGS+=(--targets "$BL_TARGETS" --read-log-out "$BL_READ_LOG")
  fi
  return 0
}

# bl_record_after_round <rc> — before rr_record_round: a round that commits records what it sent.
# A failed record is exit 11 with no row; the EXIT trap rolls the round counter back.
bl_record_after_round() {
  (( BL_ACTIVE == 1 )) || return 0
  srn_commits "$1" || return 0
  local out="" locked=0 line sargs=()
  if (( ROUND_LOCK_HELD != 1 )); then acquire_round_lock; locked=1; fi
  # shellcheck disable=SC2034  # read by the loop's EXIT trap (settle_round_counter)
  FINAL_RC=11
  if vd_unreviewed_round; then
    _bl_drop_changed "$BL_ROW_SCOPE" "the change was not reviewed in full (fallback scanner: ${PRESTAGED_EXEC})"
    _bl_run out sent-clear
    FINAL_RC="$1"
    (( locked == 1 )) && release_round_lock
    return 0
  fi
  if [[ -n "$BL_SCOPE_OUT" ]]; then
    _bl_run out sent-from-scope-out --scope-out "$BL_SCOPE_OUT" --base-tree "${BL_TREE:-}" --head "${BL_HEAD:-}"
    rm -f "$BL_SCOPE_OUT"
  fi
  if [[ "$FORMAT" == "test-review" ]]; then
    sargs=(--answer "$TMP_OUT")
    [[ -n "$BL_READ_LOG" ]] && sargs+=(--read-log "$BL_READ_LOG")
  fi
  _bl_run out record --from-sent --round "$ROUND" --scope "$BL_ROW_SCOPE" --run-id "$RR_RUN_ID" "${sargs[@]+"${sargs[@]}"}"
  [[ $'\n'"$out"$'\n' == *$'\n'recorded=1$'\n'* ]] || _bl_fail_no_sent
  while IFS= read -r line; do
    [[ "$line" == unreviewed=* ]] && BL_UNREVIEWED+=("${line#unreviewed=}")
  done <<< "$out"
  FINAL_RC="$1"
  (( locked == 1 )) && release_round_lock
  return 0
}

# bl_unreviewed_note — the REVIEW_LOOP_NOTE naming the targets this round did not review; silent without one.
bl_unreviewed_note() {
  local n="${#BL_UNREVIEWED[@]}" list
  (( n > 0 )) || return 0
  printf -v list ', %s' "${BL_UNREVIEWED[@]}"
  printf 'REVIEW_LOOP_NOTE: unreviewed=%s (recorded as Dropped; the next run sends them again): %s\n' "$n" "${list#, }"
}

# bl_header_exit <status> — the two baseline headers, matched before the generic FAILED*.
bl_header_exit() {
  local out=""
  case "$1" in
    FAILED-BASELINE*)
      cat "$TMP_OUT" >&2
      _bl_fail_version "$1" ;;
    FAILED-OVER-LIMIT*)
      cat "$TMP_OUT"
      _bl_run out dropped-write --over-limit --paths "$BL_PLAN_ENTRY" --round "$ROUND" --scope "$BL_ROW_SCOPE"
      echo "run-codex-review-loop: OVER_LIMIT — the review input is over the budget and was not sent; the draft is recorded as Dropped and no round was used" >&2
      exit 12 ;;
    "SKIPPED — empty diff"*)
      if (( BL_ACTIVE == 1 )) && [[ "$INPUT_KIND" == "ref" && "$BL_SCOPE" != "full" ]]; then
        _bl_exit_unchanged "$BL_LAST"
      fi ;;
  esac
  return 0
}

# _bl_ref_fallback_input — the security-code fallback input: review-code-codex builds it with the args of the
# codex round and stops before codex. Also the sent record of what it shows, recorded after the verdict.
_bl_ref_fallback_input() {
  local out="" text sout din="$CONTROL_DIR/$FORMAT-review-delta-input.md" sargs=()
  _bl_read_scope
  sout="$(mktemp)" || die "mktemp failed"
  ARGS=()
  rk_diff_args
  _bl_ref_version_args "$sout"
  text="$(bash "$REVIEWER" "${ARGS[@]}" --input-out "$din")" || text="## Codex Review: FAILED — the input builder exited non-zero"$'\n'"$text"
  if [[ $'\n'"$text"$'\n' != *$'\n''## Codex Review: INPUT-WRITTEN'$'\n'* ]]; then
    rm -f "$sout"
    printf '%s\n' "$text" >&2
    _bl_fail_version "$text"
  fi
  [[ "$text" == *"## Codex Review Scope: TRUNCATED"* || "$text" == *"## Codex Review Scope: BASE-"* ]] && sargs=(--partial)
  _bl_run out sent-from-scope-out --scope-out "$sout" "${sargs[@]+"${sargs[@]}"}"
  rm -f "$sout"
  printf 'FALLBACK_INPUT=%s\n' "$din"
}

# bl_fallback_input — the --fallback-brief line naming the input the CC fallback reviews (#2929 Step 12).
bl_fallback_input() {
  if [[ "$INPUT_KIND" == "ref" ]]; then
    _bl_repo_given || return 0
    _bl_ref_fallback_input
    return 0
  fi
  [[ "$INPUT_KIND" == "path" ]] || return 0
  local out="" din="$CONTROL_DIR/$FORMAT-review-delta-input.md"
  if [[ "$FORMAT" == "test-review" ]]; then
    # The rendered copy differs from the draft only in a delta, where it carries the diffs.
    if _bl_repo_given; then _bl_run out render-test-targets --draft "$DRAFT" --out "$din"; fi
    if ! _bl_repo_given || cmp -s "$DRAFT" "$din"; then din="$DRAFT"; fi
    printf 'FALLBACK_INPUT=%s\n' "$din"
    return 0
  fi
  _bl_repo_given || return 0
  _bl_run out scope --draft "$DRAFT"
  if [[ $'\n'"$out"$'\n' != *$'\n'recorded=1$'\n'* ]]; then
    # A full review reads the draft itself, but the version it starts from is recorded here all the same.
    _bl_run out render-plan-delta --draft "$DRAFT"
    return 0
  fi
  _bl_run out render-plan-delta --draft "$DRAFT" --out "$din"
  printf 'FALLBACK_INPUT=%s\n' "$din"
}
