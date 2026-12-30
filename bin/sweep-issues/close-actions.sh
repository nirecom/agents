# shellcheck shell=bash
# bin/sweep-issues/close-actions.sh — the GitHub writes of /sweep-issues (#2708). Source only.
# The caller sets GH_REPO (exported), HELPER_DIR, DRY_RUN, CLOSED, SKIPPED and PARTIAL; guard_post
# needs none of them. Each do_* function returns 0 or 1 and sets ACTION_OUTCOME (done | refused |
# prewrite-failed | write-failed), ACTION_LAST_STEP (the last finished step, or empty) and
# ACTION_REFUSAL (migrated-target | precondition, or empty for any other refusal).
# Last line of defence, always before the first write: issue numbers are digits only, so gh and the
# helpers never read one as a flag; every text sent out passes guard_post, because the PreToolUse
# hooks see only the Bash command line and not a gh call made in here.

if [[ "${BASH_SOURCE[0]}" == "$0" ]]; then echo "close-actions.sh: source only" >&2; exit 1; fi

_CLOSE_ACTIONS_LIB="$(cd "$(dirname "${BASH_SOURCE[0]}")/../lib" && pwd)"
# shellcheck source=../lib/gh-outbound-guard.sh
source "$_CLOSE_ACTIONS_LIB/gh-outbound-guard.sh"
# shellcheck source=../lib/gh-user-block-guard.sh
source "$_CLOSE_ACTIONS_LIB/gh-user-block-guard.sh"
# shellcheck source=../lib/native-path.sh
source "$_CLOSE_ACTIONS_LIB/native-path.sh"
# shellcheck source=../github-issues/lib/not-planned-close.sh
source "$_CLOSE_ACTIONS_LIB/../github-issues/lib/not-planned-close.sh"

# close_actions_step <number> <name> — called with `write-start` right before the first write, then
# with each finished step. A caller that keeps a record overrides it; a non-zero `write-start` stops
# the action before anything is written.
close_actions_step() { return 0; }

is_issue_number() {
  [[ "$1" =~ ^[0-9]+$ ]]
}

# guard_post <number> comment-create|edit <body file> [title file]
# 0 = may be sent | 1 = refused, the reason is in GUARD_POST_MESSAGE.
guard_post() {
  local number="$1" op="$2" body_file="$3" title_file="${4:-}"
  local label="sweep-issues $op for #$number"
  local args=(--op "$op" --issue "$number" --new-body-file "$(native_path "$body_file")")
  [[ -z "${GH_REPO:-}" ]] || args+=(--repo "$GH_REPO")
  # --new-title would skip the comments when the title stays the same; this form always reads them,
  # and a <user> block anywhere in the issue refuses the edit.
  [[ -z "$title_file" ]] || args+=(--title-unreadable)

  GUARD_POST_MESSAGE=""
  GH_OUTBOUND_GUARD_MESSAGE=""
  if ! gh_outbound_guard "$label" < "$body_file"; then
    GUARD_POST_MESSAGE="${GH_OUTBOUND_GUARD_MESSAGE:-cannot read the text to send}"
    return 1
  fi
  if [[ -n "$title_file" ]] && ! gh_outbound_guard "$label (title)" < "$title_file"; then
    GUARD_POST_MESSAGE="${GH_OUTBOUND_GUARD_MESSAGE:-cannot read the title to send}"
    return 1
  fi
  if ! gh_user_block_guard "$label" "${args[@]}"; then
    # shellcheck disable=SC2034  # read by the caller
    GUARD_POST_MESSAGE="$GH_USER_BLOCK_GUARD_MESSAGE"
    return 1
  fi
}

_ca_refuse() {
  printf 'SKIP: issue=%s %s; nothing was written\n' "$1" "$2" >&2
  SKIPPED=$(( SKIPPED + 1 ))
  ACTION_OUTCOME=refused
}

report_scan_blocked() {
  _ca_refuse "$1" "text refused by the outbound scan or the <user> block guard"
}

report_partial() {
  local number="$1" last_step="$2"
  PARTIAL=$(( PARTIAL + 1 ))
  printf 'PARTIAL: issue=%s last_successful_step=%s — verify state by hand\n' "$number" "$last_step"
}

_ca_reset() {
  ACTION_OUTCOME=""
  ACTION_LAST_STEP=""
  ACTION_REFUSAL=""
}

_ca_is_blank() {
  [[ -z "${1//[[:space:]]/}" || "$1" == "-" ]]
}

