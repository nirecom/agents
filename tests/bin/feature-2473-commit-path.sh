#!/usr/bin/env bash
# tests/bin/feature-2473-commit-path.sh
# Tests: bin/github-issues/migration/commit-migration-artifacts.sh, skills/migrate-tracker/scripts/run-issue-setup.sh, bin/repo-settings, bin/migrate-needs
# Tags: TL2, bin, migrate, repo-settings, github-issues, scope:issue-specific, test-lang-exception:e2e, issue-3205, pm-field, projects-v2
# Issue #2473: each /migrate-* skill commits .agents.json via commit-migration-artifacts.sh --skill;
# record-done refusals write nothing; --skill migrate recovers a left-over .agents.json.
# Issue #3205: run-issue-setup.sh --step delete-deprecated (delete-deprecated.sh).
# Contract: the #2473 detail plan (commit path / record-done steps).
# TL3 gap: a real GitHub remote and Projects v2 board; here origin's pushurl is a local bare repo
# and the board check is a mock preflight.
set -u

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# shellcheck source=../lib/harness.sh
source "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"

TMPBASE="$(make_tmp)"
readonly TMPBASE
trap 'rm -rf "$TMPBASE"' EXIT
harness_isolate "$TMPBASE/iso"
unset CLAUDE_CODE_SESSION_ID CLAUDE_PROJECT_DIR GIT_DIR GIT_WORK_TREE
# #3205: pm-ids is judged per PC from the pinned state root; record it done so NEEDED holds the repo judgments only.
printf '{"version":1,"done_at":"2026-12-01T00:00:00.000Z"}\n' >"$WORKFLOW_STATE_DIR/pm-id-migration.json"

# Case bodies live in the sibling folder, in the order they ran before the split.
FRAGMENT_DIR="$(dirname "${BASH_SOURCE[0]}")/feature-2473-commit-path"
# shellcheck source=feature-2473-commit-path/common.sh
source "$FRAGMENT_DIR/common.sh"
for frag in commit-routes tracker recovery tracker-gitlab push label-setup delete-deprecated; do
  # shellcheck source=/dev/null
  source "$FRAGMENT_DIR/$frag.sh"
done

check "gh and glab were never started" '[ ! -s "$TMPBASE/forge.log" ]' "$(cat "$TMPBASE/forge.log" 2>/dev/null)"

echo ""
echo "Results: $PASS passed, $FAIL failed, $SKIP skipped"
if [ "$FAIL" -gt 0 ]; then
  exit 1
fi
exit 0
