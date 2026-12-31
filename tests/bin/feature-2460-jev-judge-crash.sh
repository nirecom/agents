#!/usr/bin/env bash
# Tests: hooks/lib/jev/two-stage/replay.js, bin/workflow/jev-judge
# Tags: TL2, bin, jev, two-stage, crash-consistency, crash-injection, write-ahead, replay, orphan, idempotent, mock-server, scope:issue-specific, pwsh-not-required

# A complexity finalize stopped at any boundary (#2460) is finished by a re-run or a sweep with
# the uncrashed outcome.

# TL3 gap (what this test does NOT catch): a real process kill or power loss between two writes;
# the stop is injected at named boundaries inside the module.

set -uo pipefail

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"
# Pin before _lib.sh starts the mock; fx_new re-pins per fixture.
JJ_PRE_ISO="$(make_tmp)"
harness_isolate "$JJ_PRE_ISO"
export TEST_FIXTURE_GROUP=feature-2460-jev-judge-crash
SUITE_DIR="$SCRIPT_CHECKOUT_ROOT/tests/bin/feature-2460-jev-judge-crash"
. "$SCRIPT_CHECKOUT_ROOT/tests/bin/feature-2460-jev-judge/_lib.sh"
rm -rf "$JJ_PRE_ISO"

case_begin "jj-l-crash-consistency" "hooks/lib/jev/two-stage/replay.js"
. "$SUITE_DIR/l-crash-consistency.sh"
case_end

finish
