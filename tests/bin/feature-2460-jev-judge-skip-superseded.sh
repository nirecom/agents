#!/usr/bin/env bash
# Tests: bin/workflow/jev-judge, bin/workflow/lib/jev-skip-adapter.js, hooks/lib/jev/two-stage/finalize.js
# Tags: TL2, bin, jev, two-stage, skip-gate, skip-owner, superseded, source-changed, owner-marker, newer-query-wins, failsafe, idempotent, mock-server, scope:issue-specific, pwsh-not-required

# When an authorized skip no longer stands (#2460): a newer query, a fail-safe or a changed
# source takes it back, and the older ticket reports superseded without recording a judgment.

# TL3 gap (what this test does NOT catch): two live sessions querying the same step; the order
# of the queries is fixed by the test.

set -uo pipefail

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"
# Pin before _lib.sh starts the mock; fx_new re-pins per fixture.
JJ_PRE_ISO="$(make_tmp)"
harness_isolate "$JJ_PRE_ISO"
export TEST_FIXTURE_GROUP=feature-2460-jev-judge-skip-superseded
SUITE_DIR="$SCRIPT_CHECKOUT_ROOT/tests/bin/feature-2460-jev-judge-skip-superseded"
. "$SCRIPT_CHECKOUT_ROOT/tests/bin/feature-2460-jev-judge/_lib.sh"
rm -rf "$JJ_PRE_ISO"

case_begin "jj-m-superseded" "bin/workflow/jev-judge"
. "$SUITE_DIR/m-superseded.sh"
. "$SUITE_DIR/m-source-changed.sh"
case_end

finish
