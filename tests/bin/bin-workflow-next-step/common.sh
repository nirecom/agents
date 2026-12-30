# shellcheck shell=bash
# Tests: bin/workflow/next-step, bin/workflow/lib/next-step/
# Tags: L2, workflow, wf-meta, scope:common
#
# Shared helpers + JSON fixtures for the bin-workflow-next-step dispatcher.
# Sourced by bin-workflow-next-step.sh and the case-group files in this folder.

PASS=0
FAIL=0

run_with_timeout() {
  if command -v timeout >/dev/null 2>&1; then
    timeout 180 "$@"
  else
    perl -e 'alarm 180; exec @ARGV' -- "$@"
  fi
}

# Windows-native path to skip-signal-resolver.js (used by plant_valid_skip).
SKIP_JUDGMENT_RESOLVER_N="$(cygpath -m "$NEXT_STEP_AGENTS_DIR/hooks/workflow-state/skip-signal-resolver.js" 2>/dev/null || echo "$NEXT_STEP_AGENTS_DIR/hooks/workflow-state/skip-signal-resolver.js")"

# Windows-native path to state-io.js (#1733: readState() projection is the SSOT
# read path — a require() embedded in a node -e string needs a native path on
# Windows, an MSYS-converted /c/... path fails module resolution there).
STATE_IO_N="$(cygpath -m "$NEXT_STEP_AGENTS_DIR/hooks/workflow-state/state-io.js" 2>/dev/null || echo "$NEXT_STEP_AGENTS_DIR/hooks/workflow-state/state-io.js")"

# Guard: returns 0 if recordSkipJudgment is available, non-zero otherwise.
api_exists() {
  [ -f "$NEXT_STEP_AGENTS_DIR/hooks/workflow-state/skip-signal-resolver.js" ] || return 1
  run_with_timeout node -e "
    const r = require('$SKIP_JUDGMENT_RESOLVER_N');
    if (typeof r.recordSkipJudgment !== 'function') process.exit(1);
  " 2>/dev/null
}

# shellcheck source=../lib/skip-judgment.sh
. "$NEXT_STEP_AGENTS_DIR/tests/lib/skip-judgment.sh"
# shellcheck source=../lib/glossary-check-record.sh
. "$NEXT_STEP_AGENTS_DIR/tests/lib/glossary-check-record.sh"

# #2529: an approved clarify_intent counts as complete only with a current glossary_check
# record. The record and the next-step run that recomputes its fingerprint must resolve the
# same repo (the cwd git root, and CLAUDE_PROJECT_DIR), so both run inside this throwaway
# repo — never the real worktree, whose glossary would enter the fingerprint.
mk_glossary_repo() {
  local dir="${1:?mk_glossary_repo: dir required}"
  mkdir -p "$dir"
  git -C "$dir" init -q
  git -C "$dir" config core.hooksPath /dev/null
  cygpath -m "$dir" 2>/dev/null || echo "$dir"
}

check() {
  local desc="$1" expected="$2" actual="$3"
  if [ "$actual" = "$expected" ]; then
    echo "PASS: $desc"
    PASS=$((PASS + 1))
  else
    echo "FAIL: $desc -- expected [$expected] got [$actual]"
    FAIL=$((FAIL + 1))
  fi
}

check_contains() {
  local desc="$1" needle="$2" haystack="$3"
  if echo "$haystack" | grep -qF "$needle"; then
    echo "PASS: $desc"
    PASS=$((PASS + 1))
  else
    echo "FAIL: $desc -- expected [$needle] in: $haystack"
    FAIL=$((FAIL + 1))
  fi
}

check_not_contains() {
  local desc="$1" needle="$2" haystack="$3"
  if echo "$haystack" | grep -qF "$needle"; then
    echo "FAIL: $desc -- did NOT expect [$needle] in: $haystack"
    FAIL=$((FAIL + 1))
  else
    echo "PASS: $desc"
    PASS=$((PASS + 1))
  fi
}

