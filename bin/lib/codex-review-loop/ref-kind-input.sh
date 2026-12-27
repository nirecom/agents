#!/usr/bin/env bash
# bin/lib/codex-review-loop/ref-kind-input.sh — ref-kind (security-code) input
# adapter for bin/run-codex-review-loop (SSOT: skills/_shared/codex-review-loop.md,
# #2276 S8-b/S8-d). review-code-codex diffs the tree directly; the raw output is
# the anchored round delta; the scanner fallback re-enters via --prestaged-report.
# Caller globals: TMP_OUT DELTA_SRC ROUND CONTEXT_OUT CORE_PRINCIPLES EXTRA_CTX
# REPO_ROOT_ARG PRESTAGED_REPORT VERDICT ARGS BASE_STATE_ARG LEDGER LEDGER_FORMAT CONTROL_DIR.
_REF_KIND_INPUT_SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
SAFE_PATH_LIB="$_REF_KIND_INPUT_SCRIPT_CHECKOUT_ROOT/bin/lib/safe-state-path.sh"
[[ -f "$SAFE_PATH_LIB" ]] || die "the safe-path library is missing: $SAFE_PATH_LIB"
source "$SAFE_PATH_LIB" || die "the safe-path library failed to load: $SAFE_PATH_LIB"

# rk_diff_args — append what decides the diffed range to ARGS: the repository, the merge base
# (resolve-merge-base.sh kv) and its state. Shared by the codex round and the fallback input (#2929).
rk_diff_args() {
  local RMB base="" state="" key val mbout root=()
  RMB="$_REF_KIND_INPUT_SCRIPT_CHECKOUT_ROOT/bin/resolve-merge-base.sh"
  [[ -n "$REPO_ROOT_ARG" ]] && root=(-C "$REPO_ROOT_ARG") && ARGS+=(--repo-root "$REPO_ROOT_ARG")
  if [[ -x "$RMB" ]]; then
    mbout="$(bash "$RMB" ${root[@]+"${root[@]}"} --format kv 2>/dev/null || true)"
    while IFS='=' read -r key val; do
      case "$key" in
        base)  base="$val" ;;
        state) state="$val" ;;
      esac
    done <<RMB_EOF
$mbout
RMB_EOF
  fi
  # A caller-supplied --base-state pins the reviewer's base classification and
  # wins over the auto-resolved merge-base state (#2276 S8): the reviewer then
  # emits "## Codex Review Scope: BASE-<state>" and the exec label derives to
  # PARTIAL. The resolved $base still travels so the reviewer has a diff anchor.
  # No state at all fails closed to UNRESOLVED, which withholds untracked content.
  [[ -n "$BASE_STATE_ARG" ]] && state="$BASE_STATE_ARG"
  [[ -z "$state" ]] && state="UNRESOLVED"
  [[ -n "$base" ]]  && ARGS+=(--base "$base")
  ARGS+=(--base-state "$state")
}

