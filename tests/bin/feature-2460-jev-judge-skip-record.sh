#!/usr/bin/env bash
# Tests: bin/workflow/jev-judge, bin/workflow/record-skip-judgment, bin/workflow/lib/jev-skip-adapter.js
# Tags: TL2, bin, jev, two-stage, skip-gate, skip-record, skip-judgment, short-circuit, idempotent, usage-error, untrusted-input, mock-server, scope:issue-specific, pwsh-not-required

# What a skip decision leaves in skip_judgment (#2460): source, ticket and the full key set, and
# record-skip-judgment resuming the same ticket without a second write.

# TL3 gap (what this test does NOT catch): a real plan-skip-judge subagent writing the answer
# file; the mock answers whatever keys the request asks.

set -uo pipefail

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"
# Pin before _lib.sh starts the mock; fx_new re-pins per fixture.
JJ_PRE_ISO="$(make_tmp)"
harness_isolate "$JJ_PRE_ISO"
export TEST_FIXTURE_GROUP=feature-2460-jev-judge-skip-record
SUITE_DIR="$SCRIPT_CHECKOUT_ROOT/tests/bin/feature-2460-jev-judge-skip-record"
. "$SCRIPT_CHECKOUT_ROOT/tests/bin/feature-2460-jev-judge/_lib.sh"
rm -rf "$JJ_PRE_ISO"

case_begin "jj-h-skip-record" "bin/workflow/jev-judge"
. "$SUITE_DIR/h-skip-record.sh"
case_end

finish