write_state() {
  local sid="$1" json="$2"
  printf '%s' "$json" > "$TMPDIR_WT/${sid}.json"
}

# write_intent_issues <sid> <n>...: the clarify_intent gate reads intent.md `## Issues` (#2654).
write_intent_issues() {
  local sid="$1" t; shift
  { echo "## Issues"; for t in "$@"; do echo "- #$t"; done; } > "$WORKFLOW_PLANS_DIR/${sid}-intent.md"
}

# Since #2277/#2513 a gated `complete` (clarify_intent / outline / detail) counts only with a
# plan-approval record whose digest matches the plan artifact. A fixture records one complete
# without it, so the approval is attached at run time, against the WORKFLOW_PLANS_DIR the run
# itself sees (cases write their own intent.md after write_state). Only complete-and-unapproved
# steps are touched; an unparseable fixture (JSON_CORRUPT) makes the helper fail and is left alone.
approve_fixture_state() {
  local sid="" prev="" a f
  for a in "$@"; do
    if [ "$prev" = "--session" ]; then sid="$a"; fi
    prev="$a"
  done
  f="$TMPDIR_WT/${sid}.json"
  [ -n "$sid" ] && [ -f "$f" ] || return 0
  node "$NEXT_STEP_AGENTS_DIR/tests/lib/plan-approval-fixture.js" inject-complete "$(cygpath -m "$f" 2>/dev/null || echo "$f")" clarify_intent outline detail >/dev/null 2>&1 || true
}

run_next_step() {
  approve_fixture_state "$@"
  run_with_timeout node "$NEXT_STEP_AGENTS_DIR/bin/workflow/next-step" "$@"
}

# All-pending fixture. A case current at clarify_intent also needs write_intent_issues (#2654).
JSON_ALL_PENDING='{"steps":{"workflow_init":{"status":"pending"},"clarify_intent":{"status":"pending"},"research":{"status":"pending"},"outline":{"status":"pending"},"detail":{"status":"pending"},"branching_complete":{"status":"pending"},"write_tests":{"status":"pending"},"review_tests":{"status":"pending"},"write_code":{"status":"pending"},"run_tests":{"status":"pending"},"review_security":{"status":"pending"},"docs":{"status":"pending"},"user_verification":{"status":"pending"},"cleanup":{"status":"pending"},"pre_final_report_gate":{"status":"pending"}},"closes_issues":[1053]}'

JSON_WFINIT_COMPLETE='{"steps":{"workflow_init":{"status":"complete"},"clarify_intent":{"status":"pending"},"research":{"status":"pending"},"outline":{"status":"pending"},"detail":{"status":"pending"},"branching_complete":{"status":"pending"},"write_tests":{"status":"pending"},"review_tests":{"status":"pending"},"write_code":{"status":"pending"},"run_tests":{"status":"pending"},"review_security":{"status":"pending"},"docs":{"status":"pending"},"user_verification":{"status":"pending"},"cleanup":{"status":"pending"},"pre_final_report_gate":{"status":"pending"}},"closes_issues":[1053]}'

JSON_CLARIFY_COMPLETE='{"steps":{"workflow_init":{"status":"complete"},"clarify_intent":{"status":"complete"},"research":{"status":"pending"},"outline":{"status":"pending"},"detail":{"status":"pending"},"branching_complete":{"status":"pending"},"write_tests":{"status":"pending"},"review_tests":{"status":"pending"},"write_code":{"status":"pending"},"run_tests":{"status":"pending"},"review_security":{"status":"pending"},"docs":{"status":"pending"},"user_verification":{"status":"pending"},"cleanup":{"status":"pending"},"pre_final_report_gate":{"status":"pending"}},"closes_issues":[1053]}'

