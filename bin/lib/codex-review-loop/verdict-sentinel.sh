#!/usr/bin/env bash
# bin/lib/codex-review-loop/verdict-sentinel.sh — the one exit -> verdict-name table of
# bin/run-codex-review-loop and the single place that ends a run with a verdict (#2937 D7).
# Sourced by the loop. Caller-scope globals: TMP_OUT FINAL_RC VS_DIAG DOWNGRADED_MEDIUM
# CONTROL_DIR FORMAT LEDGER CAP SID. Depends on rr_record_round (review-record.sh) and
# bl_record_after_round / bl_unreviewed_note (baseline-pass.sh).

VS_DIAG="${VS_DIAG:-}"
DOWNGRADED_MEDIUM="${DOWNGRADED_MEDIUM:-0}"

# vs_name <rc> — the sentinel name of a verdict exit; non-zero for an exit without a verdict (3/4).
vs_name() {
  case "$1" in
    0) printf 'APPROVED' ;;
    1) printf 'NEEDS_REVISION' ;;
    2) printf 'ESCALATE' ;;
    6) printf 'HIGH_UNRESOLVED' ;;
    7) printf 'FINALIZE_FAILED' ;;
    *) return 1 ;;
  esac
}

# vs_publish_terminal_ledger — on exit 6, name the ledger the stage wrapper's exit-9 guard judges
# (<fmt>-terminal-ledger.txt). The old file goes first so a failed write never names a stale ledger.
vs_publish_terminal_ledger() {
  local dest="$CONTROL_DIR/$FORMAT-terminal-ledger.txt" tmp
  rm -f "$dest"
  tmp="$(mktemp "$CONTROL_DIR/.tl-XXXXXX" 2>/dev/null)" || return 0
  if printf '%s\n' "$LEDGER" > "$tmp"; then
    mv -f "$tmp" "$dest" || rm -f "$tmp"
  else
    rm -f "$tmp"
  fi
}

# vs_emit <rc> — record the round, then body, diagnostic, downgrade note
# and the sentinel as the last stdout line; exits the process with <rc>.
vs_emit() {
  local rc="$1" name
  if ! name="$(vs_name "$rc")"; then
    echo "run-codex-review-loop: internal error: exit $rc has no verdict sentinel" >&2
    exit 4
  fi
  # shellcheck disable=SC2034  # read by the loop's EXIT trap (settle_round_counter)
  FINAL_RC="$rc"
  # A path-kind fallback round left unrecorded (PP_ROUND_RECORDED != 1) is undone by the
  # EXIT trap (pp_round_restore), so this branch only reports and exits 4 (#2478 S1-4).
  # The reviewed version is recorded first: a failed record is exit 11 with no row (#2929 Step 6).
  bl_record_after_round "$rc"
  if ! rr_record_round "$rc"; then
    [[ -n "${TMP_OUT:-}" && -f "$TMP_OUT" ]] && cat "$TMP_OUT"
    [[ -n "$VS_DIAG" ]] && printf '%s\n' "$VS_DIAG"
    exit 4
  fi
  (( rc == 6 )) && vs_publish_terminal_ledger
  [[ -n "${TMP_OUT:-}" && -f "$TMP_OUT" ]] && cat "$TMP_OUT"
  [[ -n "$VS_DIAG" ]] && printf '%s\n' "$VS_DIAG"
  if [[ "$DOWNGRADED_MEDIUM" =~ ^[0-9]+$ ]] && (( DOWNGRADED_MEDIUM > 0 )); then
    printf 'REVIEW_LOOP_NOTE: downgraded-medium=%s (open MEDIUM at the round cap; information only, not a WARNINGS gap)\n' "$DOWNGRADED_MEDIUM"
  fi
  bl_unreviewed_note
  # #3267 S16: how many reviews the change gets, so the author sweeps same-kind defects before round 2.
  local note
  if [[ "${CAP:-}" =~ ^[1-9][0-9]*$ ]] && note="$(node "$(dirname "${BASH_SOURCE[0]}")/../../review-rounds-note" --cap "$CAP" 2>/dev/null)"; then
    printf 'REVIEW_LOOP_NOTE: %s\n' "$note"
  fi
  # #3267 S10a: the same reentry-note prompt next-step prints; nothing when the session or step is unknown.
  if [[ -n "${SID:-}" && -n "${FORMAT:-}" ]] && note="$(node "$(dirname "${BASH_SOURCE[0]}")/../../workflow/record-reentry-note" --due --session "$SID" --format "$FORMAT" 2>/dev/null)" && [[ -n "$note" ]]; then
    printf 'REVIEW_LOOP_NOTE: %s\n' "$note"
  fi
  printf 'REVIEW_LOOP_VERDICT: %s (exit %s)\n' "$name" "$rc"
  exit "$rc"
}
