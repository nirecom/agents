#!/usr/bin/env bash
# bin/sweep-issues/close-batch.sh — THE SINGLE WRITE PATH of /sweep-issues (#2708). It carries out the
# candidates the user approved in this session, one at a time: `pipeline.js claim` re-checks one,
# close-actions.sh writes it, `pipeline.js settle` records how it ended. Nothing is closed without
# an approval, tier 1 included.
# The judgement axis table below is the repository SSOT; skills/sweep-issues/SKILL.md and
# bin/sweep-issues.sh reference it and must not restate it.
# Exit: 0 also when single issues fail; 1 when the candidate store fails; 2 on a usage error.
set -euo pipefail

# | Category | Axis                         | Evidence re-checked at the claim           | Close label      | Operation     |
# |----------|------------------------------|--------------------------------------------|------------------|---------------|
# | tier-1   | meta parent, children closed | parent-all-closed-check.sh exit 0          | completed        | completed     |
# | 1        | solved by another change     | merged PR or commit, file and line         | completed        | completed     |
# | 2        | its failing test passes      | run-evidence-test.sh on the current main   | completed        | completed     |
# | 3        | its premise is gone          | PR or commit that removed the subject      | status:cancelled | cancelled     |
# | 4        | duplicate                    | the open issue that covers all of it       | status:migrated  | migrated      |
# | 5        | partly done                  | evidence for the done part                 | (stays open)     | scope-reduce  |
# | 6        | only its paths moved         | moved-paths.js names one target            | (stays open)     | rewrite-paths |
# | 7        | dummy, or leaked from a test | quoted body, or the line that creates it   | status:cancelled | cancelled     |

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck disable=SC2034  # read by close-actions.sh
HELPER_DIR="$SCRIPT_DIR/../github-issues"

# shellcheck source=../lib/sweep-write-mode.sh
source "$SCRIPT_DIR/../lib/sweep-write-mode.sh"
sweep_write_mode_init
# shellcheck source=close-actions.sh
source "$SCRIPT_DIR/close-actions.sh"

REPO=""
REPO_ROOT=""
SESSION=""
STORE_DIR=""

usage() {
  cat <<'EOF'
Usage: bin/sweep-issues/close-batch.sh --repo OWNER/REPO --repo-root ABS --session SID
                                       [--store-dir ABS] [--dry-run]

  --repo OWNER/REPO     Exported as GH_REPO for every helper.
  --repo-root ABS       The checkout the approval screen was made from.
  --session SID         Only candidates approved in this session are carried out.
  --store-dir ABS       Base directory of the candidate store.
EOF
  sweep_write_mode_usage_lines
}

usage_error() {
  printf 'ERROR: %s\n' "$1" >&2
  exit 2
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --repo|--repo-root|--session|--store-dir)
      [[ -n "${2:-}" ]] || usage_error "$1 requires an argument"
      case "$1" in
        --repo) REPO="$2" ;;
        --repo-root) REPO_ROOT="$2" ;;
        --session) SESSION="$2" ;;
        --store-dir) STORE_DIR="$2" ;;
      esac
      shift 2 ;;
    --dry-run) sweep_write_mode_dry_run; shift ;;
    --apply) sweep_write_mode_apply; shift ;;
    --decisions) usage_error "--decisions was removed: approve the candidates through /sweep-issues, then run the command it prints" ;;
    -h|--help) usage; exit 0 ;;
    *) usage_error "unknown argument: $1" ;;
  esac
done
[[ -n "$REPO" ]] || usage_error "--repo OWNER/REPO is required"
[[ -n "$REPO_ROOT" ]] || usage_error "--repo-root ABS is required"
[[ -n "$SESSION" ]] || usage_error "--session SID is required"

# Some helpers find the forge from the working directory.
cd "$REPO_ROOT" || usage_error "--repo-root is not a directory: $REPO_ROOT"
export GH_REPO="$REPO"

# Counters of close-actions.sh. The summary counts each candidate once, by the state it ends in.
# shellcheck disable=SC2034
CLOSED=0 SKIPPED=0 PARTIAL=0
n_closed=0 n_edited=0 n_skipped=0 n_partial=0 n_pending=0 n_stale=0 n_kept=0
exit_code=0
# The candidate that is claimed and not settled yet, and its current revision.
open_issue=""
open_revision=""
step_reason=""
refusal=""