JSON_RESEARCH_SKIPPED='{"steps":{"workflow_init":{"status":"complete"},"clarify_intent":{"status":"complete"},"research":{"status":"skipped"},"outline":{"status":"pending"},"detail":{"status":"pending"},"branching_complete":{"status":"pending"},"write_tests":{"status":"pending"},"review_tests":{"status":"pending"},"write_code":{"status":"pending"},"run_tests":{"status":"pending"},"review_security":{"status":"pending"},"docs":{"status":"pending"},"user_verification":{"status":"pending"},"cleanup":{"status":"pending"},"pre_final_report_gate":{"status":"pending"}},"closes_issues":[1053]}'

JSON_TESTS_SKIPPED='{"steps":{"workflow_init":{"status":"complete"},"clarify_intent":{"status":"complete"},"research":{"status":"complete"},"outline":{"status":"complete"},"detail":{"status":"complete"},"branching_complete":{"status":"complete"},"write_tests":{"status":"skipped"},"review_tests":{"status":"skipped"},"write_code":{"status":"pending"},"run_tests":{"status":"pending"},"review_security":{"status":"pending"},"docs":{"status":"pending"},"user_verification":{"status":"pending"},"cleanup":{"status":"pending"},"pre_final_report_gate":{"status":"pending"}},"closes_issues":[1053]}'

JSON_WRITE_TESTS_IN_PROGRESS='{"steps":{"workflow_init":{"status":"complete"},"clarify_intent":{"status":"complete"},"research":{"status":"complete"},"outline":{"status":"complete"},"detail":{"status":"complete"},"branching_complete":{"status":"complete"},"write_tests":{"status":"in_progress"},"review_tests":{"status":"pending"},"write_code":{"status":"pending"},"run_tests":{"status":"pending"},"review_security":{"status":"pending"},"docs":{"status":"pending"},"user_verification":{"status":"pending"},"cleanup":{"status":"pending"},"pre_final_report_gate":{"status":"pending"}},"closes_issues":[1053]}'

JSON_ALL_COMPLETE='{"steps":{"workflow_init":{"status":"complete"},"clarify_intent":{"status":"complete"},"research":{"status":"complete"},"outline":{"status":"complete"},"detail":{"status":"complete"},"branching_complete":{"status":"complete"},"write_tests":{"status":"complete"},"review_tests":{"status":"complete"},"write_code":{"status":"complete"},"run_tests":{"status":"complete"},"review_security":{"status":"complete"},"docs":{"status":"complete"},"user_verification":{"status":"complete"},"cleanup":{"status":"complete"},"pre_final_report_gate":{"status":"complete"},"final_report":{"status":"complete"}},"closes_issues":[1053]}'

JSON_MIXED_TERMINAL='{"steps":{"workflow_init":{"status":"complete"},"clarify_intent":{"status":"complete"},"research":{"status":"skipped"},"outline":{"status":"skipped"},"detail":{"status":"skipped"},"branching_complete":{"status":"complete"},"write_tests":{"status":"skipped"},"review_tests":{"status":"skipped"},"write_code":{"status":"complete"},"run_tests":{"status":"complete"},"review_security":{"status":"skipped"},"docs":{"status":"complete"},"user_verification":{"status":"complete"},"cleanup":{"status":"skipped"},"pre_final_report_gate":{"status":"complete"},"final_report":{"status":"complete"}},"closes_issues":[1053]}'

# closes_issues blocked: clarify_intent is next step and no intent.md names an issue.
JSON_BLOCKED='{"steps":{"workflow_init":{"status":"complete"},"clarify_intent":{"status":"pending"},"research":{"status":"pending"},"outline":{"status":"pending"},"detail":{"status":"pending"},"branching_complete":{"status":"pending"},"write_tests":{"status":"pending"},"review_tests":{"status":"pending"},"write_code":{"status":"pending"},"run_tests":{"status":"pending"},"review_security":{"status":"pending"},"docs":{"status":"pending"},"user_verification":{"status":"pending"},"cleanup":{"status":"pending"},"pre_final_report_gate":{"status":"pending"}},"closes_issues":[]}'

