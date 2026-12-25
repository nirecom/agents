#!/usr/bin/env bash
# Tests: bin/lib/review-baseline/worktree-entries.sh, bin/review-code-codex
# Tags: TL2, scope:issue-specific, issue-2929, review-baseline, security-code, delta-review, merge-incoming, race, pwsh-not-required
#
# #2929: a merge-incoming path is recorded without being sent, so an edit of it made during the round is sent in the
# next round (first full round and the setup: feature-2929-security-code-shown-version.sh).
# TL3 gap: the racing edit follows one git diff call; a real author may edit at any other moment.
set -uo pipefail

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
AGENTS_ROOT="$SCRIPT_CHECKOUT_ROOT"
SUITE_DIR="$AGENTS_ROOT/tests/bin/bin-codex-review-loop-security-code"
export TEST_FIXTURE_GROUP=feature-2929-loop-gaps
# shellcheck source=../lib/harness.sh
. "$AGENTS_ROOT/tests/lib/harness.sh" || exit 1
# shellcheck source=bin-codex-review-loop-security-code/_lib.sh
. "$SUITE_DIR/_lib.sh" || exit 1
# shellcheck source=bin-codex-review-loop-security-code/_baseline-lib.sh
. "$SUITE_DIR/_baseline-lib.sh" || exit 1
harness_isolate "$TMPDIR_BASE/iso"
# shellcheck source=feature-2929-loop-gaps/_race.sh
. "$AGENTS_ROOT/tests/bin/feature-2929-loop-gaps/_race.sh" || exit 1

case_begin "edit-of-an-incoming-path-during-a-round-is-sent-next" "bin/lib/review-baseline/worktree-entries.sh"
new_env
use_repo race-incoming
RL_CAP=4
RL_CODEX_BODY="$HIGH_BODY"
run_loop
incoming "$RL_REPO" merged.txt 'text from main'
racing_round merged.txt
assert_not_contains "precondition: the incoming path is not sent" "text from main" "$(cat "$LAST_PROMPT")"
assert_edit_not_recorded_then_sent merged.txt
case_end

sc_finish