# _ca_begin_writes <number> — the point after the guards and before the first write.
_ca_begin_writes() {
  close_actions_step "$1" write-start && return 0
  printf 'SKIP: issue=%s the start of the writes could not be recorded; nothing was written\n' "$1" >&2
  SKIPPED=$(( SKIPPED + 1 ))
  ACTION_OUTCOME=prewrite-failed
  return 1
}

# _ca_check_comment_action <number> <rationale> — number check and guards.
_ca_check_comment_action() {
  local number="$1" rationale="$2" text_file rc=0
  if ! is_issue_number "$number"; then
    _ca_refuse "$number" "not a bare issue number"
    return 1
  fi
  if ! _ca_is_blank "$rationale"; then
    text_file="$(mktemp)" || { _ca_refuse "$number" "no temporary file for the guards"; return 1; }
    printf '%s\n' "$rationale" > "$text_file" || rc=1
    [[ "$rc" -ne 0 ]] || guard_post "$number" comment-create "$text_file" || rc=1
    rm -f "$text_file"
    if [[ "$rc" -ne 0 ]]; then
      report_scan_blocked "$number"
      return 1
    fi
  fi
}

_ca_begin_comment_action() {
  _ca_check_comment_action "$1" "$2" && _ca_begin_writes "$1"
}

_ca_step_done() {
  ACTION_LAST_STEP="$2"
  close_actions_step "$1" "$2" || true
}

# _ca_write_failed <number> <step> — PARTIAL needs a step that did finish; a failed first write is
# WRITE-FAILED, and the caller finds out by reading the issue whether anything changed.
_ca_write_failed() {
  ACTION_OUTCOME=write-failed
  if [[ -n "$ACTION_LAST_STEP" ]]; then
    report_partial "$1" "$ACTION_LAST_STEP"
  else
    printf 'WRITE-FAILED: issue=%s step=%s\n' "$1" "$2"
  fi
}

# _ca_write <number> <step> <command...>
_ca_write() {
  local number="$1" step="$2"
  shift 2
  if "$@" </dev/null >/dev/null 2>&1; then
    _ca_step_done "$number" "$step"
    return 0
  fi
  _ca_write_failed "$number" "$step"
  return 1
}

# Without MSYS_NO_PATHCONV, Git Bash rewrites a title or a comment that starts with `/`.
_ca_gh() {
  MSYS_NO_PATHCONV=1 gh "$@"
}

# post_rationale <number> <rationale> — sends a text that _ca_begin_comment_action has passed.
post_rationale() {
  _ca_is_blank "$2" || _ca_write "$1" "rationale comment" _ca_gh issue comment "$1" --body "$2"
}

# do_completed <number> <rationale> [yes|no: update the parent body] [approved parent number, for yes]
# The admin_close_path steps G, H, J, K of bin/github-issues/issue-close-finalize-triage.sh. The
# sentinel helper gets the number only: a second argument would post a resolved-by sentinel.
do_completed() {
  local number="$1" rationale="$2" parent_update="${3:-no}" parent="${4:-}"
  _ca_reset
  if [[ "$DRY_RUN" == "1" ]]; then
    printf 'DRY-RUN: close #%s as completed (parent update: %s) — %s\n' "$number" "$parent_update" "${rationale:--}"
    return 0
  fi

  if [[ "$parent_update" == "yes" ]] && ! is_issue_number "$parent"; then
    _ca_refuse "$number" "the parent update requires the approved parent number, got: ${parent:--}"
    return 1
  fi
  _ca_begin_comment_action "$number" "$rationale" || return 1
  if [[ "$parent_update" == "yes" ]]; then
    _ca_write "$number" "G parent-body-update" "$HELPER_DIR/parent-body-update.sh" "$GH_REPO" "$number" "$parent" || return 1
  fi
  post_rationale "$number" "$rationale" || return 1
  _ca_write "$number" "H close-completed" "$HELPER_DIR/close-completed.sh" "$number" || return 1
  _ca_write "$number" "J post-close-sentinels" "$HELPER_DIR/post-close-sentinels.sh" "$number" || return 1
  if "$HELPER_DIR/wip-state.sh" clear "$number" </dev/null >/dev/null 2>&1; then
    _ca_step_done "$number" "K wip-clear"
  else
    printf 'WARNING: issue=%s wip-state clear failed (issue is closed)\n' "$number" >&2
  fi

  ACTION_OUTCOME="done"
  CLOSED=$(( CLOSED + 1 ))
  printf 'CLOSED: issue=%s action=completed\n' "$number"
}

