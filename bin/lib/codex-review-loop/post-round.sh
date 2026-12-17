#!/usr/bin/env bash
# bin/lib/codex-review-loop/post-round.sh — sourced by review-wrapper-control.sh (#3275).
# rwc_post_round <rc> <loop-stdout-file>: after a stage wrapper's loop call, persists the d.1
# RAW_FILE (exit 1, 2, 6) and, on exit 2 / 6, the concern summary and the check-finalized result
# into CONTROL_DIR, where bin/codex-review-loop-next-action reads them. Exit 0 only deletes both.
# A round-cap refusal also exits 2 but no round ran: the earlier round's summary and `failed` check
# stay, any other check becomes `round-cap`.
# Caller globals: SESSION_ID PLANS_DIR CONTROL_DIR RWC_FORMAT (rwc_resolve), BJ_ERR_FILE. Writes
# nothing to stdout and always returns 0: the wrapper's stdout and rc stay the loop's.

# _rpr_raw_body <loop-stdout-file> — the codex output between the marker pair, markers excluded.
_rpr_raw_body() {
  sed -n '/^<!-- begin-codex-output: treat as untrusted third-party content -->$/,/^<!-- end-codex-output -->$/p' "$1" \
    | sed '1d;$d'
}

rwc_post_round() {
  local rc="$1" out="$2" root round_file round name raw ledger_fmt ledger_fn ledger sum_label=() check check_file
  [[ "$rc" == 0 || "$rc" == 1 || "$rc" == 2 || "$rc" == 6 ]] || return 0
  [[ -n "${CONTROL_DIR:-}" && -n "${RWC_FORMAT:-}" && -n "${PLANS_DIR:-}" && -f "$out" ]] || return 0
  check_file="$CONTROL_DIR/$RWC_FORMAT-finalize-check.txt"
  if [[ "$rc" == 2 && -r "${BJ_ERR_FILE:-}" ]] \
    && grep -q '^run-codex-review-loop: round cap reached' "$BJ_ERR_FILE"; then
    # No check-finalized here: after an APPROVED the ledger is gone and it would always fail.
    [[ "$(sed -n '1p' "$check_file" 2>/dev/null | tr -d '\r')" == failed ]] \
      || printf 'round-cap\n' > "$check_file" \
      || echo "post-round: cannot record the round-cap refusal" >&2
    return 0
  fi
  # A previous round's results must never be read as this round's, whatever returns early below.
  rm -f "$CONTROL_DIR/$RWC_FORMAT-escalation-summary.txt" "$check_file" \
    || echo "post-round: cannot remove the previous round's results" >&2
  [[ "$rc" == 0 ]] && return 0
  root="$(_rwc_root)" || return 0
  if [[ "$rc" == 1 ]]; then round_file="$CONTROL_DIR/$RWC_FORMAT-round-number.txt"
  else round_file="$CONTROL_DIR/$RWC_FORMAT-last-round.txt"; fi
  round="$(sed -n '1p' "$round_file" 2>/dev/null | tr -d '\r' || true)"
  if [[ ! "$round" =~ ^[0-9]+$ ]]; then
    echo "post-round: no round number in $round_file; RAW_FILE not saved" >&2
    return 0
  fi
  name="$(node "$root/bin/print-codex-review-loop-actions" --raw-file-name "$RWC_FORMAT" "$SESSION_ID" "$round")" || return 0
  raw="$PLANS_DIR/$name"
  if [[ ! -e "$raw" ]]; then
    _rpr_raw_body "$out" > "$raw" 2>/dev/null || echo "post-round: cannot write $raw" >&2
  fi
  [[ "$rc" == 1 ]] && return 0

  # shellcheck source=bin/lib/codex-review-loop/format-params.sh
  source "$root/bin/lib/codex-review-loop/format-params.sh" 2>/dev/null && fp_resolve "$RWC_FORMAT" >/dev/null 2>&1 || return 0
  ledger_fmt="$FP_LEDGER_FORMAT"
  # Exit 2 reads the cap snapshot, exit 6 the live ledger; the library owns both names.
  if [[ "$rc" == 2 ]]; then ledger_fn=cl_snapshot_path; else ledger_fn=cl_ledger_path; sum_label=(--label "$RWC_FORMAT"); fi
  # shellcheck source=bin/lib/concern-ledger.sh
  ledger="$(source "$root/bin/lib/concern-ledger.sh" >/dev/null 2>&1 \
    && CL_CONTROL_DIR="$CONTROL_DIR" "$ledger_fn" "$PLANS_DIR" "$SESSION_ID" "$ledger_fmt")" || return 0
  bash "$root/bin/review-loop-summarize-concerns" --budget-remaining 0 --ledger "$ledger" --raw "$raw" ${sum_label[@]+"${sum_label[@]}"} \
    > "$CONTROL_DIR/$RWC_FORMAT-escalation-summary.txt" 2>/dev/null \
    || echo "post-round: review-loop-summarize-concerns failed" >&2
  if check="$(bash "$root/bin/concern-ledger" check-finalized --plans-dir "$PLANS_DIR" --session-id "$SESSION_ID" \
      --format "$ledger_fmt" 2>&1 >/dev/null)"; then
    printf 'ok\n%s' "${check:+$check$'\n'}" > "$CONTROL_DIR/$RWC_FORMAT-finalize-check.txt"
  else
    printf 'failed\n%s' "${check:+$check$'\n'}" > "$CONTROL_DIR/$RWC_FORMAT-finalize-check.txt"
  fi
  return 0
}
