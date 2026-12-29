#!/usr/bin/env bash
# Tests: bin/lib/codex-review-loop/verdict-dispatch.sh, bin/lib/codex-review-loop/prestaged-path-pass.sh
# Tags: TL2, scope:issue-specific, issue-2777, issue-3373, codex-review-loop, cc-fallback, prestaged, verdict, concern-ledger, test-review, pwsh-not-required
# #2777: a test-review fallback round that covered one of two groups, through the loop: an open concern is never approved away.
# TL3 gap: no real test-reviewer subagent (every group report is a fixture file).
set -uo pipefail
SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# shellcheck source=tests/lib/harness.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh" || exit 1
# shellcheck source=feature-3373-fallback/_lib.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/bin/feature-3373-fallback/_lib.sh" || exit 1
harness_isolate "$LIVE"

new_run test-review tests/alpha.sh tests/beta.sh
brief 2
two_owners
snap briefed

# ends SEVERITY LAST_EXIT — alpha brings one finding, beta brings no report; the round as an early one, then as the last one.
ends() {
  back briefed
  answer "$ALPHA" NEEDS_REVISION "1. [$1] tests/alpha.sh has an unclear name"
  settle PARTIAL
  snap "$1"
  CAP=3
  enter
  assert_eq "$1, a round is left: asks for another round ($ERR)" "1 C1 $1 open" "$RC $(concerns)"
  assert_eq "$1: beta stays Dropped" "state=pending path=tests/beta.sh" "$(dropped)"
  back "$1"
  CAP=1
  enter
  assert_eq "$1, the last round: does not approve ($ERR)" "$2 C1 $1 open" "$RC $(concerns)"
  CAP=3
}

case_begin "an-open-low-after-a-partial-round-is-never-approved" "bin/lib/codex-review-loop/prestaged-path-pass.sh"
ends LOW 2
case_end

case_begin "an-open-medium-or-high-after-a-partial-round-is-never-approved" "bin/lib/codex-review-loop/prestaged-path-pass.sh"
ends MEDIUM 2
ends HIGH 6
case_end

case_begin "a-complete-round-with-an-open-low-still-approves" "bin/lib/codex-review-loop/verdict-dispatch.sh"
back briefed
answer "$ALPHA" NEEDS_REVISION '1. [LOW] tests/alpha.sh has an unclear name'
clean "$BETA"
settle COMPLETE
enter
assert_eq "with everything read, a LOW alone does not hold the round ($ERR)" "0 state=none" "$RC $(dropped)"
case_end

finish
