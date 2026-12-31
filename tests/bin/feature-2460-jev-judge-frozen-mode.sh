#!/usr/bin/env bash
# Tests: hooks/lib/jev/two-stage/finalize.js, hooks/lib/jev/two-stage/replay.js, bin/workflow/jev-judge, bin/workflow/lib/jev-skip-adapter.js
# Tags: TL2, bin, jev, two-stage, skip-gate, frozen-mode, registry-change, shadow-mode, replay, orphan, exit-4, mock-server, scope:issue-specific, pwsh-not-required

# The policy frozen into the ticket at query time (#2460): finalize, replay and the orphan
# record follow it for the complexity and the skip points, whatever the registry says later.

# TL3 gap (what this test does NOT catch): a registry edit landing between two calls of a live
# session; the changed entry is injected into the module.

set -uo pipefail

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"
# Pin before _lib.sh starts the mock; fx_new re-pins per fixture.
JJ_PRE_ISO="$(make_tmp)"
harness_isolate "$JJ_PRE_ISO"
export TEST_FIXTURE_GROUP=feature-2460-jev-judge-frozen-mode
SUITE_DIR="$SCRIPT_CHECKOUT_ROOT/tests/bin/feature-2460-jev-judge-frozen-mode"
. "$SCRIPT_CHECKOUT_ROOT/tests/bin/feature-2460-jev-judge/_lib.sh"
rm -rf "$JJ_PRE_ISO"

case_begin "jj-o-frozen-mode" "hooks/lib/jev/two-stage/finalize.js"
. "$SUITE_DIR/o-frozen-mode.sh"
case_end
case_begin "jj-o-skip-frozen-mode" "hooks/lib/jev/two-stage/finalize.js"
. "$SUITE_DIR/o-skip-frozen-mode.sh"
case_end

finish