# rk_build_args — populate the global ARGS array for review-code-codex: the diffed
# range, the rendered prior concerns for round >= 2 (via --concerns-file), plus
# context and project root. NO --input, NO --accepted-tradeoffs, NO --draft-file:
# the reviewer diffs the working tree.
rk_build_args() {
  ARGS=()
  local ctx priortmp prior anchors delta
  rk_diff_args

  # The reviewer may only speak about IDs the ledger already holds, so it is
  # handed the rendered prior — the same text cl_render_prior produces for the
  # CLI (N1: one implementation). Handed on round >= 2, and ALSO on round 1 when
  # the ledger already holds open prior C-entries: a re-review of committed work
  # (#2344) opens as round 1 but must still carry the open concerns forward.
  local have_prior_entries=0
  # A reviewer that is not told of the open concerns could approve over them.
  if [[ -f "$LEDGER" ]]; then
    cat -- "$LEDGER" >/dev/null 2>&1 || die "the concern ledger cannot be read: $LEDGER"
    if grep -qE '^C[0-9]+\|[^|]*\|(open|reopened)\|' "$LEDGER"; then have_prior_entries=1; fi
  fi
  if [[ -f "$LEDGER" ]] && { (( ROUND >= 2 )) || (( have_prior_entries == 1 )); }; then
    prior="$(ledger_cli render-prior)" || die "the open concerns cannot be rendered from: $LEDGER"
    if [[ -n "$prior" ]]; then
      priortmp="$(sp_mktemp_beside "$TMP_OUT")" \
        || die "cannot stage prior concerns beside: $TMP_OUT"
      printf '%s\n' "$prior" > "$priortmp"
      anchors="$(sp_mktemp_beside "$TMP_OUT")" || die "cannot stage the concern anchors beside: $TMP_OUT"
      # A ledger row holds only the hash of its slot; the staged delta rows pair the hash with the path.
      for delta in "$LEDGER" "$CONTROL_DIR/$LEDGER_FORMAT"-round-*-delta-*.txt; do
        [[ -f "$delta" ]] || continue
        cat -- "$delta" >> "$anchors" || die "cannot read the concern anchors of: $delta"
      done
      ARGS+=(--concerns-file "$priortmp" --concern-anchors "$anchors")
    fi
  fi

  if [[ -f "$CONTEXT_OUT" && -s "$CONTEXT_OUT" ]]; then
    ARGS+=(--context "$CONTEXT_OUT")
    [[ -f "$CONTEXT_OUT.plan-files.json" ]] && ARGS+=(--plan-files "$CONTEXT_OUT.plan-files.json")
  fi
  for ctx in "${EXTRA_CTX[@]+"${EXTRA_CTX[@]}"}"; do
    [[ -z "$ctx" ]] && continue
    [[ -f "$ctx" && -s "$ctx" ]] && ARGS+=(--context "$ctx")
  done
  ARGS+=(--context "$CORE_PRINCIPLES")
  [[ -n "$REPO_ROOT_ARG" ]] && ARGS+=(--project-root "$REPO_ROOT_ARG")
}

# rk_synthetic_verdict — ref-kind has no begin/end-codex-output block; the verdict
# is synthesised from whether the raw output anchors any severity bullet.
rk_synthetic_verdict() {
  if grep -qE '^[[:space:]]*([-*][[:space:]]+)?\[(HIGH|MEDIUM|LOW)\]' "$TMP_OUT"; then
    VERDICT="NEEDS_REVISION"
  else
    VERDICT="APPROVED"
  fi
}

# rk_stage_anchored — round 1 archives any live cycle (begin-round), then the
# whole raw reviewer output becomes the round delta and PARSER=anchored. The
# stage caller passes NO --exec: the label is auto-derived from the reviewer's
# own '## Codex Review: PERFORMED' header (concern-ledger stage).
rk_stage_anchored() {
  if [[ "$ROUND" == "1" ]]; then
    if ! ledger_cli begin-round --round 1 >/dev/null; then
      echo "run-codex-review-loop: the previous concern cycle could not be archived (round 1 on a live ledger at ${LEDGER}); refusing to reduce round 1 into it" >&2
      rm -f "$DELTA_SRC"
      exit 4
    fi
  fi
  cp "$TMP_OUT" "$DELTA_SRC" || die "cannot stage anchored delta beside: $TMP_OUT"
  PARSER="anchored"
}

# rk_load_prestaged — the scanner fallback pass: the report the caller already
# produced becomes TMP_OUT. Missing or empty is a config fault (exit 4).
rk_load_prestaged() {
  [[ -n "$PRESTAGED_REPORT" ]] || die "--prestaged-report requires a value"
  [[ -f "$PRESTAGED_REPORT" ]] || die "prestaged report does not exist: $PRESTAGED_REPORT"
  [[ -s "$PRESTAGED_REPORT" ]] || die "prestaged report is empty: $PRESTAGED_REPORT"
  cp "$PRESTAGED_REPORT" "$TMP_OUT" || die "cannot load prestaged report into: $TMP_OUT"
}
