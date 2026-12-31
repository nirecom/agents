#!/usr/bin/env bash
# Tests: hooks/lib/jev/two-stage/jev-input.js, hooks/lib/jev/two-stage/query.js, bin/workflow/lib/jev-request-common.js, bin/workflow/jev-judge
# Tags: TL2, bin, jev, two-stage, jev-input-sources, required-sections, dispatch-time-copy, read-cap, redaction, untrusted-input, secret-leak, mock-server, scope:issue-specific, pwsh-not-required

# What a jev-judge query sends (#2460): the Jev input is built from dispatch-time copies of the
# plan files, and Jev is asked only when every required section of the stage is there in full.

# TL3 gap (what this test does NOT catch): a real Jev endpoint judging the packed input, and a
# real subagent reading the copies; the mock answers whatever keys the request asks.

set -uo pipefail

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"
# Pin before _lib.sh starts the mock; fx_new re-pins per fixture.
JJ_PRE_ISO="$(make_tmp)"
harness_isolate "$JJ_PRE_ISO"
export TEST_FIXTURE_GROUP=feature-2460-jev-judge-sources
SUITE_DIR="$SCRIPT_CHECKOUT_ROOT/tests/bin/feature-2460-jev-judge-sources"
. "$SCRIPT_CHECKOUT_ROOT/tests/bin/feature-2460-jev-judge/_lib.sh"
rm -rf "$JJ_PRE_ISO"

case_begin "jj-d-sources" "hooks/lib/jev/two-stage/jev-input.js"
. "$SUITE_DIR/d-sources.sh"
case_end
case_begin "jj-e-required-sections" "hooks/lib/jev/two-stage/query.js"
. "$SUITE_DIR/e-required-sections.sh"
case_end

finish