# _ca_check_not_planned <type> <number> <target, or -> — the checks shared with close-not-planned.sh.
_ca_check_not_planned() {
  local message rc=0
  message="$(npc_check "$1" "$2" "$3" 2>&1 </dev/null)" || rc=$?
  [[ "$rc" -ne 0 ]] || return 0
  # shellcheck disable=SC2034  # read by the caller
  if [[ "$rc" -eq 3 ]]; then ACTION_REFUSAL=migrated-target; else ACTION_REFUSAL=precondition; fi
  _ca_refuse "$2" "${message%%$'\n'*}"
  [[ "$message" != *$'\n'* ]] || printf '%s\n' "${message#*$'\n'}" >&2
  return 1
}

# The step callback of npc_write; fd 4 is the stderr that the writes themselves do not get.
_ca_not_planned_step() {
  _ca_step_done "$@" 2>&4
}

# do_not_planned <number> migrated|cancelled <target number, or -> <rationale>
do_not_planned() {
  local number="$1" type="$2" arg="$3" rationale="$4" rationale_file="-" rc=0
  _ca_reset
  if [[ "$DRY_RUN" == "1" ]]; then
    printf 'DRY-RUN: close #%s as %s (target: %s) — %s\n' "$number" "$type" "${arg:--}" "${rationale:--}"
    return 0
  fi

  if [[ "$type" == "migrated" ]] && ! is_issue_number "$arg"; then
    _ca_refuse "$number" "action=migrated requires a bare issue number as its target, got: ${arg:--}"
    return 1
  fi
  _ca_check_comment_action "$number" "$rationale" || return 1
  _ca_check_not_planned "$type" "$number" "$arg" || return 1
  if ! _ca_is_blank "$rationale"; then
    rationale_file="$(mktemp)" || { _ca_refuse "$number" "no temporary file for the comment"; return 1; }
    printf '%s\n' "$rationale" > "$rationale_file" || rc=1
    if [[ "$rc" -ne 0 ]]; then
      rm -f "$rationale_file"
      _ca_refuse "$number" "the comment could not be prepared"
      return 1
    fi
  fi
  if _ca_begin_writes "$number"; then
    npc_write "$type" "$number" "$arg" "$rationale_file" _ca_not_planned_step 4>&2 </dev/null >/dev/null 2>&1 || rc=2
  else
    rc=1
  fi
  [[ "$rationale_file" == "-" ]] || rm -f "$rationale_file"
  if [[ "$rc" -eq 2 ]]; then
    _ca_write_failed "$number" "$([[ "$rationale_file" == "-" ]] && echo close-not-planned || echo "rationale comment")"
  fi
  [[ "$rc" -eq 0 ]] || return 1

  ACTION_OUTCOME="done"
  CLOSED=$(( CLOSED + 1 ))
  printf 'CLOSED: issue=%s action=%s\n' "$number" "$type"
}

# do_scope_reduce <number> <rationale> — comments and leaves the issue open.
do_scope_reduce() {
  local number="$1" rationale="$2"
  _ca_reset
  if [[ "$DRY_RUN" == "1" ]]; then
    printf 'DRY-RUN: comment on #%s and leave it open (scope-reduce) — %s\n' "$number" "${rationale:--}"
    return 0
  fi

  _ca_begin_comment_action "$number" "$rationale" || return 1
  post_rationale "$number" "$rationale" || return 1

  ACTION_OUTCOME="done"
  printf 'SCOPE-REDUCED: issue=%s (left open)\n' "$number"
}

# do_rewrite_paths <number> <title file> <body file> — one edit carries both; the issue stays open.
do_rewrite_paths() {
  local number="$1" title_file="$2" body_file="$3"
  _ca_reset
  if [[ "$DRY_RUN" == "1" ]]; then
    printf 'DRY-RUN: rewrite the paths in the title and body of #%s\n' "$number"
    return 0
  fi

  if ! is_issue_number "$number"; then
    _ca_refuse "$number" "not a bare issue number"
    return 1
  fi
  if ! guard_post "$number" edit "$body_file" "$title_file"; then
    report_scan_blocked "$number"
    return 1
  fi
  _ca_begin_writes "$number" || return 1
  _ca_write "$number" "gh issue edit" _ca_gh issue edit "$number" \
    --title "$(<"$title_file")" --body-file "$(native_path "$body_file")" || return 1

  # shellcheck disable=SC2034  # read by the caller
  ACTION_OUTCOME="done"
}
