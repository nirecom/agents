#!/usr/bin/env bash
# Tests: bin/lib/codex-review-loop/baseline-pass.sh, bin/lib/codex-review-loop/fallback-input.sh, bin/lib/codex-review-loop/fallback-coverage.sh, bin/lib/codex-review-loop/prestaged-path-pass.sh, skills/review-tests/scripts/run-fallback-review.sh
# Tags: TL2, scope:issue-specific, issue-3373, codex-review-loop, cc-fallback, review-baseline, test-review, dropped-pending, pwsh-not-required
# #3373 Step 10: a test-review fallback round from the brief to the record; only what was read becomes the reviewed version.
# TL3 gap: no real test-reviewer subagent (every group report is a fixture file).
set -uo pipefail
SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# shellcheck source=tests/lib/harness.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh" || exit 1
# shellcheck source=feature-3373-fallback/_lib.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/bin/feature-3373-fallback/_lib.sh" || exit 1
harness_isolate "$LIVE"

new_run test-review tests/alpha.sh tests/beta.sh
incoming tests/incoming.sh
brief 2
two_owners
snap briefed

case_begin "a-first-round-with-one-lost-group-ends-0-and-keeps-its-file-dropped" "bin/lib/codex-review-loop/fallback-coverage.sh"
clean "$ALPHA"
settle PARTIAL
enter COMPLETE
assert_eq "one approval and one lost group end 0 ($ERR)" "0" "$RC"
assert_eq "no concern is open and one round is used" " 1" "$(concerns) $(rounds)"
assert_eq "the test of the lost group is Dropped" "state=pending path=tests/beta.sh" "$(dropped)"
assert_eq "alpha is reviewed, beta is not" "yes no" "$(reviewed tests/alpha.sh) $(reviewed tests/beta.sh)"
assert_contains "the note names the unreviewed file" "tests/beta.sh" "$(printf '%s\n' "$OUT" | grep '^REVIEW_LOOP_NOTE: unreviewed=1 ')"
case_end

case_begin "the-next-test-review-input-asks-only-for-the-unreviewed-test" "bin/lib/codex-review-loop/fallback-input.sh"
brief 1
# The last round ended 0, so this is the extra delta: it answers in the round 1 form, and its own round is the second.
assert_eq "the extra round takes the round 1 form" "1" "$(value FALLBACK_ROUND)"
assert_eq "beta is shown again, alpha is not" "0 " "$(group_with 'echo beta 1') $(group_with 'echo alpha 1')"
clean 0
settle COMPLETE
enter
assert_eq "the second round approves and nothing is Dropped" "0 2 state=none" "$RC $(rounds) $(dropped)"
assert_eq "both tests are reviewed" "yes yes" "$(reviewed tests/alpha.sh) $(reviewed tests/beta.sh)"
case_end

case_begin "the-extra-round-moves-only-the-version-of-the-reported-test" "bin/lib/codex-review-loop/baseline-pass.sh"
recorded() { git -C "${REPO:?}" rev-parse -q --verify "refs/agents-review/$SID/$FORMAT:$1" 2>/dev/null || echo none; }
# One extra round per session, and the case above used it: start again from an approval of both tests.
back briefed
clean_all
settle COMPLETE
enter
assert_eq "precondition: both tests are approved" "0 1 yes yes" "$RC $(rounds) $(reviewed tests/alpha.sh) $(reviewed tests/beta.sh)"
BETA_WAS="$(recorded tests/beta.sh)"
edit tests/alpha.sh third 4
edit tests/beta.sh fourth 4
brief 2
clean "$(group_with 'echo third 1')"
settle PARTIAL
enter
assert_eq "the extra round without a concern ends 0 ($ERR)" "0 2" "$RC $(rounds)"
assert_eq "alpha is reviewed as it is now, beta is not" "yes no" "$(reviewed tests/alpha.sh) $(reviewed tests/beta.sh)"
assert_eq "the reviewed version of beta did not move" "$BETA_WAS" "$(recorded tests/beta.sh)"
assert_eq "only beta is Dropped" "state=pending path=tests/beta.sh" "$(dropped)"
loop --fallback-brief
assert_eq "it was the extra round: no further one is offered" "2" "$RC"
case_end

case_begin "a-round-nobody-read-drops-the-own-tests-only" "bin/lib/codex-review-loop/baseline-pass.sh"
back briefed
settle ABSENT
snap absent
enter
assert_eq "another round is left" "1 1" "$RC $(rounds)"
assert_eq "both own tests are Dropped, the merged-in one is not" "state=pending path=tests/alpha.sh path=tests/beta.sh" "$(dropped)"
assert_eq "no version is recorded" "no" "$(version_kept)"
back absent
CAP=1
enter
assert_eq "in the last round it escalates, without any concern" "2 " "$RC $(concerns)"
CAP=3
case_end

case_begin "a-first-round-high-reaches-the-ledger-through-the-merged-report" "bin/lib/codex-review-loop/prestaged-path-pass.sh"
back briefed
answer "$ALPHA" NEEDS_REVISION '1. [HIGH] tests/alpha.sh never fails'
clean "$BETA"
settle COMPLETE
snap high
enter
assert_eq "the round asks for a revision" "1" "$RC"
assert_eq "the HIGH is open" "C1 HIGH open" "$(concerns)"
back high
CAP=1
enter
# A complete run keeps the rule of any other round: round 1 asks for a revision whatever the cap.
assert_eq "a complete round 1 at cap 1 asks for a revision too" "1 C1 HIGH open" "$RC $(concerns)"
CAP=3
case_end

case_begin "the-review-tests-script-moves-the-round-by-one-and-returns-the-verdict" "skills/review-tests/scripts/run-fallback-review.sh"
back briefed
script() { run_in_repo env SESSION_ID="$SID" PLANS_DIR="$PLANS" bash "$SCRIPT_CHECKOUT_ROOT/skills/review-tests/scripts/run-fallback-review.sh" "$1"; }
script --brief
read_groups
RUN_FILE="$(value FALLBACK_RUN)"
assert_eq "precondition: the script's brief hands out the groups" "0 2 1" "$RC $G_COUNT $(value FALLBACK_ROUND)"
two_owners
answer "$ALPHA" NEEDS_REVISION '1. [HIGH] tests/alpha.sh never fails'
clean "$BETA"
settle COMPLETE
script "${MERGED:-$FB_TMP/no-report.md}"
assert_eq "the verdict is returned and one round is used ($ERR)" "1 1" "$RC $(rounds)"
loop --fallback-brief
assert_eq "the next brief is round 2" "2" "$(value FALLBACK_ROUND)"
case_end

finish
