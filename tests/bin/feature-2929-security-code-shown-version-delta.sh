#!/usr/bin/env bash
# Tests: bin/lib/review-baseline/worktree-entries.sh, bin/review-code-codex
# Tags: TL2, scope:issue-specific, issue-2929, review-baseline, security-code, delta-review, race, pwsh-not-required, issue-3325, merge-incoming
#
# #2929: an edit made between the diff and the record of a delta round is sent in the next round (first full round
# and the setup: feature-2929-security-code-shown-version.sh).
# #3325: what a rebase or a fast-forward brought in from origin's default branch stays out of the delta.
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

case_begin "edit-during-a-delta-round-is-sent-next" "bin/lib/review-baseline/worktree-entries.sh"
new_env
use_repo race-delta
RL_CAP=4
RL_CODEX_BODY="$HIGH_BODY"
run_loop
racing_round reviewed.txt
assert_eq "precondition: it was a delta round" "delta" "$(last_row scope)"
assert_edit_not_recorded_then_sent reviewed.txt
case_end

# own_edit_after_incoming <file> — origin's <file> came in without a merge commit; the own edit follows it.
own_edit_after_incoming() {
    assert_eq "precondition: $1 is in HEAD" "1" "$(git -C "${RL_REPO:?}" cat-file -e "HEAD:$1" 2>/dev/null && echo 1 || echo 0)"
    assert_eq "precondition: no merge commit was made" "0" "$(git -C "${RL_REPO:?}" rev-list --count --merges HEAD)"
    printf 'own-edit-3325\n' >> "$RL_REPO/reviewed.txt"
}
# Each case below checks one of the two readers of the delta, to stay within the file's time budget.

case_begin "rebase-incoming-is-left-out-of-the-delta" "bin/lib/review-baseline/worktree-entries.sh"
new_env
use_repo rebase-delta
RL_CAP=4
RL_CODEX_BODY="$HIGH_BODY"
run_loop
git -C "${RL_REPO:?}" commit -q -a -m "reviewed work"
advance_main "$RL_REPO" c.txt incoming-3325
git -C "${RL_REPO:?}" rebase -q origin/main
own_edit_after_incoming c.txt
RL_EDIT=0 run_loop
assert_eq "precondition: it was a delta round" "delta" "$(last_row scope)"
assert_contains "codex round: the own edit is shown" "own-edit-3325" "$(cat "$LAST_PROMPT")"
assert_not_contains "codex round: the incoming change is left out" "incoming-3325" "$(cat "$LAST_PROMPT")"
assert_not_contains "codex round: the reviewed edit is not sent again" "+author edit" "$(cat "$LAST_PROMPT")"
case_end

case_begin "fast-forward-incoming-is-left-out-of-the-delta" "bin/lib/review-baseline/worktree-entries.sh"
new_env
use_repo ff-delta
# The branch has no commit of its own, so main can be fast-forwarded into it.
git -C "${RL_REPO:?}" branch -f main feature-test
RL_CAP=4
RL_CODEX_BODY="$HIGH_BODY"
run_loop
assert_contains "precondition: the first round shows the author's edit" "+author edit" "$(cat "$LAST_PROMPT")"
advance_main "$RL_REPO" c.txt incoming-3325
git -C "${RL_REPO:?}" merge -q --ff-only origin/main
own_edit_after_incoming c.txt
brief
assert_contains "fallback input: the own edit is shown" "own-edit-3325" "$FB_TEXT"
assert_not_contains "fallback input: the incoming change is left out" "incoming-3325" "$FB_TEXT"
# A full review against origin/main would also leave the incoming change out, but it shows this edit as added.
assert_not_contains "fallback input: the reviewed edit is not sent again" "+author edit" "$FB_TEXT"
case_end

sc_finish
