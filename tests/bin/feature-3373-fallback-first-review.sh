#!/usr/bin/env bash
# Tests: bin/lib/codex-review-loop/path-parse.sh, bin/lib/codex-review-loop/path-ledger-pass.sh, bin/lib/codex-review-loop/prestaged-path-pass.sh
# Tags: TL2, scope:issue-specific, issue-3373, codex-review-loop, cc-fallback, concern-ledger, test-review, pwsh-not-required
# #3373 Step 11: a test that round 1 did not review gets its findings into the ledger in round 2; no other new finding does.
# TL3 gap: no real test-reviewer subagent (every group report is a fixture file).
set -uo pipefail
SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# shellcheck source=tests/lib/harness.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh" || exit 1
# shellcheck source=feature-3373-fallback/_lib.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/bin/feature-3373-fallback/_lib.sh" || exit 1
harness_isolate "$LIVE"
UPSTREAM='[upstream-inconsistency cause=upstream-gap recommend=B source=detail] section: Step 5 ; quote: «the deletion is sent again» ; downstream: «tests/beta.sh» ; defect: the plan names no input ; reason: the test cannot fail'
BETA_HIGH="1. [HIGH] $UPSTREAM [first-review: tests/beta.sh]"

# Round 1 opens C1 on alpha and loses the group of beta; the author then edits alpha and round 2 is briefed.
new_run test-review tests/alpha.sh tests/beta.sh
snap start
brief 2
two_owners
answer "$ALPHA" NEEDS_REVISION '1. [HIGH] tests/alpha.sh never fails'
settle PARTIAL
enter
assert_eq "precondition: round 1 leaves C1 open and beta unreviewed" "1 C1 HIGH open state=pending path=tests/beta.sh" "$RC $(concerns) $(dropped)"
edit tests/alpha.sh fixed 4  # with the 8 lines it replaces, still under the 20 of a group
brief 2
OWNER="$(group_with 'C1')"
FIRST="$(group_with '## First review in this round')"
assert_match "precondition: C1 and the first review are in different groups" '^(0 1|1 0)$' "$OWNER $FIRST"
snap second

case_begin "a-resolved-concern-and-a-new-high-of-a-first-review" "bin/lib/codex-review-loop/path-parse.sh"
answer "$OWNER" APPROVED 'C1: resolved'
answer "$FIRST" NEEDS_REVISION "$BETA_HIGH"
settle COMPLETE
enter
assert_eq "the new HIGH asks for another round ($ERR)" "1 2" "$RC $(rounds)"
assert_eq "the old concern closes, the new one opens" "C1 HIGH resolved, C2 HIGH open" "$(concerns)"
assert_contains "its tag stays with every field" "|$UPSTREAM" "$(concern_text C2)"
assert_not_contains "its first-review mark does not" "[first-review:" "$(concern_text C2)"
case_end

case_begin "a-new-finding-on-a-test-reviewed-before-stays-out" "bin/lib/codex-review-loop/path-parse.sh"
back second
answer "$OWNER" NEEDS_REVISION 'C1: resolved' '1. [HIGH] tests/alpha.sh is slow'
answer "$FIRST" APPROVED
settle COMPLETE
enter
assert_eq "nothing is open, so the round approves ($ERR)" "0 C1 HIGH resolved" "$RC $(concerns)"
case_end

case_begin "a-partial-second-round-closes-nothing" "bin/lib/codex-review-loop/prestaged-path-pass.sh"
back second
answer "$OWNER" APPROVED 'C1: resolved'
settle PARTIAL
enter
assert_eq "C1 stays open and another round follows ($ERR)" "1 C1 HIGH open" "$RC $(concerns)"
case_end

# Round 1 brought no usable report at all, so round 2 has no ledger yet.
back start
brief 2
settle ABSENT
enter
assert_eq "precondition: round 1 reviewed nothing" "1 1 " "$RC $(rounds) $(concerns)"
snap nothing

case_begin "findings-after-a-round-that-reviewed-nothing-open-the-ledger" "bin/lib/codex-review-loop/path-ledger-pass.sh"
brief 2
two_owners
answer "$ALPHA" APPROVED
answer "$BETA" NEEDS_REVISION "$BETA_HIGH"
settle COMPLETE
enter
assert_eq "the HIGH opens as the first concern ($ERR)" "1 2 C1 HIGH open" "$RC $(rounds) $(concerns)"
case_end

case_begin "codex-coming-back-without-a-ledger-hands-over-to-the-fallback" "bin/lib/codex-review-loop/path-ledger-pass.sh"
back nothing
assemble
loop
assert_eq "exit 3 and no round is used ($ERR)" "3 1" "$RC $(rounds)"
case_end

finish
