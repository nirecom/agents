#!/usr/bin/env bash
# Tests: bin/workflow/lib/jev-skip-adapter.js, bin/workflow/jev-judge, hooks/lib/jev/two-stage/gate.js
# Tags: TL2, bin, jev, two-stage, skip-gate, skip-threshold, short-circuit, threshold-by-answer, boundary-values, required-sections, untrusted-input, secret-leak, mock-server, scope:issue-specific, pwsh-not-required

# The outline-skip and detail-skip points of jev-judge (#2460): which answers authorize a skip
# and where the per-direction thresholds sit.

# TL3 gap (what this test does NOT catch): a real Jev endpoint and a real plan-skip-judge
# subagent writing the answer file; the mock answers whatever keys the request asks.

set -uo pipefail

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"
# Pin before _lib.sh starts the mock; fx_new re-pins per fixture.
JJ_PRE_ISO="$(make_tmp)"
harness_isolate "$JJ_PRE_ISO"
export TEST_FIXTURE_GROUP=feature-2460-jev-judge-skip-gate
SUITE_DIR="$SCRIPT_CHECKOUT_ROOT/tests/bin/feature-2460-jev-judge-skip-gate"
. "$SCRIPT_CHECKOUT_ROOT/tests/bin/feature-2460-jev-judge/_lib.sh"
rm -rf "$JJ_PRE_ISO"

case_begin "jj-f-skip-gate" "bin/workflow/lib/jev-skip-adapter.js"
. "$SUITE_DIR/f-skip-gate.sh"
case_end
case_begin "jj-g-skip-threshold" "bin/workflow/lib/jev-skip-adapter.js"
. "$SUITE_DIR/g-skip-threshold.sh"
case_end

finish
