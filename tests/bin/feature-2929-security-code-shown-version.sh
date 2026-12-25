#!/usr/bin/env bash
# Tests: bin/lib/review-baseline/worktree-entries.sh, bin/review-code-codex
# Tags: TL2, scope:issue-specific, issue-2929, review-baseline, security-code, race, delta-review, untracked, gitignore, pwsh-not-required
#
# #2929: the recorded version is one the reviewer was shown, or an earlier one. An edit made between the diff and
# the record of a first full round is sent in the next round. Siblings: -shown-version-delta.sh, -shown-version-incoming.sh.
# A reviewed path untracked but still on disk and ignored is shown to the reviewer as deleted, without its disk
# content, and only once.
# The real loop and review-code-codex run; only codex is a mock. A git wrapper on PATH makes the racing edit.
# TL3 gap: the racing edit follows one git diff call; a real author may edit at any other moment. No real codex
# judges the deletion.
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

case_begin "edit-during-the-first-full-round-is-sent-next" "bin/lib/review-baseline/worktree-entries.sh"
new_env
use_repo race-full
RL_CAP=4
RL_CODEX_BODY="$HIGH_BODY"
racing_round reviewed.txt
assert_edit_not_recorded_then_sent reviewed.txt
case_end

case_begin "untracked-and-ignored-path-is-shown-as-deleted-once" "bin/lib/review-baseline/worktree-entries.sh"
new_env
use_repo untracked-ignored
RL_CAP=4 RL_CODEX_BODY="$HIGH_BODY"
printf 'committed setting\n' > "$RL_REPO/tool.local"
git -C "${RL_REPO:?}" add tool.local
git -C "${RL_REPO:?}" commit -q -m "add tool.local"
run_loop
assert_eq "precondition: round 1 records tool.local" "$(git -C "${RL_REPO:?}" rev-parse HEAD:tool.local)" "$(rec_blob tool.local)"
printf 'disk-only setting\n' > "$RL_REPO/tool.local"
printf '*.local\n' > "$RL_REPO/.gitignore"
git -C "${RL_REPO:?}" add .gitignore
git -C "${RL_REPO:?}" rm -q --cached tool.local
assert_eq "precondition: tool.local is on disk, not indexed and ignored" "present  tool.local" "$(file_state "$RL_REPO/tool.local") $(git -C "${RL_REPO:?}" ls-files -- tool.local) $(git -C "${RL_REPO:?}" check-ignore tool.local)"
RL_EDIT=0 run_loop
SENT="$(cat "$LAST_PROMPT")"
assert_contains "precondition: the round sends the .gitignore change" "+*.local" "$SENT"
assert_contains "the reviewer sees tool.local" "diff --git a/tool.local b/tool.local" "$SENT"
assert_contains "as a deletion of its last reviewed content" "-committed setting" "$SENT"
assert_not_contains "its content on disk is not sent" "disk-only setting" "$SENT"
RL_EDIT=0 run_loop
assert_contains "the next run has nothing to send" "## Codex Review: UNCHANGED" "$LAST_OUT"
assert_eq "and starts no reviewer" "empty 2" "$(file_state "$LAST_PROMPT") $(nrows)"
case_end

sc_finish