# closes_issues absent, but we've already passed clarify_intent — should NOT be blocked.
JSON_NOT_BLOCKED='{"steps":{"workflow_init":{"status":"complete"},"clarify_intent":{"status":"complete"},"research":{"status":"pending"},"outline":{"status":"pending"},"detail":{"status":"pending"},"branching_complete":{"status":"pending"},"write_tests":{"status":"pending"},"review_tests":{"status":"pending"},"write_code":{"status":"pending"},"run_tests":{"status":"pending"},"review_security":{"status":"pending"},"docs":{"status":"pending"},"user_verification":{"status":"pending"},"cleanup":{"status":"pending"},"pre_final_report_gate":{"status":"pending"}}}'

# #1681: outline recorded as skipped, but its skip_verdict was vetoed.
JSON_OUTLINE_VETOED='{"steps":{"workflow_init":{"status":"complete"},"clarify_intent":{"status":"complete"},"research":{"status":"complete"},"outline":{"status":"skipped","skip_reason":"speculative","skip_verdict":{"verdict":"veto","source":"record-skip-verdict-cli:test-veto","recorded_at":"2026-07-01T00:00:00.000Z"}},"detail":{"status":"pending"},"branching_complete":{"status":"pending"},"write_tests":{"status":"pending"},"review_tests":{"status":"pending"},"write_code":{"status":"pending"},"run_tests":{"status":"pending"},"review_security":{"status":"pending"},"docs":{"status":"pending"},"user_verification":{"status":"pending"},"cleanup":{"status":"pending"},"pre_final_report_gate":{"status":"pending"}},"closes_issues":[1681]}'

JSON_CORRUPT='{invalid json'

# review_tests complete while write_tests still pending — impossible ordering.
JSON_INCONSISTENT='{"steps":{"workflow_init":{"status":"complete"},"clarify_intent":{"status":"complete"},"research":{"status":"complete"},"outline":{"status":"complete"},"detail":{"status":"complete"},"branching_complete":{"status":"complete"},"write_tests":{"status":"pending"},"review_tests":{"status":"complete"},"write_code":{"status":"pending"},"run_tests":{"status":"pending"},"review_security":{"status":"pending"},"docs":{"status":"pending"},"user_verification":{"status":"pending"},"cleanup":{"status":"pending"},"pre_final_report_gate":{"status":"pending"}},"closes_issues":[1053]}'

# Cross-task contamination: workflow_init+clarify_intent just ran (new session start), but
# pre_final_report_gate is complete from a prior workflow on the same CC session UUID (#1068).
JSON_CROSS_TASK_CONTAM='{"steps":{"workflow_init":{"status":"complete"},"clarify_intent":{"status":"pending"},"research":{"status":"pending"},"outline":{"status":"pending"},"detail":{"status":"pending"},"branching_complete":{"status":"pending"},"write_tests":{"status":"pending"},"review_tests":{"status":"pending"},"write_code":{"status":"pending"},"run_tests":{"status":"pending"},"review_security":{"status":"pending"},"docs":{"status":"pending"},"user_verification":{"status":"pending"},"cleanup":{"status":"pending"},"pre_final_report_gate":{"status":"complete"}},"closes_issues":[1053]}'

# Mixed-state fixture for --list (case 15): a few complete, one skipped, current is detail.
JSON_LIST_MIXED='{"steps":{"workflow_init":{"status":"complete"},"clarify_intent":{"status":"complete"},"research":{"status":"skipped"},"outline":{"status":"complete"},"detail":{"status":"pending"},"branching_complete":{"status":"pending"},"write_tests":{"status":"pending"},"review_tests":{"status":"pending"},"write_code":{"status":"pending"},"run_tests":{"status":"pending"},"review_security":{"status":"pending"},"docs":{"status":"pending"},"user_verification":{"status":"pending"},"cleanup":{"status":"pending"},"pre_final_report_gate":{"status":"pending"}},"closes_issues":[1053]}'

