#!/usr/bin/env bash
# Tests: bin/workflow/jev-judge, hooks/lib/jev/two-stage/settle-complexity.js
# Tags: TL2, bin, jev, two-stage, owner-marker, newer-owner, unowned-write, lock, concurrency, caller-contract, bound-read, superseded, failsafe, mock-server, scope:issue-specific, pwsh-not-required

# Who owns the fixed <stage>-signals.txt (#2460): the owner marker decides it, a superseded
# finalize makes the caller stop, and the caller reads its own SIGNALS_CSV, never the file.

# TL3 gap (what this test does NOT catch): two live sessions racing on one stage; the
# concurrent settle runs two probe processes against one fixture.

set -uo pipefail

SCRIPT_CHECKOUT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
. "$SCRIPT_CHECKOUT_ROOT/tests/lib/harness.sh"
# Pin before _lib.sh starts the mock; fx_new re-pins per fixture.
JJ_PRE_ISO="$(make_tmp)"
harness_isolate "$JJ_PRE_ISO"
export TEST_FIXTURE_GROUP=feature-2460-jev-judge-owner
SUITE_DIR="$SCRIPT_CHECKOUT_ROOT/tests/bin/feature-2460-jev-judge-owner"
. "$SCRIPT_CHECKOUT_ROOT/tests/bin/feature-2460-jev-judge/_lib.sh"
rm -rf "$JJ_PRE_ISO"

case_begin "jj-k-caller-failsafe" "bin/workflow/jev-judge"
. "$SUITE_DIR/k-caller-failsafe.sh"
case_end
case_begin "jj-p-owner" "hooks/lib/jev/two-stage/settle-complexity.js"
. "$SUITE_DIR/p-owner.sh"
case_end
case_begin "jj-r-bound-read" "bin/workflow/jev-judge"
. "$SUITE_DIR/r-bound-read.sh"
case_end

finish