pipeline() {
  local args=("$@" --repo "$REPO" --repo-root "$REPO_ROOT" --session "$SESSION")
  [[ -z "$STORE_DIR" ]] || args+=(--store-dir "$STORE_DIR")
  node "$SCRIPT_DIR/pipeline.js" "${args[@]}" </dev/null
}

# field <KEY> <text> — the value of the first KEY= line. The text is read as data, never evaluated.
field() {
  local line
  while IFS= read -r line; do
    if [[ "$line" == "$1="* ]]; then
      line="${line#*=}"
      printf '%s' "${line%$'\r'}"
      return 0
    fi
  done <<<"$2"
}

OUT_DIR="$(mktemp -d)"
on_exit() {
  [[ -z "$open_issue" ]] || pipeline settle "$open_issue" --revision "$open_revision" --outcome aborted || true
  rm -rf "$OUT_DIR"
}
trap on_exit EXIT

# Overrides the no-op of close-actions.sh.
close_actions_step() {
  local out revision=""
  step_reason=""
  if out="$(pipeline step "$1" --revision "$open_revision" --name "$2")"; then
    revision="$(field REVISION "$out")"
  fi
  if [[ -n "$revision" ]]; then
    open_revision="$revision"
    return 0
  fi
  [[ "$out" != *reason=* ]] || step_reason="${out##*reason=}"
  step_reason="${step_reason%%[[:space:]]*}"
  printf 'WARNING: issue=%s step not recorded: %s (%s)\n' "$1" "$2" "${step_reason:-no answer from pipeline.js}" >&2
  return 1
}

# settle <number> — closes the record of the claimed candidate and counts it. A finished write
# counts as closed or edited whatever the store answers.
settle() {
  local number="$1" out="" state="" reason=()
  case "$ACTION_OUTCOME" in
    refused) reason=(--reason "${ACTION_REFUSAL:-$refusal}") ;;
    prewrite-failed) reason=(--reason "${step_reason:-write-start-failed}") ;;
    write-failed) reason=(--reason write-failed) ;;
  esac
  out="$(pipeline settle "$number" --revision "$open_revision" --outcome "$ACTION_OUTCOME" ${reason[@]+"${reason[@]}"})" || true
  open_issue=""
  if [[ "$out" == *"SETTLED: issue=$number state="* ]]; then
    state="${out#*state=}"
    state="${state%%[[:space:]]*}"
  else
    exit_code=1
    printf 'ERROR: issue=%s the result could not be recorded; a later run settles the record\n' "$number" >&2
  fi
  [[ "$ACTION_OUTCOME" != "done" ]] || return 0

  [[ -z "$state" ]] || printf '%s\n' "$out"
  # Without an answer: nothing was sent unless a write was attempted.
  [[ -n "$state" || "$ACTION_OUTCOME" != write-failed ]] || state=partial
  if [[ "$state" == partial ]]; then n_partial=$(( n_partial + 1 )); else n_pending=$(( n_pending + 1 )); fi
}

# run_claimed <number> <claim output> — carries out one claimed candidate.
run_claimed() {
  local number="$1" claim="$2" operation comment_file rationale="" remaining
  operation="$(field OPERATION "$claim")"
  comment_file="$(field COMMENT_FILE "$claim")"
  ACTION_OUTCOME=refused
  ACTION_REFUSAL=""
  refusal=guard-refused

  if [[ "$comment_file" != "-" ]] && ! rationale="$(<"$comment_file")"; then
    refusal=malformed
    printf 'SKIP: issue=%s the comment of the claim cannot be read; nothing was written\n' "$number" >&2
  else
    case "$operation" in
      completed)     do_completed "$number" "$rationale" "$(field PARENT_UPDATE "$claim")" "$(field PARENT "$claim")" || true ;;
      migrated)      do_not_planned "$number" migrated "$(field INTO "$claim")" "$rationale" || true ;;
      cancelled)     do_not_planned "$number" cancelled - "$rationale" || true ;;
      scope-reduce)  do_scope_reduce "$number" "$rationale" || true ;;
      rewrite-paths) do_rewrite_paths "$number" "$(field TITLE_FILE "$claim")" "$(field BODY_FILE "$claim")" || true ;;
      *)
        refusal=malformed
        printf 'SKIP: issue=%s unknown operation: %s\n' "$number" "${operation:--}" >&2 ;;
    esac
  fi

  # Taken over since the claim: the record under the new revision belongs to someone else.
  if [[ "$ACTION_OUTCOME" == prewrite-failed && "$step_reason" == revision-changed ]]; then
    open_issue=""
    n_stale=$(( n_stale + 1 ))
    return 0
  fi
  settle "$number"
  [[ "$ACTION_OUTCOME" == "done" ]] || return 0

  case "$operation" in
    scope-reduce) n_edited=$(( n_edited + 1 )) ;;
    rewrite-paths)
      n_edited=$(( n_edited + 1 ))
      remaining="$(field REMAINING "$claim")"
      if [[ "${remaining:-0}" == 0 ]]; then
        printf 'REWRITTEN: issue=%s\n' "$number"
      else
        printf 'PARTLY-REWRITTEN: issue=%s remaining=%s\n' "$number" "$remaining"
      fi ;;
    *) n_closed=$(( n_closed + 1 )) ;;
  esac
  if [[ "$operation" == completed && "$(field PARENT_REASON "$claim")" == user-block ]]; then
    printf 'NOTE: issue=%s parent=%s checkbox not updated (user-block)\n' "$number" "$(field PARENT "$claim")"
  fi
}

