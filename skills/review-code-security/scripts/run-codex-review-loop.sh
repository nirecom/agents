#!/bin/bash
set -euo pipefail
SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
# Workflow session id (plan-artifact prefix), NOT the CC session UUID. The wsid has no
# bash bridge yet, so this stays a manual input box — see session-id-resolution.md.
: "${SESSION_ID:?SESSION_ID not set}"
: "${PLANS_DIR:?PLANS_DIR not set}"

# #2276 S9-c re-invoke guard: after a terminal escalation the loop drops the round
# counter, so a bare re-run would restart at round 1 and hand the same unchanged diff a
# fresh 2-round budget — a 3rd review round through the back door. Line 1 = terminal rc,
# line 2 = the reviewed-diff fingerprint at that moment. Terminal and exit-6 accept
# marker live in <sid>.control/ (#2434); exit 8/9 are the wrapper's own codes.
# shellcheck source=bin/lib/codex-review-loop/review-wrapper-control.sh
source "$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)/bin/lib/codex-review-loop/review-wrapper-control.sh" || exit 4
# The resolver's own 2/3 statuses sit outside the 0-7 review-loop protocol; remap to 4 (HALT)
# so a containment refusal is never read as ESCALATE or as codex-unavailable. The precedence
# detail outline intent mirrors review-tests (CPR-ORTH): the reviewed code is downstream of
# all three settled decisions.
ACCEPTED_TRADEOFFS_FILE="$("$SCRIPT_CHECKOUT_ROOT/bin/resolve-accepted-tradeoffs-file" "$PLANS_DIR" "$SESSION_ID" detail outline intent)" || exit 4
rwc_resolve security-code review-code-security

# Fingerprint of exactly what review-code-codex reviews: the committed tip plus every
# uncommitted change, including untracked file CONTENTS. Any real edit to the reviewed
# code (tracked or untracked) flips it; an untouched tree does not.
# Non-zero (empty stdout) when it cannot be computed (not a repo, git failure).
compute_diff_fingerprint() {
  local repo="$1" fp _uf
  fp="$( {
    git -C "$repo" rev-parse HEAD 2>/dev/null
    git -C "$repo" diff HEAD 2>/dev/null
    # Hash each untracked file's CONTENT (not its name) so editing an already-untracked
    # file changes the fingerprint. git hash-object accepts absolute paths directly.
    while IFS= read -r -d '' _uf; do
      git hash-object -- "${repo}/${_uf}" 2>/dev/null || true
    done < <(git -C "$repo" ls-files --others --exclude-standard -z 2>/dev/null)
  } | git -C "$repo" hash-object --stdin 2>/dev/null )" || return 1
  [[ -n "$fp" ]] || return 1
  printf '%s' "$fp"
}

REPO_ROOT_VAL="$(git rev-parse --show-toplevel 2>/dev/null || true)"
# fail-CLOSED: an uncomparable fingerprint is not evidence the diff changed.
CUR_FP="$(compute_diff_fingerprint "$REPO_ROOT_VAL" 2>/dev/null)" || CUR_FP=""

# The fallback re-run (--prestaged-report) JOINS the round the codex pass just opened
# (S8-d); it is never a fresh invocation, so the terminal guard must not see it.
PRESTAGED_RERUN=0
FALLBACK_BRIEF=0
for a in "$@"; do
  if [[ "$a" == "--prestaged-report" ]]; then PRESTAGED_RERUN=1; fi
  if [[ "$a" == "--fallback-brief" ]]; then FALLBACK_BRIEF=1; fi
done

if [[ "$PRESTAGED_RERUN" -eq 0 && -f "$TERMINAL_FILE" ]]; then
  TG_RC=0
  rwc_check_terminal review-code-security "$CUR_FP" security-code-exit6-accepted.txt security-code || TG_RC=$?
  (( TG_RC == 0 )) || exit "$TG_RC"
fi

arm_terminal_guard() {
  local rc=$1 fp
  case "$rc" in
    # Non-success terminal codes only. exit 0 (APPROVED) must never arm. exit 1 is
    # round-continuing (S9-c). exit 3 opens the sanctioned scanner fallback re-run, not a
    # terminal — arming it would block that re-run. exit 4 (HALT) is a config/parse error
    # and does not drop the round counter; guard not needed. 2 (ESCALATE), 6
    # (HIGH_UNRESOLVED), and 7 (FINALIZE_FAILED) are terminal: settle_round_counter deletes
    # the counter on all three; without a guard, re-invocation opens a fresh 2-round budget
    # on unchanged code (#2256 C4).
    2|6|7)
      fp="$(compute_diff_fingerprint "$REPO_ROOT_VAL")" || fp=""
      rwc_arm_terminal "$rc" "$fp"
      ;;
  esac
  return "$rc"
}

# security-code is a ref-kind (diff-based) format: the loop reads the working-tree diff, so no
# draft path is passed. --repo-root is the diff root and the MCP filesystem sandbox.
args=(
  --format security-code
  --session-id "$SESSION_ID"
  --plans-dir "$PLANS_DIR"
  --cap 2
  --accepted-tradeoffs "$ACCEPTED_TRADEOFFS_FILE"
)
if [[ -n "$REPO_ROOT_VAL" ]]; then args+=(--repo-root "$REPO_ROOT_VAL"); fi
# CTX_CONCERNS_LOG is auto-generated from the ledger, never inherited (#2185): a
# stale parent value would leak an old carrier into this review. LFMT is the
# ledger-format review-security-shared (FP_LEDGER_FORMAT), NOT security-code, so
# the carrier matches the ledger file family. rc 0 = carry, rc 3 = benign, rc 5 =
# real failure we warn on but do not fail the review for.
unset CTX_CONCERNS_LOG
clog_rc=0
CLOG_PATH="$("$SCRIPT_CHECKOUT_ROOT/bin/concern-ledger" render-concerns-log \
  --plans-dir "$PLANS_DIR" --session-id "$SESSION_ID" --format review-security-shared)" || clog_rc=$?
if (( clog_rc == 0 )) && [[ -n "$CLOG_PATH" && -s "$CLOG_PATH" ]]; then
  export CTX_CONCERNS_LOG="$CLOG_PATH"
elif (( clog_rc != 0 && clog_rc != 3 )); then
  printf 'warning: concerns-log render failed (rc=%s); proceeding without CTX_CONCERNS_LOG\n' "$clog_rc" >&2
fi
for v in CTX_SURVEY_CODE CTX_SURVEY_HISTORY CTX_CONCERNS_LOG; do
  p="${!v:-}"
  if [[ -n "$p" && -s "$p" ]]; then args+=(--context "$p"); fi
done

# Extra flags (--prestaged-report / --prestaged-producer / --prestaged-exec on the
# security-scanner fallback re-run) are forwarded verbatim; the loop owns their semantics.
rwc_input_fp_args "$CUR_FP"
RC=0
bj_export_hash_out "$@"
"$SCRIPT_CHECKOUT_ROOT/bin/run-codex-review-loop" "${args[@]}" ${RWC_FP_ARGS[@]+"${RWC_FP_ARGS[@]}"} "$@" \
  > "$BJ_OUT_FILE" 2> "$BJ_ERR_FILE" || RC=$?
# --fallback-brief only prints the brief: no round output to persist.
(( FALLBACK_BRIEF == 1 )) || rwc_post_round "$RC" "$BJ_OUT_FILE"
bj_post_wrapper "$RC"
arm_terminal_guard "$RC" || true
exit "$RC"