# Missing-step schema: research key absent (treated as pending); all other 14 steps explicit
# (#1665 added write_code between review_tests and run_tests).
# branching_complete is explicitly pending to prevent readState() migration from synthesizing it
# as complete (migration adds branching_complete=complete when the key is absent).
JSON_MISSING_STEP='{"steps":{"workflow_init":{"status":"complete"},"clarify_intent":{"status":"complete"},"outline":{"status":"pending"},"detail":{"status":"pending"},"branching_complete":{"status":"pending"},"write_tests":{"status":"pending"},"review_tests":{"status":"pending"},"write_code":{"status":"pending"},"run_tests":{"status":"pending"},"review_security":{"status":"pending"},"docs":{"status":"pending"},"user_verification":{"status":"pending"},"cleanup":{"status":"pending"},"pre_final_report_gate":{"status":"pending"}},"closes_issues":[1053]}'

# Empty steps object (renamed intent, #1733): under the event-log contract, an ABSENT
# step key emits no step_status event at all, so an all-absent steps object migrates to
# every step pending — a fully CONSISTENT state (ACTION=invoke, not abort). To keep
# exercising the "later step complete while an earlier step is pending" abort path, this
# fixture instead marks a later step (research, idx 2) complete while workflow_init/
# clarify_intent (idx 0-1) stay absent/pending.
JSON_EMPTY_STEPS='{"steps":{"research":{"status":"complete"}},"closes_issues":[1053]}'

# Step-skill fixtures: branching_complete is the only step left without a skill (NEXT_SKILL="" +
# NEXT_HINT non-empty); user_verification maps to /get-release-approval (#2527).
# JSON_USER_VERIFICATION_NEXT carries review_docs complete (absent would make review_docs current)
# and no worktree_entered_at, so the v4->v5 migration records delivery_path=direct and
# push_branch is table-skipped — user_verification is the current step without a gh query.
JSON_BRANCHING_NEXT='{"steps":{"workflow_init":{"status":"complete"},"clarify_intent":{"status":"complete"},"research":{"status":"complete"},"outline":{"status":"complete"},"detail":{"status":"complete"},"branching_complete":{"status":"pending"},"write_tests":{"status":"pending"},"review_tests":{"status":"pending"},"write_code":{"status":"pending"},"run_tests":{"status":"pending"},"review_security":{"status":"pending"},"docs":{"status":"pending"},"user_verification":{"status":"pending"},"cleanup":{"status":"pending"},"pre_final_report_gate":{"status":"pending"}},"closes_issues":[1053]}'
JSON_USER_VERIFICATION_NEXT='{"steps":{"workflow_init":{"status":"complete"},"clarify_intent":{"status":"complete"},"research":{"status":"complete"},"outline":{"status":"complete"},"detail":{"status":"complete"},"branching_complete":{"status":"complete"},"write_tests":{"status":"complete"},"review_tests":{"status":"complete"},"write_code":{"status":"complete"},"run_tests":{"status":"complete"},"review_security":{"status":"complete"},"docs":{"status":"complete"},"review_docs":{"status":"complete"},"user_verification":{"status":"pending"},"cleanup":{"status":"pending"},"pre_final_report_gate":{"status":"pending"}},"closes_issues":[1053]}'

# WF-META: detail complete, non-applicable steps pending, pre_final_report_gate pending
JSON_WF_META_AT_PREFINAL='{"workflow_type":"wf-meta","steps":{"workflow_init":{"status":"complete"},"clarify_intent":{"status":"complete"},"research":{"status":"complete"},"outline":{"status":"complete"},"detail":{"status":"complete"},"branching_complete":{"status":"pending"},"write_tests":{"status":"pending"},"review_tests":{"status":"pending"},"write_code":{"status":"pending"},"run_tests":{"status":"pending"},"review_security":{"status":"pending"},"docs":{"status":"pending"},"user_verification":{"status":"pending"},"cleanup":{"status":"pending"},"pre_final_report_gate":{"status":"pending"}},"closes_issues":[721]}'

