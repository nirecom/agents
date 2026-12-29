#!/usr/bin/env bash
# Tests: bin/lib/codex-review-loop/fallback-coverage.sh
# Tags: TL2, scope:issue-specific, issue-3373, codex-review-loop, cc-fallback, review-baseline, security-code, test-review, dropped-pending, pwsh-not-required
# #3373 Step 5: a file too large to send ends the round 0 as a Dropped file that needs one accept, also when it is the whole change.
# TL3 gap: no real reviewer subagent (every group report is a fixture file).
set -uo pipefail
SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# shellcheck source=tests/lib/harness.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh" || exit 1
# shellcheck source=feature-3373-fallback/_lib.sh
. "$SCRIPT_CHECKOUT_ROOT/tests/bin/feature-3373-fallback/_lib.sh" || exit 1
harness_isolate "$LIVE"

# one_accept FORMAT STEP DIR SMALL... — a change of SMALL... and one file over the limit, reviewed with nothing to say.
one_accept() {
  local step="$2" big="$3/big.sh" what="$1 beside $(($# - 3)) small file(s)"
  new_run "$1" "${@:4}" "$big"
  brief 1
  assert_eq "$what: the large file is not shown" "" "$(group_with 'echo big 30')"
  clean 0
  settle PARTIAL
  enter
  assert_eq "$what: the round ends 0 ($ERR)" "0 1" "$RC $(rounds)"
  assert_eq "$what: only the large file is Dropped" "state=pending path=$big" "$(dropped)"
  assert_not_contains "$what: it is not announced as sent again" "REVIEW_LOOP_NOTE: unreviewed=" "$OUT"
  assert_contains "$what: it is named for the accept" "$big" "$OUT$ERR"
  gate seed "$step" >/dev/null
  assert_eq "$what: blocked, one accept, open" "blocked applied open" "$(gate gate "$step") $(gate accept "$step") $(gate gate "$step")"
}
case_begin "a-file-too-large-to-send-is-accepted-once" "bin/lib/codex-review-loop/fallback-coverage.sh"
one_accept security-code review_security src src/alpha.sh
one_accept test-review review_tests tests tests/alpha.sh
case_end

case_begin "a-change-of-only-too-large-files-is-accepted-once" "bin/lib/codex-review-loop/fallback-coverage.sh"
one_accept security-code review_security src
one_accept test-review review_tests tests
case_end

finish
