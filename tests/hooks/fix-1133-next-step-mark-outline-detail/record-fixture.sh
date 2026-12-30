# Tests: bin/workflow/next-step
# Tags: workflow, next-step, fixture, glossary, scope:issue-specific
# === Fixture helpers: plan approvals, glossary_check records, next-step runs ===
# A gated step completes only with a user approval AND a glossary_check record; the record
# is bound to RECORD_REPO, where next-step runs and which CLAUDE_PROJECT_DIR names.
# Sourced after the parent's state/plans pin, run_with_timeout, to_node_path and PLAN_APPROVAL_FIXTURE.

# shellcheck source=tests/lib/glossary-check-record.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/glossary-check-record.sh"

# Run next-step for verdict output (always exits 0; KEY=value lines on stdout).
run_next_step() {
  (cd "$RECORD_REPO" && WORKFLOW_STATE_DIR="$WORKFLOW_DIR" WORKFLOW_PLANS_DIR="$PLANS_DIR" \
    run_with_timeout node "$NEXT_STEP" "$@" 2>/dev/null) || true
}

# Run next-step capturing exit code + stderr.
# Sets globals: RC, STDERR.
run_next_step_rc() {
  local err_file="$TMPDIR_BASE/stderr.$RANDOM"
  set +e
  (cd "$RECORD_REPO" && WORKFLOW_STATE_DIR="$WORKFLOW_DIR" WORKFLOW_PLANS_DIR="$PLANS_DIR" \
    run_with_timeout node "$NEXT_STEP" "$@" >/dev/null 2>"$err_file")
  RC=$?
  set -e
  STDERR="$(cat "$err_file" 2>/dev/null || true)"
  rm -f "$err_file"
}

# seed_approval <sid> <step> : create the <sid>-<step>.md plan artifact and record
# a matching plan_approvals[step] entry (source confirm-sentinel + artifact sha256)
# directly in the state file, then the step's glossary_check record. Post-#1133 this
# is what a user CONFIRM sentinel leaves behind, the precondition for completing a gated step.
seed_approval() {
  local sid="$1" step="$2"
  local artifact="$PLANS_DIR/${sid}-${step}.md"
  [ -f "$artifact" ] || printf 'plan\n' > "$artifact"
  # The sha comes from the real computeArtifactSha (#2277), not a raw file digest.
  run_with_timeout node "$PLAN_APPROVAL_FIXTURE" inject "$WORKFLOW_DIR/${sid}.json" "$step" >/dev/null ||
    echo "FAIL: seed_approval($sid, $step): could not record the approval"
  glossary_check_record "$sid" "$RECORD_REPO" "$step"
}

# seed_control <sid> <name> : an empty review-cycle file in the session control dir.
seed_control() {
  mkdir -p "$WORKFLOW_DIR/$1.control"
  : > "$WORKFLOW_DIR/$1.control/$2"
}

# setup_repo [name] : a committed throwaway repo under TMPDIR_BASE (random name by default).
setup_repo() {
  local repo="$TMPDIR_BASE/${1:-repo-$RANDOM}"
  mkdir -p "$repo"
  git -C "$repo" init -q
  git -C "$repo" config core.hooksPath /dev/null
  git -C "$repo" config user.email "test@example.com"
  git -C "$repo" config user.name "Test"
  echo "init" > "$repo/README.md"
  git -C "$repo" add README.md
  git -C "$repo" commit -q --no-verify -m "initial"
  echo "$repo"
}

RECORD_REPO="$(setup_repo record-repo)"
export CLAUDE_PROJECT_DIR="$(to_node_path "$RECORD_REPO")"