# WF-META: all applicable steps complete, non-applicable pending, both closing marks complete
JSON_WF_META_ALL_DONE='{"workflow_type":"wf-meta","steps":{"workflow_init":{"status":"complete"},"clarify_intent":{"status":"complete"},"research":{"status":"complete"},"outline":{"status":"complete"},"detail":{"status":"complete"},"branching_complete":{"status":"pending"},"write_tests":{"status":"pending"},"review_tests":{"status":"pending"},"write_code":{"status":"pending"},"run_tests":{"status":"pending"},"review_security":{"status":"pending"},"docs":{"status":"pending"},"user_verification":{"status":"pending"},"cleanup":{"status":"pending"},"pre_final_report_gate":{"status":"complete"},"final_report":{"status":"complete"}},"closes_issues":[721]}'

# WF-META mid-planning: workflow_init complete, clarify_intent pending
JSON_WF_META_MID='{"workflow_type":"wf-meta","steps":{"workflow_init":{"status":"complete"},"clarify_intent":{"status":"pending"},"research":{"status":"pending"},"outline":{"status":"pending"},"detail":{"status":"pending"},"branching_complete":{"status":"pending"},"write_tests":{"status":"pending"},"review_tests":{"status":"pending"},"write_code":{"status":"pending"},"run_tests":{"status":"pending"},"review_security":{"status":"pending"},"docs":{"status":"pending"},"user_verification":{"status":"pending"},"cleanup":{"status":"pending"},"pre_final_report_gate":{"status":"pending"}},"closes_issues":[721]}'

# WF-CODE with explicit workflow_type field (regression: must be unaffected by WF-META logic)
JSON_WF_CODE_EXPLICIT='{"workflow_type":"wf-code","steps":{"workflow_init":{"status":"complete"},"clarify_intent":{"status":"complete"},"research":{"status":"pending"},"outline":{"status":"pending"},"detail":{"status":"pending"},"branching_complete":{"status":"pending"},"write_tests":{"status":"pending"},"review_tests":{"status":"pending"},"write_code":{"status":"pending"},"run_tests":{"status":"pending"},"review_security":{"status":"pending"},"docs":{"status":"pending"},"user_verification":{"status":"pending"},"cleanup":{"status":"pending"},"pre_final_report_gate":{"status":"pending"}},"closes_issues":[1053]}'

# migration: old wf-plan state file must be treated as wf-meta via readState() migration shim
JSON_WF_PLAN_LEGACY='{"workflow_type":"wf-plan","steps":{"workflow_init":{"status":"complete"},"clarify_intent":{"status":"complete"},"research":{"status":"complete"},"outline":{"status":"complete"},"detail":{"status":"complete"},"branching_complete":{"status":"pending"},"write_tests":{"status":"pending"},"review_tests":{"status":"pending"},"write_code":{"status":"pending"},"run_tests":{"status":"pending"},"review_security":{"status":"pending"},"docs":{"status":"pending"},"user_verification":{"status":"pending"},"cleanup":{"status":"pending"},"pre_final_report_gate":{"status":"pending"}},"closes_issues":[721]}'

# #1161: user_verification reset to pending after gh pr merge (reset_reason=post-merge).
# next-step must skip it and advance to cleanup. #2527: review_docs complete (absent would make
# review_docs current) and worktree_entered_at present, so the v4->v5 migration records
# delivery_path=pull_request and backfills push_branch/merge_to_main from the post-merge reason.
JSON_UV_POST_MERGE='{"worktree_entered_at":"2026-01-01T00:00:00.000Z","steps":{"workflow_init":{"status":"complete"},"clarify_intent":{"status":"complete"},"research":{"status":"complete"},"outline":{"status":"complete"},"detail":{"status":"complete"},"branching_complete":{"status":"complete"},"write_tests":{"status":"complete"},"review_tests":{"status":"complete"},"write_code":{"status":"complete"},"run_tests":{"status":"complete"},"review_security":{"status":"complete"},"docs":{"status":"complete"},"review_docs":{"status":"complete"},"user_verification":{"status":"pending","reset_reason":"post-merge"},"cleanup":{"status":"pending"},"pre_final_report_gate":{"status":"pending"}},"closes_issues":[1161]}'