process_candidate() {
  local number="$1" claim="" verdict reason
  claim="$(pipeline claim "$number" --out-dir "$(native_path "$OUT_DIR")")" || claim=""
  verdict="$(field CLAIM "$claim")"
  reason="$(field REASON "$claim")"
  case "$verdict" in
    ok)
      open_revision="$(field REVISION "$claim")"
      open_issue="$number"
      run_claimed "$number" "$claim" ;;
    keep)
      n_kept=$(( n_kept + 1 ))
      printf 'KEPT: issue=%s reason=%s — still approved; make --repo-root a clean checkout of the latest default branch of %s, then run the same command again\n' "$number" "$reason" "$REPO" ;;
    stale)
      n_stale=$(( n_stale + 1 ))
      printf 'STALE: issue=%s reason=%s — dropped; a later sweep looks at it again\n' "$number" "$reason" ;;
    refused)
      case "$reason" in
        not-approved|other-session)
          n_skipped=$(( n_skipped + 1 ))
          printf 'SKIP: issue=%s reason=%s — not approved in this session\n' "$number" "$reason" ;;
        *)
          n_pending=$(( n_pending + 1 ))
          printf 'RETURNED: issue=%s reason=%s — back in the list of candidates to approve\n' "$number" "$reason" ;;
      esac ;;
    *)
      exit_code=1
      n_kept=$(( n_kept + 1 ))
      printf 'ERROR: issue=%s could not be claimed; nothing was written\n' "$number" >&2 ;;
  esac
}

# planned_operation <number> — read-only; `approved` prints numbers only and `claim` changes state.
planned_operation() {
  node -e '
const [file, repo, session, number, storeDir] = process.argv.slice(1);
const candidate = require(file).openStore({ repo, session, storeDir, dryRun: true }).candidate(Number(number));
process.stdout.write(candidate.operation);
' "$SCRIPT_DIR/candidate-store.js" "$REPO" "$SESSION" "$1" ${STORE_DIR:+"$STORE_DIR"} </dev/null
}

approved_args=(approved)
[[ "$DRY_RUN" != "1" ]] || approved_args+=(--dry-run)
approved_rc=0
approved="$(pipeline "${approved_args[@]}")" || approved_rc=$?
if [[ "$approved_rc" -ne 0 ]]; then
  printf 'ERROR: the approved candidates could not be read; nothing was written\n' >&2
  exit "$approved_rc"
fi

while IFS= read -r number <&3; do
  number="${number%$'\r'}"
  [[ -n "$number" ]] || continue
  if ! is_issue_number "$number"; then
    printf 'SKIP: issue=%s not a bare issue number; ignored\n' "$number" >&2
    n_skipped=$(( n_skipped + 1 ))
  elif [[ "$DRY_RUN" == "1" ]]; then
    printf 'DRY-RUN: issue=%s operation=%s\n' "$number" "$(planned_operation "$number")"
  else
    process_candidate "$number"
  fi
done 3<<<"$approved"

printf 'SUMMARY: closed=%s edited=%s skipped=%s partial=%s pending=%s stale=%s kept=%s\n' \
  "$n_closed" "$n_edited" "$n_skipped" "$n_partial" "$n_pending" "$n_stale" "$n_kept"
sweep_write_mode_footer
exit "$exit_code"
